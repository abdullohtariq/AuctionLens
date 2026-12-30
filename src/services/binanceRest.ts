import { intervalToMinutes } from '../core/candleAggregator';
import {
  FEATURED_INSTRUMENTS,
  type CryptoInstrument,
} from '../core/instruments';
import type {
  AggTrade,
  FetchKlineInterval,
  KlineBar,
  MarketType,
} from '../core/types';
import { marketCache } from './indexedDbCache';

const SPOT_REST_BASES = [
  'https://data-api.binance.vision/api/v3',
  'https://api.binance.com/api/v3',
  'https://api1.binance.com/api/v3',
  'https://api2.binance.com/api/v3',
];

const PERP_REST_BASES = [
  'https://fapi.binance.com/fapi/v1',
  'https://fapi1.binance.com/fapi/v1',
];

const MS_PER_MINUTE = 60_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class RateLimiter {
  private usedWeight = 0;
  private windowStart = Date.now();
  private readonly maxSafeWeightPerMin = 1000;

  get currentWeight(): number {
    if (Date.now() - this.windowStart >= 60_000) {
      this.usedWeight = 0;
      this.windowStart = Date.now();
    }
    return this.usedWeight;
  }

  async acquire(weight: number): Promise<void> {
    const now = Date.now();
    if (now - this.windowStart >= 60_000) {
      this.usedWeight = 0;
      this.windowStart = now;
    }
    if (this.usedWeight + weight > this.maxSafeWeightPerMin) {
      const waitMs = Math.max(250, 60_000 - (now - this.windowStart) + 150);
      await sleep(waitMs);
      this.usedWeight = 0;
      this.windowStart = Date.now();
    }
    this.usedWeight += weight;
  }

  reportHeaderWeight(headerVal: string | null): void {
    if (!headerVal) return;
    const parsed = parseInt(headerVal, 10);
    if (!Number.isNaN(parsed) && parsed >= 0) {
      this.usedWeight = Math.max(this.usedWeight, parsed);
    }
  }
}

export const binanceRateLimiter = new RateLimiter();

const preferredEndpointIndex: Record<MarketType, number> = {
  spot: 0,
  perp: 0,
};

async function fetchWithFailover<T>(
  market: MarketType,
  pathAndQuery: string,
  weight: number,
  signal?: AbortSignal,
  onWeightUpdate?: (w: number) => void
): Promise<T> {
  const bases = market === 'spot' ? SPOT_REST_BASES : PERP_REST_BASES;
  let lastError: Error | null = null;

  await binanceRateLimiter.acquire(weight);
  onWeightUpdate?.(binanceRateLimiter.currentWeight);

  for (let attempt = 0; attempt < bases.length * 2; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const baseIdx = (preferredEndpointIndex[market] + attempt) % bases.length;
    const url = `${bases[baseIdx]}${pathAndQuery}`;

    try {
      const res = await fetch(url, { signal });
      binanceRateLimiter.reportHeaderWeight(
        res.headers.get('x-mbx-used-weight-1m') ??
          res.headers.get('X-MBX-USED-WEIGHT-1M')
      );
      onWeightUpdate?.(binanceRateLimiter.currentWeight);

      if (res.status === 429 || res.status === 418) {
        const retryHeader = res.headers.get('Retry-After');
        const retrySec = retryHeader ? parseInt(retryHeader, 10) : 0;
        const backoffMs =
          retrySec > 0
            ? retrySec * 1000
            : Math.min(15_000, 1000 * Math.pow(2, attempt)) + Math.random() * 400;
        await sleep(backoffMs);
        continue;
      }

      if (res.status === 451 || res.status === 403) {
        lastError = new Error(
          market === 'perp'
            ? 'Binance Futures API returned HTTP 451/403 in your region (Spot feed uses global data-api.binance.vision mirror).'
            : `Endpoint ${bases[baseIdx]} restricted (${res.status})`
        );
        continue;
      }

      if (!res.ok) {
        lastError = new Error(`Binance REST error ${res.status}: ${res.statusText}`);
        await sleep(300 * (attempt + 1));
        continue;
      }

      preferredEndpointIndex[market] = baseIdx;
      return (await res.json()) as T;
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      lastError = err instanceof Error ? err : new Error(String(err));
      await sleep(250 * (attempt + 1));
    }
  }

  throw lastError ?? new Error('Failed to fetch from Binance API endpoints');
}

const symbolCatalogCache: Partial<Record<MarketType, CryptoInstrument[]>> = {};

interface RawExchangeSymbol {
  symbol: string;
  status: string;
  baseAsset: string;
  quoteAsset: string;
  contractType?: string;
}

export async function fetchExchangeUsdtSymbols(
  market: MarketType
): Promise<CryptoInstrument[]> {
  if (symbolCatalogCache[market]) {
    return symbolCatalogCache[market]!;
  }

  const cacheKey = `exchangeSymbols:v2:${market}`;
  const cached = await marketCache.getPreference<{
    updatedAt: number;
    items: CryptoInstrument[];
  }>(cacheKey);
  if (
    cached &&
    Date.now() - cached.updatedAt < 12 * 3600_000 &&
    cached.items.length > 0
  ) {
    symbolCatalogCache[market] = cached.items;
    return cached.items;
  }

  try {
    const data = await fetchWithFailover<{ symbols?: RawExchangeSymbol[] }>(
      market,
      '/exchangeInfo',
      10
    );
    const featuredBySym = new Map<string, CryptoInstrument>();
    for (const f of FEATURED_INSTRUMENTS) {
      featuredBySym.set(f.symbol, f);
    }

    const discovered: CryptoInstrument[] = [];
    const seen = new Set<string>();

    const rawList = data.symbols ?? [];
    const activeBySym = new Map<string, RawExchangeSymbol>();
    for (const s of rawList) {
      const isTrading = s.status === 'TRADING';
      const isUsdt = s.quoteAsset === 'USDT';
      const isPerpOk =
        !s.contractType ||
        s.contractType === 'PERPETUAL' ||
        s.contractType === 'TRADIFI_PERPETUAL';
      if (isTrading && isUsdt && isPerpOk) {
        activeBySym.set(s.symbol, s);
      }
    }

    // Include featured instruments (including Gold XAUUSDT even when browsing from Spot, auto-routed to Perp on click)
    for (const feat of FEATURED_INSTRUMENTS) {
      const isCrossMarketGoldOrMetal = feat.category === 'Gold & Metals';
      if (
        activeBySym.size === 0 ||
        activeBySym.has(feat.symbol) ||
        isCrossMarketGoldOrMetal
      ) {
        discovered.push(feat);
        seen.add(feat.symbol);
      }
    }

    for (const [sym, s] of activeBySym.entries()) {
      if (seen.has(sym)) continue;
      if (s.baseAsset.endsWith('UP') || s.baseAsset.endsWith('DOWN')) continue;
      const existing = featuredBySym.get(sym);
      const isTradFi = s.contractType === 'TRADIFI_PERPETUAL';
      discovered.push(
        existing ?? {
          symbol: s.symbol,
          baseAsset: s.baseAsset,
          quoteAsset: s.quoteAsset,
          name: isTradFi ? `${s.baseAsset} (TradFi Perp)` : s.baseAsset,
          category: isTradFi ? 'TradFi' : 'All',
          defaultTick: 0,
          supportedMarkets: isTradFi ? ['perp'] : undefined,
        }
      );
      seen.add(sym);
    }

    if (discovered.length > 0) {
      symbolCatalogCache[market] = discovered;
      void marketCache.setPreference(cacheKey, {
        updatedAt: Date.now(),
        items: discovered,
      });
      return discovered;
    }
  } catch {
    // Fallback to featured list
  }

  return FEATURED_INSTRUMENTS;
}

type RawBinanceKline = [
  number,
  string,
  string,
  string,
  string,
  string,
  number,
  string,
  number,
  string,
  string,
  string
];

function parseRawKline(raw: RawBinanceKline): KlineBar {
  return {
    openTime: Number(raw[0]),
    open: parseFloat(raw[1]),
    high: parseFloat(raw[2]),
    low: parseFloat(raw[3]),
    close: parseFloat(raw[4]),
    volume: parseFloat(raw[5]),
    closeTime: Number(raw[6]),
    quoteVolume: parseFloat(raw[7]),
    trades: Number(raw[8]),
    takerBuyBaseVolume: parseFloat(raw[9]),
    takerBuyQuoteVolume: parseFloat(raw[10]),
  };
}

interface RawBinanceAggTrade {
  a: number;
  p: string;
  q: string;
  f: number;
  l: number;
  T: number;
  m: boolean;
}

function parseRawAggTrade(raw: RawBinanceAggTrade): AggTrade {
  return {
    id: raw.a,
    price: parseFloat(raw.p),
    qty: parseFloat(raw.q),
    time: raw.T,
    isBuyerMaker: raw.m,
  };
}

/**
 * Finds missing intervals inside [startTimeMs, endTimeMs] for any kline stepMinutes (default 1m).
 */
export function findMissingKlineRanges(
  cachedBars: KlineBar[],
  startTimeMs: number,
  endTimeMs: number,
  stepMinutes = 1
): Array<{ start: number; end: number }> {
  const stepMs = Math.max(1, stepMinutes) * MS_PER_MINUTE;
  const alignedStart = Math.floor(startTimeMs / stepMs) * stepMs;
  const alignedEnd = Math.floor(endTimeMs / stepMs) * stepMs;
  if (alignedEnd < alignedStart) return [];

  if (cachedBars.length === 0) {
    return [{ start: alignedStart, end: alignedEnd }];
  }

  const missing: Array<{ start: number; end: number }> = [];
  let cursor = alignedStart;

  for (const bar of cachedBars) {
    if (bar.openTime < cursor) continue;
    if (bar.openTime > alignedEnd) break;
    if (bar.openTime > cursor) {
      missing.push({
        start: cursor,
        end: bar.openTime - stepMs,
      });
    }
    cursor = bar.openTime + stepMs;
  }

  if (cursor <= alignedEnd) {
    missing.push({ start: cursor, end: alignedEnd });
  }

  const coalesced: Array<{ start: number; end: number }> = [];
  for (const gap of missing) {
    const prev = coalesced[coalesced.length - 1];
    if (prev && gap.start - prev.end <= 15 * stepMs) {
      prev.end = gap.end;
    } else {
      coalesced.push({ ...gap });
    }
  }

  return coalesced;
}

/**
 * High-speed adaptive historical kline loader:
 * Uses '15m' / '30m' / '5m' / '1m' matched to the active chart configuration,
 * fetching 6 chunks in parallel from newest to oldest with chunked IndexedDB persistence.
 */
export async function loadHistoricalKlines(params: {
  market: MarketType;
  symbol?: string;
  interval?: FetchKlineInterval;
  startTimeMs: number;
  endTimeMs: number;
  existingBars?: KlineBar[];
  signal?: AbortSignal;
  onProgress?: (bars: KlineBar[], gapsRepaired: number) => void;
  onWeightUpdate?: (weight: number) => void;
}): Promise<{ bars: KlineBar[]; gapsRepaired: number }> {
  const {
    market,
    symbol = 'BTCUSDT',
    interval = '15m',
    startTimeMs,
    endTimeMs,
    existingBars = [],
    signal,
    onProgress,
    onWeightUpdate,
  } = params;

  const sym = symbol.toUpperCase();
  const stepMin = intervalToMinutes(interval);
  const stepMs = stepMin * MS_PER_MINUTE;

  const cached = await marketCache.getKlines(
    market,
    startTimeMs,
    endTimeMs,
    sym,
    interval
  );
  const byOpenTime = new Map<number, KlineBar>();
  for (const b of existingBars) {
    if (b.openTime >= startTimeMs - stepMs && b.openTime <= endTimeMs + stepMs) {
      byOpenTime.set(b.openTime, b);
    }
  }
  for (const b of cached) {
    byOpenTime.set(b.openTime, b);
  }

  const initialCombined = Array.from(byOpenTime.values()).sort(
    (a, b) => a.openTime - b.openTime
  );

  if (initialCombined.length > 0) {
    onProgress?.(initialCombined, 0);
  }

  const safeEnd = Math.floor(endTimeMs / stepMs) * stepMs;
  const trimmedCache = initialCombined.filter((b) => b.openTime < safeEnd - stepMs);
  const gaps = findMissingKlineRanges(trimmedCache, startTimeMs, safeEnd, stepMin);

  if (gaps.length === 0) {
    return { bars: initialCombined, gapsRepaired: 0 };
  }

  const pageLimit = 1000;
  const chunkSpanMs = pageLimit * stepMs;
  let gapsRepaired = 0;

  const windows: Array<{ start: number; end: number }> = [];
  for (const gap of gaps) {
    if (gap.start > startTimeMs && initialCombined.length > 0) {
      gapsRepaired++;
    }
    let cursor = gap.start;
    while (cursor <= gap.end) {
      const queryEnd = Math.min(
        gap.end + stepMs - 1,
        cursor + chunkSpanMs - 1
      );
      windows.push({ start: cursor, end: queryEnd });
      cursor = queryEnd + 1;
    }
  }

  // Newest windows first so active & recent weeks render immediately in <150ms
  windows.sort((a, b) => b.start - a.start);

  const concurrency = market === 'spot' ? 6 : 4;
  let lastProgressEmitAt = 0;
  const unsavedBuffer: KlineBar[] = [];

  for (let i = 0; i < windows.length; i += concurrency) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const batch = windows.slice(i, i + concurrency);
    const batchResults = await Promise.all(
      batch.map(async (win) => {
        const path = `/klines?symbol=${encodeURIComponent(sym)}&interval=${interval}&startTime=${win.start}&endTime=${win.end}&limit=${pageLimit}`;
        const rawRows = await fetchWithFailover<RawBinanceKline[]>(
          market,
          path,
          market === 'spot' ? 2 : 5,
          signal,
          onWeightUpdate
        );
        return rawRows.map(parseRawKline);
      })
    );

    let addedInBatch = 0;
    for (const rows of batchResults) {
      for (const p of rows) {
        addedInBatch++;
        unsavedBuffer.push(p);
        byOpenTime.set(p.openTime, p);
      }
    }

    const now = Date.now();
    const isFirstBatch = i === 0;
    const isLastBatch = i + concurrency >= windows.length;

    if (
      addedInBatch > 0 &&
      (isFirstBatch || isLastBatch || now - lastProgressEmitAt >= 350)
    ) {
      lastProgressEmitAt = now;
      const mergedSorted = Array.from(byOpenTime.values()).sort(
        (a, b) => a.openTime - b.openTime
      );
      onProgress?.(mergedSorted, gapsRepaired);
    }
  }

  if (unsavedBuffer.length > 0) {
    void marketCache.putKlines(market, unsavedBuffer, sym, interval);
  }

  const finalBars = Array.from(byOpenTime.values()).sort(
    (a, b) => a.openTime - b.openTime
  );
  return { bars: finalBars, gapsRepaired };
}

export async function backfillHistoricalAggTrades(params: {
  market: MarketType;
  symbol?: string;
  startTimeMs: number;
  endTimeMs: number;
  maxPages?: number;
  signal?: AbortSignal;
  onChunk?: (allTrades: AggTrade[], progressPct: number) => void;
  onWeightUpdate?: (weight: number) => void;
}): Promise<AggTrade[]> {
  const {
    market,
    symbol = 'BTCUSDT',
    startTimeMs,
    endTimeMs,
    maxPages = 24,
    signal,
    onChunk,
    onWeightUpdate,
  } = params;

  const sym = symbol.toUpperCase();
  const cached = await marketCache.getTrades(market, startTimeMs, endTimeMs, sym);
  const tradeMap = new Map<number, AggTrade>();
  for (const t of cached) tradeMap.set(t.id, t);

  if (cached.length > 0) {
    onChunk?.(cached, 15);
  }

  const targetStart = Math.max(startTimeMs, endTimeMs - 8 * 3600_000);
  let fetchCursorStart = targetStart;

  if (cached.length > 0) {
    const latestCachedTime = cached[cached.length - 1].time;
    if (latestCachedTime > targetStart) {
      fetchCursorStart = latestCachedTime + 1;
    }
  }

  if (fetchCursorStart >= endTimeMs - 2_000) {
    onChunk?.(cached, 100);
    return cached;
  }

  const totalSpan = Math.max(1, endTimeMs - fetchCursorStart);
  let cursor = fetchCursorStart;
  let pagesFetched = 0;

  while (cursor < endTimeMs && pagesFetched < maxPages) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const windowEnd = Math.min(endTimeMs, cursor + 55 * MS_PER_MINUTE);
    const path = `/aggTrades?symbol=${encodeURIComponent(sym)}&startTime=${cursor}&endTime=${windowEnd}&limit=1000`;
    const weight = market === 'spot' ? 2 : 20;

    const rawTrades = await fetchWithFailover<RawBinanceAggTrade[]>(
      market,
      path,
      weight,
      signal,
      onWeightUpdate
    );

    pagesFetched++;

    if (rawTrades.length === 0) {
      cursor = windowEnd + 1;
    } else {
      const parsed = rawTrades.map(parseRawAggTrade);
      await marketCache.putTrades(market, parsed, sym);
      for (const tr of parsed) {
        tradeMap.set(tr.id, tr);
      }
      const lastTime = parsed[parsed.length - 1].time;
      cursor = rawTrades.length < 1000 ? windowEnd + 1 : Math.max(cursor + 1, lastTime + 1);
    }

    const pct = Math.min(
      100,
      Math.round(
        Math.max(
          ((cursor - fetchCursorStart) / totalSpan) * 100,
          (pagesFetched / maxPages) * 100
        )
      )
    );

    if (pagesFetched % 4 === 0 || cursor >= endTimeMs || pagesFetched >= maxPages) {
      const sorted = Array.from(tradeMap.values()).sort(
        (a, b) => a.time - b.time || a.id - b.id
      );
      onChunk?.(sorted, pct);
    }
  }

  const finalTrades = Array.from(tradeMap.values()).sort(
    (a, b) => a.time - b.time || a.id - b.id
  );
  onChunk?.(finalTrades, 100);
  return finalTrades;
}

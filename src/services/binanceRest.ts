import type { AggTrade, KlineBar, MarketType } from '../core/types';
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
  private readonly maxSafeWeightPerMin = 900; // Conservative ceiling below Binance 1200/2400 limits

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
        // Endpoint restricted in user's region; rotate to next mirror immediately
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

type RawBinanceKline = [
  number, // 0: Open time
  string, // 1: Open
  string, // 2: High
  string, // 3: Low
  string, // 4: Close
  string, // 5: Volume
  number, // 6: Close time
  string, // 7: Quote asset volume
  number, // 8: Number of trades
  string, // 9: Taker buy base asset volume
  string, // 10: Taker buy quote asset volume
  string  // 11: Ignore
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
  a: number; // Aggregate tradeId
  p: string; // Price
  q: string; // Quantity
  f: number; // First tradeId
  l: number; // Last tradeId
  T: number; // Timestamp
  m: boolean; // Was the buyer the maker?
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
 * Finds missing 1-minute intervals inside [startTimeMs, endTimeMs] given sorted cached bars.
 */
export function findMissingKlineRanges(
  cachedBars: KlineBar[],
  startTimeMs: number,
  endTimeMs: number
): Array<{ start: number; end: number }> {
  const alignedStart = Math.floor(startTimeMs / MS_PER_MINUTE) * MS_PER_MINUTE;
  const alignedEnd = Math.floor(endTimeMs / MS_PER_MINUTE) * MS_PER_MINUTE;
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
        end: bar.openTime - MS_PER_MINUTE,
      });
    }
    cursor = bar.openTime + MS_PER_MINUTE;
  }

  if (cursor <= alignedEnd) {
    missing.push({ start: cursor, end: alignedEnd });
  }

  // Coalesce tiny nearby gaps within 15 minutes into single REST calls to save request weight
  const coalesced: Array<{ start: number; end: number }> = [];
  for (const gap of missing) {
    const prev = coalesced[coalesced.length - 1];
    if (prev && gap.start - prev.end <= 15 * MS_PER_MINUTE) {
      prev.end = gap.end;
    } else {
      coalesced.push({ ...gap });
    }
  }

  return coalesced;
}

/**
 * Loads historical 1m klines for [startTimeMs, endTimeMs], combining IndexedDB cache
 * with paginated Binance REST requests and automatic missing-data gap repair.
 */
export async function loadHistoricalKlines(params: {
  market: MarketType;
  startTimeMs: number;
  endTimeMs: number;
  signal?: AbortSignal;
  onProgress?: (bars: KlineBar[], gapsRepaired: number) => void;
  onWeightUpdate?: (weight: number) => void;
}): Promise<{ bars: KlineBar[]; gapsRepaired: number }> {
  const { market, startTimeMs, endTimeMs, signal, onProgress, onWeightUpdate } = params;

  const cached = await marketCache.getKlines(market, startTimeMs, endTimeMs);
  if (cached.length > 0) {
    onProgress?.(cached, 0);
  }

  // Always refresh the latest 2 minutes since an open candle may have updated
  const safeEnd = Math.floor(endTimeMs / MS_PER_MINUTE) * MS_PER_MINUTE;
  const trimmedCache = cached.filter((b) => b.openTime < safeEnd - MS_PER_MINUTE);
  const gaps = findMissingKlineRanges(trimmedCache, startTimeMs, safeEnd);

  if (gaps.length === 0) {
    return { bars: cached, gapsRepaired: 0 };
  }

  const byOpenTime = new Map<number, KlineBar>();
  for (const b of cached) byOpenTime.set(b.openTime, b);

  const pageLimit = market === 'spot' ? 1000 : 1500;
  let gapsRepaired = 0;

  for (const gap of gaps) {
    let cursor = gap.start;
    if (gap.start > startTimeMs && cached.length > 0) {
      gapsRepaired++;
    }

    while (cursor <= gap.end) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

      const queryEnd = Math.min(
        gap.end + MS_PER_MINUTE - 1,
        cursor + pageLimit * MS_PER_MINUTE - 1
      );
      const path = `/klines?symbol=BTCUSDT&interval=1m&startTime=${cursor}&endTime=${queryEnd}&limit=${pageLimit}`;
      const rawRows = await fetchWithFailover<RawBinanceKline[]>(
        market,
        path,
        2,
        signal,
        onWeightUpdate
      );

      if (rawRows.length === 0) {
        // Exchange maintenance gap — advance cursor past queried window
        cursor = queryEnd + 1;
        continue;
      }

      const parsed = rawRows.map(parseRawKline);
      await marketCache.putKlines(market, parsed);

      for (const p of parsed) {
        byOpenTime.set(p.openTime, p);
      }

      const lastFetchedOpen = parsed[parsed.length - 1].openTime;
      cursor = Math.max(cursor + MS_PER_MINUTE, lastFetchedOpen + MS_PER_MINUTE);

      const mergedSorted = Array.from(byOpenTime.values()).sort(
        (a, b) => a.openTime - b.openTime
      );
      onProgress?.(mergedSorted, gapsRepaired);

      if (rawRows.length < pageLimit && cursor > queryEnd) {
        break;
      }
    }
  }

  const finalBars = Array.from(byOpenTime.values()).sort(
    (a, b) => a.openTime - b.openTime
  );
  return { bars: finalBars, gapsRepaired };
}

/**
 * Backfills actual trade data (aggTrades) from Binance REST + IndexedDB cache
 * for accurate trade-based Volume Profile and Delta calculation.
 * Works backwards from most recent window to oldest so the active/latest session
 * upgrades to exact trade volume immediately.
 */
export async function backfillHistoricalAggTrades(params: {
  market: MarketType;
  startTimeMs: number;
  endTimeMs: number;
  maxPages?: number;
  signal?: AbortSignal;
  onChunk?: (allTrades: AggTrade[], progressPct: number) => void;
  onWeightUpdate?: (weight: number) => void;
}): Promise<AggTrade[]> {
  const {
    market,
    startTimeMs,
    endTimeMs,
    maxPages = 35,
    signal,
    onChunk,
    onWeightUpdate,
  } = params;

  const cached = await marketCache.getTrades(market, startTimeMs, endTimeMs);
  const tradeMap = new Map<number, AggTrade>();
  for (const t of cached) tradeMap.set(t.id, t);

  if (cached.length > 0) {
    onChunk?.(cached, 15);
  }

  // Determine uncovered tail/recent window to backfill with real aggTrades
  // Focus REST trade pagination on recent active window up to maxPages * 1000 aggTrades
  const targetStart = Math.max(startTimeMs, endTimeMs - 12 * 3600_000);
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

    // Binance Spot/Futures aggTrades accepts max ~1h window when both startTime and endTime are set
    const windowEnd = Math.min(endTimeMs, cursor + 55 * MS_PER_MINUTE);
    const path = `/aggTrades?symbol=BTCUSDT&startTime=${cursor}&endTime=${windowEnd}&limit=1000`;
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
      await marketCache.putTrades(market, parsed);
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

    if (pagesFetched % 3 === 0 || cursor >= endTimeMs || pagesFetched >= maxPages) {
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

import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { selectOptimalKlineInterval } from '../core/candleAggregator';
import {
  buildTickLadder,
  computeAutoTickSize,
  FEATURED_INSTRUMENTS,
  formatInstrumentPrice,
  resolveSymbolForMarket,
} from '../core/instruments';
import { computeTpoProfiles } from '../core/tpoEngine';
import type { AggTrade, KlineBar } from '../core/types';
import { findMissingKlineRanges } from '../services/binanceRest';
import { AuctionLensCache } from '../services/indexedDbCache';

function dummyBar(openTime: number): KlineBar {
  return {
    openTime,
    closeTime: openTime + 59_999,
    open: 90000,
    high: 90100,
    low: 89950,
    close: 90050,
    volume: 12,
    quoteVolume: 1_080_000,
    trades: 100,
    takerBuyBaseVolume: 7,
    takerBuyQuoteVolume: 630_000,
  };
}

describe('Missing Data Gap Detection & Coalescing', () => {
  it('identifies missing 1m kline windows and coalesces adjacent short gaps', () => {
    const t0 = Date.UTC(2026, 10, 28, 0, 0, 0);
    const m1 = 60_000;

    // Present: 0m, 1m, [missing 2m..4m], present 5m..30m, [missing 31m..35m]
    const cached: KlineBar[] = [dummyBar(t0), dummyBar(t0 + m1)];
    for (let i = 5; i <= 30; i++) {
      cached.push(dummyBar(t0 + i * m1));
    }

    const gaps = findMissingKlineRanges(cached, t0, t0 + 35 * m1);
    // Gap 1: 2m..4m, Gap 2: 31m..35m (27 minutes apart -> >15m threshold, stays 2 separate gaps)
    expect(gaps).toEqual([
      { start: t0 + 2 * m1, end: t0 + 4 * m1 },
      { start: t0 + 31 * m1, end: t0 + 35 * m1 },
    ]);
  });
});

describe('IndexedDB Local Market Cache', () => {
  it('stores, deduplicates, and queries klines and chunked aggTrades per market feed', async () => {
    const cache = new AuctionLensCache();
    await cache.clearMarketCache();

    const t0 = Date.UTC(2026, 10, 28, 12, 0, 0);
    await cache.putKlines('spot', [dummyBar(t0), dummyBar(t0 + 60_000)]);
    await cache.putKlines('perp', [dummyBar(t0)]);

    const spotBars = await cache.getKlines('spot', t0, t0 + 120_000);
    const perpBars = await cache.getKlines('perp', t0, t0 + 120_000);
    expect(spotBars).toHaveLength(2);
    expect(perpBars).toHaveLength(1);

    const tradesBatch1: AggTrade[] = [
      { id: 101, price: 91000, qty: 0.5, time: t0 + 1_000, isBuyerMaker: false },
      { id: 102, price: 91020, qty: 1.2, time: t0 + 5_000, isBuyerMaker: true },
    ];
    // Overlapping duplicate id 102 + new trade 103
    const tradesBatch2: AggTrade[] = [
      { id: 102, price: 91020, qty: 1.2, time: t0 + 5_000, isBuyerMaker: true },
      { id: 103, price: 91050, qty: 2.0, time: t0 + 8_000, isBuyerMaker: false },
    ];

    await cache.putTrades('spot', tradesBatch1);
    await cache.putTrades('spot', tradesBatch2);

    const cachedTrades = await cache.getTrades('spot', t0, t0 + 60_000);
    expect(cachedTrades).toHaveLength(3);
    expect(cachedTrades.map((t) => t.id)).toEqual([101, 102, 103]);

    // Verify per-symbol isolation (ETHUSDT vs SOLUSDT vs BTCUSDT)
    await cache.putKlines('spot', [dummyBar(t0)], 'SOLUSDT');
    const solBars = await cache.getKlines('spot', t0, t0 + 120_000, 'SOLUSDT');
    const ethBars = await cache.getKlines('spot', t0, t0 + 120_000, 'ETHUSDT');
    expect(solBars).toHaveLength(1);
    expect(ethBars).toHaveLength(0);
  });
});

describe('Multi-Crypto Auto-Tick & Sub-Cent TPO Precision', () => {
  it('computes sensible auto-ticks and TPO profiles for ETH, SOL, DOGE, and PEPE', () => {
    const ethTick = computeAutoTickSize(3200, 140);
    const solTick = computeAutoTickSize(185, 9);
    const dogeTick = computeAutoTickSize(0.35, 0.025);
    const pepeTick = computeAutoTickSize(0.000018, 0.0000018);

    expect(ethTick).toBeGreaterThanOrEqual(2);
    expect(ethTick).toBeLessThanOrEqual(10);
    expect(solTick).toBeGreaterThanOrEqual(0.1);
    expect(solTick).toBeLessThanOrEqual(1);
    expect(dogeTick).toBeGreaterThanOrEqual(0.0002);
    expect(dogeTick).toBeLessThanOrEqual(0.002);
    expect(pepeTick).toBeGreaterThanOrEqual(1e-8);
    expect(pepeTick).toBeLessThanOrEqual(2e-7);

    expect(buildTickLadder(185, solTick).length).toBeGreaterThanOrEqual(5);
    expect(formatInstrumentPrice(0.3542, 0.0005)).toBe('0.3542');

    // Verify sub-cent DOGE TPO calculation produces distinct multi-row Value Area & POC
    const dayStart = Date.UTC(2026, 11, 1, 0, 0, 0);
    const m30 = 30 * 60_000;
    const dogeBars: KlineBar[] = [
      {
        ...dummyBar(dayStart),
        open: 0.351,
        low: 0.35,
        high: 0.354,
        close: 0.353,
      },
      {
        ...dummyBar(dayStart + m30),
        open: 0.353,
        low: 0.3515,
        high: 0.356,
        close: 0.355,
      },
    ];
    const profiles = computeTpoProfiles({
      bars: dogeBars,
      trades: [],
      config: {
        mode: 'daily',
        openHourUTC: 0,
        openMinuteUTC: 0,
        customDurationMinutes: 480,
        bracketMinutes: 30,
        ibBrackets: 2,
        valueAreaPct: 70,
        tickSize: 0.0005,
      },
      referenceNowMs: dayStart + 3 * m30,
    });

    expect(profiles).toHaveLength(1);
    expect(profiles[0].rows.length).toBeGreaterThan(8);
    expect(profiles[0].pocPrice).toBeGreaterThanOrEqual(0.3515);
    expect(profiles[0].pocPrice).toBeLessThanOrEqual(0.354);
  });

  it('selects optimal adaptive Binance kline intervals without losing session/bracket alignment', () => {
    const baseCfg = {
      mode: 'daily' as const,
      openHourUTC: 0,
      openMinuteUTC: 0,
      customDurationMinutes: 480,
      bracketMinutes: 30,
      ibBrackets: 2,
      valueAreaPct: 70,
      tickSize: 50,
    };

    expect(
      selectOptimalKlineInterval({
        viewMode: 'tpo',
        candleInterval: '15m',
        sessionConfig: baseCfg,
      })
    ).toBe('15m');

    expect(
      selectOptimalKlineInterval({
        viewMode: 'tpo',
        candleInterval: '15m',
        sessionConfig: { ...baseCfg, mode: 'weekly' },
      })
    ).toBe('30m');

    expect(
      selectOptimalKlineInterval({
        viewMode: 'tpo',
        candleInterval: '15m',
        sessionConfig: { ...baseCfg, bracketMinutes: 5 },
      })
    ).toBe('5m');

    expect(
      selectOptimalKlineInterval({
        viewMode: 'candles',
        candleInterval: '1m',
        sessionConfig: baseCfg,
      })
    ).toBe('1m');

    // Verify Gold & Metals catalog and smart Spot <-> Perp symbol fallback
    const xau = FEATURED_INSTRUMENTS.find((i) => i.symbol === 'XAUUSDT');
    const paxg = FEATURED_INSTRUMENTS.find((i) => i.symbol === 'PAXGUSDT');
    expect(xau?.category).toBe('Gold & Metals');
    expect(paxg?.category).toBe('Gold & Metals');
    expect(resolveSymbolForMarket('XAUUSDT', 'perp')).toBe('XAUUSDT');
    expect(resolveSymbolForMarket('XAUUSDT', 'spot')).toBe('PAXGUSDT');
  });
});

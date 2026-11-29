import { describe, expect, it } from 'vitest';
import {
  buildFootprintBarsFromTrades,
  computeCumulativeVolumeDelta,
} from '../core/extensions';
import { getSessionWindow, indexToTpoLetter } from '../core/sessionUtils';
import {
  computeTpoProfiles,
  computeValueAreaBounds,
  findPocIndex,
} from '../core/tpoEngine';
import type { AggTrade, KlineBar, SessionConfig } from '../core/types';

const BASE_CONFIG: SessionConfig = {
  mode: 'daily',
  openHourUTC: 0,
  openMinuteUTC: 0,
  customDurationMinutes: 480,
  bracketMinutes: 30,
  ibBrackets: 2,
  valueAreaPct: 70,
  tickSize: 50,
};

function makeBar(
  openTime: number,
  low: number,
  high: number,
  open = low,
  close = high,
  volume = 10,
  takerBuy = 6
): KlineBar {
  return {
    openTime,
    closeTime: openTime + 59_999,
    open,
    high,
    low,
    close,
    volume,
    quoteVolume: volume * ((low + high) / 2),
    trades: 20,
    takerBuyBaseVolume: takerBuy,
    takerBuyQuoteVolume: takerBuy * ((low + high) / 2),
  };
}

describe('TPO Letter & Session Bucketing', () => {
  it('maps bracket indices to standard Market Profile letters (A-Z, a-z, AA+)', () => {
    expect(indexToTpoLetter(0)).toBe('A');
    expect(indexToTpoLetter(25)).toBe('Z');
    expect(indexToTpoLetter(26)).toBe('a');
    expect(indexToTpoLetter(51)).toBe('z');
    expect(indexToTpoLetter(52)).toBe('AA');
    expect(indexToTpoLetter(53)).toBe('AB');
  });

  it('anchors daily, weekly (Monday UTC), and custom session windows accurately', () => {
    const ts = Date.UTC(2026, 10, 25, 15, 0, 0); // Wed 2026-11-25 15:00 UTC

    const dailyCustomOpen = getSessionWindow(ts, {
      ...BASE_CONFIG,
      mode: 'daily',
      openHourUTC: 13,
      openMinuteUTC: 30,
    });
    expect(dailyCustomOpen.startTime).toBe(Date.UTC(2026, 10, 25, 13, 30, 0));

    // Before 13:30 UTC belongs to previous day's 13:30 UTC session
    const preOpenTs = Date.UTC(2026, 10, 25, 12, 0, 0);
    const prevDaily = getSessionWindow(preOpenTs, {
      ...BASE_CONFIG,
      mode: 'daily',
      openHourUTC: 13,
      openMinuteUTC: 30,
    });
    expect(prevDaily.startTime).toBe(Date.UTC(2026, 10, 24, 13, 30, 0));

    // Weekly session starts Monday 00:00 UTC (2026-11-23)
    const weekly = getSessionWindow(ts, { ...BASE_CONFIG, mode: 'weekly' });
    expect(weekly.startTime).toBe(Date.UTC(2026, 10, 23, 0, 0, 0));

    // Custom 8-hour (480m) session -> 08:00 to 16:00 UTC slot
    const custom8h = getSessionWindow(ts, {
      ...BASE_CONFIG,
      mode: 'custom',
      customDurationMinutes: 480,
    });
    expect(custom8h.startTime).toBe(Date.UTC(2026, 10, 25, 8, 0, 0));
    expect(custom8h.endTime).toBe(Date.UTC(2026, 10, 25, 16, 0, 0));
  });
});

describe('POC & CBOT Value Area Algorithm', () => {
  it('selects POC closest to range midpoint on equal TPO counts', () => {
    // Indices 0..6, midpoint is 3. Tie between idx 1 (count 5) and idx 3 (count 5) -> picks idx 3
    const counts = [1, 5, 3, 5, 2, 1, 1];
    expect(findPocIndex(counts)).toBe(3);
  });

  it('computes 70% Value Area using dual-row CBOT expansion around POC', () => {
    // Total TPOs = 1 + 2 + 4 + 8 + 5 + 3 + 1 = 24 -> 70% target = 16.8
    // POC at idx 3 (8).
    // Step 1: up(4,5)=5+3=8 vs down(2,1)=4+2=6 -> goes UP! acc = 8 + 8 = 16, highIdx = 5
    // Step 2: up(6)=1 vs down(2,1)=6 -> goes DOWN! acc = 16 + 6 = 22 >= 16.8, lowIdx = 1
    const weights = [1, 2, 4, 8, 5, 3, 1];
    const va = computeValueAreaBounds(weights, 3, 70);
    expect(va.lowIdx).toBe(1);
    expect(va.highIdx).toBe(5);
  });
});

describe('Full TPO Profile Mechanics (IB, Extensions, Single Prints, Poor High/Low, Naked POC)', () => {
  const day1Start = Date.UTC(2026, 10, 20, 0, 0, 0);
  const day2Start = Date.UTC(2026, 10, 21, 0, 0, 0);
  const day3Start = Date.UTC(2026, 10, 22, 0, 0, 0);
  const m30 = 30 * 60_000;

  it('detects Initial Balance, Range Extensions, Single Prints, Tails, and Poor Extremes', () => {
    // Tick size = 50
    // Period A (00:00): 90000 .. 90100 (ticks 90000, 90050, 90100)
    // Period B (00:30): 90000 .. 90150 (IB = 90000..90150; 90000 has A,B -> 2 TPOs at bottom = POOR LOW!)
    // Period C (01:00): rallies sharply from 90100 -> 90400 (creates single prints at 90200, 90250)
    // Period D (01:30): trades 90300 .. 90350 (leaves 90400 as 1-tick top, and 90200..90250 as interior single prints!)
    const bars: KlineBar[] = [
      makeBar(day1Start + 0 * m30, 90000, 90100),
      makeBar(day1Start + 1 * m30, 90000, 90150),
      makeBar(day1Start + 2 * m30, 90100, 90400),
      makeBar(day1Start + 3 * m30, 90300, 90350),
    ];

    const profiles = computeTpoProfiles({
      bars,
      trades: [],
      config: BASE_CONFIG,
      referenceNowMs: day2Start, // Day 1 is completed
    });

    expect(profiles).toHaveLength(1);
    const p = profiles[0];

    expect(p.ibLow).toBe(90000);
    expect(p.ibHigh).toBe(90150);
    expect(p.rangeExtensionUp).toBe(250); // 90400 - 90150
    expect(p.ibExtUpLetter).toBe('C');
    expect(p.rangeExtensionDown).toBe(0);

    // Bottom row 90000 visited in both A and B -> Poor Low
    expect(p.isPoorLow).toBe(true);

    // Interior single prints at 90200 and 90250 (2 ticks: 90200..90300)
    expect(p.singlePrintZones).toHaveLength(1);
    expect(p.singlePrintZones[0].lowPrice).toBe(90200);
    expect(p.singlePrintZones[0].highPrice).toBe(90300);
    expect(p.singlePrintZones[0].letter).toBe('C');
    expect(p.singlePrintZones[0].filledTime).toBeNull();
  });

  it('tracks Naked POC across sessions until tested by a subsequent session', () => {
    const bars: KlineBar[] = [
      // Day 1: POC centered at 90050 (visited in A, B, C)
      makeBar(day1Start + 0 * m30, 90000, 90100),
      makeBar(day1Start + 1 * m30, 90050, 90100),
      makeBar(day1Start + 2 * m30, 90000, 90050),

      // Day 2: Trades completely higher at 91000..91100 (does NOT test Day 1 POC 90050)
      makeBar(day2Start + 0 * m30, 91000, 91100),
      makeBar(day2Start + 1 * m30, 91050, 91100),
    ];

    const afterDay2 = computeTpoProfiles({
      bars,
      trades: [],
      config: BASE_CONFIG,
      referenceNowMs: day3Start,
    });

    expect(afterDay2).toHaveLength(2);
    expect(afterDay2[0].pocPrice).toBe(90050);
    expect(afterDay2[0].isNakedPOC).toBe(true);
    expect(afterDay2[0].pocTestedTime).toBeNull();

    // Day 3 drops back to 90050 in period B, testing Day 1's Naked POC
    const withDay3 = computeTpoProfiles({
      bars: [
        ...bars,
        makeBar(day3Start + 0 * m30, 90500, 90800),
        makeBar(day3Start + 1 * m30, 90040, 90500),
      ],
      trades: [],
      config: BASE_CONFIG,
      referenceNowMs: day3Start + 4 * m30,
    });

    expect(withDay3[0].isNakedPOC).toBe(false);
    expect(withDay3[0].pocTestedTime).toBe(day3Start + 1 * m30);
    // Day 2 POC (91050 or 91100) was still untouched by Day 3 -> Day 2 is Naked POC!
    expect(withDay3[1].isNakedPOC).toBe(true);
  });

  it('calculates exact Volume Profile, VPOC, Buy/Sell Volume, and Delta from actual AggTrades', () => {
    const trades: AggTrade[] = [
      // Price 90000 (tick 90000): 2 BTC buy
      { id: 1, price: 90010, qty: 2.0, time: day1Start + 1_000, isBuyerMaker: false },
      // Price 90060 (tick 90050): 8 BTC buy + 3 BTC sell = 11 BTC total (VPOC!)
      { id: 2, price: 90060, qty: 8.0, time: day1Start + 5_000, isBuyerMaker: false },
      { id: 3, price: 90075, qty: 3.0, time: day1Start + 9_000, isBuyerMaker: true },
      // Price 90110 (tick 90100): 4 BTC sell in period B
      { id: 4, price: 90110, qty: 4.0, time: day1Start + m30 + 2_000, isBuyerMaker: true },
    ];

    const profiles = computeTpoProfiles({
      bars: [],
      trades,
      config: BASE_CONFIG,
      referenceNowMs: day2Start,
    });

    expect(profiles).toHaveLength(1);
    const p = profiles[0];
    expect(p.volumeSource).toBe('trades');
    expect(p.totalVolume).toBeCloseTo(17.0, 5);
    expect(p.totalBuyVolume).toBeCloseTo(10.0, 5);
    expect(p.totalSellVolume).toBeCloseTo(7.0, 5);
    expect(p.cumulativeDelta).toBeCloseTo(3.0, 5);
    expect(p.vpocPrice).toBe(90050);
  });

  it('supports splitting a TPO profile and merging two adjacent TPO profiles accurately', () => {
    const bars: KlineBar[] = [
      makeBar(day1Start + 0 * m30, 90000, 90050),
      makeBar(day1Start + 1 * m30, 90050, 90100),
      makeBar(day1Start + 2 * m30, 90200, 90250),
      makeBar(day1Start + 3 * m30, 90200, 90300),
      makeBar(day2Start + 0 * m30, 90000, 90050),
    ];

    const base = computeTpoProfiles({
      bars,
      trades: [],
      config: BASE_CONFIG,
      referenceNowMs: day3Start,
    });
    expect(base).toHaveLength(2);

    // 1. Split Day 1 at bracket index 2 (Period C)
    const splitProfiles = computeTpoProfiles({
      bars,
      trades: [],
      config: BASE_CONFIG,
      operations: [
        {
          id: 'op-split',
          type: 'split',
          targetProfileId: base[0].id,
          splitBracketIndex: 2,
        },
      ],
      referenceNowMs: day3Start,
    });

    expect(splitProfiles).toHaveLength(3);
    expect(splitProfiles[0].isSplit).toBe(true);
    expect(splitProfiles[0].brackets.map((b) => b.letter)).toEqual(['A', 'B']);
    expect(splitProfiles[1].brackets.map((b) => b.letter)).toEqual(['C', 'D']);
    // Rows in [C, D] are 90200 (2), 90250 (2), 90300 (1) -> midpoint tie-breaker selects 90250
    expect(splitProfiles[1].pocPrice).toBe(90250);

    // 2. Merge Day 1 and Day 2 -> both days traded 90000..90050 in their 'A' periods, so 90000 must have >= 2 TPOs!
    const mergedProfiles = computeTpoProfiles({
      bars,
      trades: [],
      config: BASE_CONFIG,
      operations: [
        {
          id: 'op-merge',
          type: 'merge',
          firstProfileId: base[0].id,
          secondProfileId: base[1].id,
        },
      ],
      referenceNowMs: day3Start,
    });

    expect(mergedProfiles).toHaveLength(1);
    expect(mergedProfiles[0].isComposite).toBe(true);
    const row90000 = mergedProfiles[0].rows.find((r) => r.price === 90000);
    expect(row90000?.tpoCount).toBe(2);
  });
});

describe('Modular Order Flow Extensions (CVD & Footprint)', () => {
  it('computes Cumulative Volume Delta and diagonal Footprint imbalances', () => {
    const bars: KlineBar[] = [
      makeBar(0, 90000, 90050, 90000, 90050, 10, 7), // +4 delta
      makeBar(60_000, 90000, 90050, 90050, 90010, 8, 2), // -4 delta
    ];
    const cvd = computeCumulativeVolumeDelta(bars);
    expect(cvd[0].cvdClose).toBeCloseTo(4, 5);
    expect(cvd[1].cvdClose).toBeCloseTo(0, 5);

    const trades: AggTrade[] = [
      { id: 1, price: 90000, qty: 1.0, time: 1000, isBuyerMaker: true }, // Bid at 90000 = 1.0
      { id: 2, price: 90050, qty: 4.5, time: 2000, isBuyerMaker: false }, // Ask at 90050 = 4.5 (>= 3x Bid[90000])
    ];
    const footprints = buildFootprintBarsFromTrades(trades, 60_000, 50, 3.0);
    expect(footprints).toHaveLength(1);
    const cell90050 = footprints[0].levels.get(1801);
    expect(cell90050?.buyImbalance).toBe(true);
  });
});

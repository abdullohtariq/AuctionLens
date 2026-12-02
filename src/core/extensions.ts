import { priceToTickIndex, tickIndexToPrice } from './sessionUtils';
import type { AggTrade, KlineBar, TpoProfile } from './types';

/**
 * Modular Order Flow Extension Architecture
 * Allows future Footprint Charts, Cumulative Volume Delta (CVD) panes,
 * Absorption detectors, and Stacked Imbalance overlays to consume the exact
 * same trade/kline stream, tick bucketing, and Canvas coordinate space.
 */

export interface FootprintLevelCell {
  tickIndex: number;
  price: number;
  bidVolume: number; // Market sells hitting bid (isBuyerMaker === true)
  askVolume: number; // Market buys lifting ask (isBuyerMaker === false)
  delta: number;     // askVolume - bidVolume
  trades: number;
  buyImbalance: boolean;
  sellImbalance: boolean;
}

export interface FootprintBar {
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  totalVolume: number;
  delta: number;
  cumulativeDelta: number;
  pocPrice: number;
  levels: Map<number, FootprintLevelCell>;
}

export interface OrderFlowIndicatorPoint {
  time: number;
  cvdOpen: number;
  cvdHigh: number;
  cvdLow: number;
  cvdClose: number;
  volumeDelta: number;
}

export interface ChartCanvasCoordinateSystem {
  timeToX: (timestampMs: number) => number;
  xToTime: (xPx: number) => number;
  priceToY: (price: number) => number;
  yToPrice: (yPx: number) => number;
  tickSize: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface OrderFlowStudyPlugin<TData = unknown> {
  readonly id: string;
  readonly name: string;
  readonly placement: 'main-overlay' | 'sub-pane';
  compute(input: {
    bars: KlineBar[];
    trades: AggTrade[];
    profiles: TpoProfile[];
    tickSize: number;
  }): TData;
  render?(
    ctx: CanvasRenderingContext2D,
    data: TData,
    coords: ChartCanvasCoordinateSystem
  ): void;
}

/**
 * Built-in baseline CVD series calculator ready for sub-pane or stats integration.
 */
export function computeCumulativeVolumeDelta(bars: KlineBar[]): OrderFlowIndicatorPoint[] {
  let runningCvd = 0;
  const points: OrderFlowIndicatorPoint[] = [];

  for (const bar of bars) {
    const buyVol = bar.takerBuyBaseVolume;
    const sellVol = Math.max(0, bar.volume - buyVol);
    const delta = buyVol - sellVol;
    const cvdOpen = runningCvd;
    const cvdClose = runningCvd + delta;
    points.push({
      time: bar.openTime,
      cvdOpen,
      cvdHigh: Math.max(cvdOpen, cvdClose),
      cvdLow: Math.min(cvdOpen, cvdClose),
      cvdClose,
      volumeDelta: delta,
    });
    runningCvd = cvdClose;
  }

  return points;
}

/**
 * Built-in Footprint aggregator from raw AggTrade ticks for future Footprint view mode.
 */
export function buildFootprintBarsFromTrades(
  trades: AggTrade[],
  intervalMs: number,
  tickSize: number,
  imbalanceRatio = 3.0
): FootprintBar[] {
  if (trades.length === 0 || tickSize <= 0 || intervalMs <= 0) return [];

  const buckets = new Map<number, AggTrade[]>();
  for (const t of trades) {
    const bucketOpen = Math.floor(t.time / intervalMs) * intervalMs;
    let list = buckets.get(bucketOpen);
    if (!list) {
      list = [];
      buckets.set(bucketOpen, list);
    }
    list.push(t);
  }

  const sortedTimes = Array.from(buckets.keys()).sort((a, b) => a - b);
  const result: FootprintBar[] = [];
  let cvd = 0;

  for (const openTime of sortedTimes) {
    const barTrades = buckets.get(openTime)!;
    const levels = new Map<number, FootprintLevelCell>();
    let open = barTrades[0].price;
    let close = barTrades[barTrades.length - 1].price;
    let high = -Infinity;
    let low = Infinity;
    let totalVol = 0;
    let barDelta = 0;

    for (const tr of barTrades) {
      if (tr.price > high) high = tr.price;
      if (tr.price < low) low = tr.price;
      const tickIndex = priceToTickIndex(tr.price, tickSize);
      let cell = levels.get(tickIndex);
      if (!cell) {
        cell = {
          tickIndex,
          price: tickIndexToPrice(tickIndex, tickSize),
          bidVolume: 0,
          askVolume: 0,
          delta: 0,
          trades: 0,
          buyImbalance: false,
          sellImbalance: false,
        };
        levels.set(tickIndex, cell);
      }
      if (tr.isBuyerMaker) {
        cell.bidVolume += tr.qty;
        barDelta -= tr.qty;
      } else {
        cell.askVolume += tr.qty;
        barDelta += tr.qty;
      }
      cell.delta = cell.askVolume - cell.bidVolume;
      cell.trades += 1;
      totalVol += tr.qty;
    }

    // Diagonal bid/ask imbalance detection (Sierra Chart style: Ask[tick] vs Bid[tick - 1])
    let maxLevelVol = -1;
    let pocPrice = open;
    for (const [tickIdx, cell] of levels.entries()) {
      const levelVol = cell.bidVolume + cell.askVolume;
      if (levelVol > maxLevelVol) {
        maxLevelVol = levelVol;
        pocPrice = cell.price;
      }
      const lowerCell = levels.get(tickIdx - 1);
      if (lowerCell && lowerCell.bidVolume > 0 && cell.askVolume >= lowerCell.bidVolume * imbalanceRatio) {
        cell.buyImbalance = true;
      }
      const upperCell = levels.get(tickIdx + 1);
      if (upperCell && upperCell.askVolume > 0 && cell.bidVolume >= upperCell.askVolume * imbalanceRatio) {
        cell.sellImbalance = true;
      }
    }

    cvd += barDelta;
    result.push({
      openTime,
      closeTime: openTime + intervalMs - 1,
      open,
      high,
      low,
      close,
      totalVolume: totalVol,
      delta: barDelta,
      cumulativeDelta: cvd,
      pocPrice,
      levels,
    });
  }

  return result;
}

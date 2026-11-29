import type { KlineBar } from './types';

/**
 * Aggregates 1-minute KlineBars into any arbitrary timeframe in minutes (e.g. 5, 15, 30, 60).
 */
export function aggregateKlineBars(bars: KlineBar[], intervalMinutes: number): KlineBar[] {
  if (bars.length === 0) return [];
  if (intervalMinutes <= 1) return bars;

  const intervalMs = intervalMinutes * 60_000;
  const result: KlineBar[] = [];
  let current: KlineBar | null = null;
  let currentBucket = -1;

  for (const bar of bars) {
    const bucket = Math.floor(bar.openTime / intervalMs) * intervalMs;
    if (bucket !== currentBucket || !current) {
      if (current) result.push(current);
      currentBucket = bucket;
      current = {
        openTime: bucket,
        closeTime: bucket + intervalMs - 1,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
        quoteVolume: bar.quoteVolume,
        trades: bar.trades,
        takerBuyBaseVolume: bar.takerBuyBaseVolume,
        takerBuyQuoteVolume: bar.takerBuyQuoteVolume,
      };
    } else {
      if (bar.high > current.high) current.high = bar.high;
      if (bar.low < current.low) current.low = bar.low;
      current.close = bar.close;
      current.volume += bar.volume;
      current.quoteVolume += bar.quoteVolume;
      current.trades += bar.trades;
      current.takerBuyBaseVolume += bar.takerBuyBaseVolume;
      current.takerBuyQuoteVolume += bar.takerBuyQuoteVolume;
    }
  }

  if (current) result.push(current);
  return result;
}

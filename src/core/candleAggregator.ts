import type {
  CandleInterval,
  ChartViewMode,
  FetchKlineInterval,
  KlineBar,
  SessionConfig,
} from './types';

export function intervalToMinutes(interval: FetchKlineInterval | CandleInterval): number {
  switch (interval) {
    case '1m':
      return 1;
    case '5m':
      return 5;
    case '15m':
      return 15;
    case '30m':
      return 30;
  }
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

/**
 * Selects the coarsest Binance kline interval ('1m' | '5m' | '15m' | '30m')
 * that preserves 100% exact session boundaries, TPO brackets, and candle intervals.
 * - 30m klines fetch 20.8 days per single HTTP request (30x faster than 1m).
 * - 15m klines fetch 10.4 days per single HTTP request (15x faster than 1m).
 * - 5m klines fetch 3.5 days per single HTTP request (5x faster than 1m).
 */
export function selectOptimalKlineInterval(params: {
  viewMode: ChartViewMode;
  candleInterval: CandleInterval;
  sessionConfig: SessionConfig;
}): FetchKlineInterval {
  const { viewMode, candleInterval, sessionConfig } = params;

  const openAlign = sessionConfig.openMinuteUTC === 0 ? 60 : sessionConfig.openMinuteUTC;
  let step = gcd(sessionConfig.bracketMinutes, openAlign);

  if (sessionConfig.mode === 'custom') {
    step = gcd(step, sessionConfig.customDurationMinutes);
  }

  if (viewMode === 'candles') {
    step = gcd(step, intervalToMinutes(candleInterval));
  } else {
    // In TPO / Combined view, cap at 15m for 30m brackets (2 sub-bars per bracket)
    // and allow 30m for >= 60m brackets or Weekly sessions for maximum speed
    if (sessionConfig.mode !== 'weekly' && sessionConfig.bracketMinutes <= 30) {
      step = Math.min(step, 15);
    }
  }

  if (step % 30 === 0) return '30m';
  if (step % 15 === 0) return '15m';
  if (step % 5 === 0) return '5m';
  return '1m';
}

/**
 * Aggregates KlineBars into a target timeframe in minutes.
 */
export function aggregateKlineBars(bars: KlineBar[], intervalMinutes: number): KlineBar[] {
  if (bars.length === 0) return [];
  if (intervalMinutes <= 1) return bars;

  const intervalMs = intervalMinutes * 60_000;
  // Fast path if input bars are already at or coarser than target interval
  if (bars.length >= 2) {
    const sampleStep = bars[1].openTime - bars[0].openTime;
    if (sampleStep >= intervalMs) return bars;
  }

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

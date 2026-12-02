import type {
  AggTrade,
  FetchKlineInterval,
  KlineBar,
  MarketType,
} from '../core/types';

function buildSpotWsUrls(symbolLower: string, interval: FetchKlineInterval): string[] {
  return [
    `wss://data-stream.binance.vision/stream?streams=${symbolLower}@kline_${interval}/${symbolLower}@aggTrade`,
    `wss://stream.binance.com:9443/stream?streams=${symbolLower}@kline_${interval}/${symbolLower}@aggTrade`,
    `wss://stream.binance.com:443/stream?streams=${symbolLower}@kline_${interval}/${symbolLower}@aggTrade`,
  ];
}

function buildPerpWsUrls(symbolLower: string, interval: FetchKlineInterval): string[] {
  return [
    `wss://fstream.binance.com/stream?streams=${symbolLower}@kline_${interval}/${symbolLower}@aggTrade`,
  ];
}

interface WsCombinedEnvelope {
  stream: string;
  data: Record<string, unknown>;
}

interface WsKlinePayload {
  e: 'kline';
  E: number;
  s: string;
  k: {
    t: number;
    T: number;
    o: string;
    c: string;
    h: string;
    l: string;
    v: string;
    n: number;
    x: boolean;
    q: string;
    V: string;
    Q: string;
  };
}

interface WsAggTradePayload {
  e: 'aggTrade';
  E: number;
  a: number;
  p: string;
  q: string;
  T: number;
  m: boolean;
}

export interface LiveFeedCallbacks {
  onStatusChange: (
    status: 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'error',
    attempt: number,
    errorMessage?: string
  ) => void;
  onBatch: (payload: {
    barUpdates: KlineBar[];
    closedBars: KlineBar[];
    trades: AggTrade[];
    lastMessageTime: number;
  }) => void;
  onReconnectedAfterGap: () => void;
}

export class BinanceLiveSocket {
  private ws: WebSocket | null = null;
  private market: MarketType;
  private symbolLower: string;
  private interval: FetchKlineInterval;
  private callbacks: LiveFeedCallbacks;
  private disposed = false;
  private reconnectAttempt = 0;
  private urlIndex = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private lastMessageAt = 0;
  private hadPreviousConnection = false;

  private pendingBarByOpenTime = new Map<number, KlineBar>();
  private pendingClosedBars: KlineBar[] = [];
  private pendingTrades: AggTrade[] = [];

  constructor(
    market: MarketType,
    callbacks: LiveFeedCallbacks,
    symbol = 'BTCUSDT',
    interval: FetchKlineInterval = '15m'
  ) {
    this.market = market;
    this.symbolLower = symbol.toLowerCase();
    this.interval = interval;
    this.callbacks = callbacks;
  }

  start(): void {
    this.disposed = false;
    this.connect();
    this.flushTimer = setInterval(() => this.flushBatch(), 120);
    this.watchdogTimer = setInterval(() => this.checkWatchdog(), 5_000);
  }

  private connect(): void {
    if (this.disposed) return;
    this.cleanupSocketOnly();

    const urls =
      this.market === 'spot'
        ? buildSpotWsUrls(this.symbolLower, this.interval)
        : buildPerpWsUrls(this.symbolLower, this.interval);
    const url = urls[this.urlIndex % urls.length];

    this.callbacks.onStatusChange(
      this.reconnectAttempt === 0 ? 'connecting' : 'reconnecting',
      this.reconnectAttempt
    );

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        if (this.disposed) {
          ws.close();
          return;
        }
        const wasReconnect = this.hadPreviousConnection && this.reconnectAttempt > 0;
        this.reconnectAttempt = 0;
        this.hadPreviousConnection = true;
        this.lastMessageAt = Date.now();
        this.callbacks.onStatusChange('connected', 0);
        if (wasReconnect) {
          this.callbacks.onReconnectedAfterGap();
        }
      };

      ws.onmessage = (event: MessageEvent<string>) => {
        this.lastMessageAt = Date.now();
        try {
          const parsed = JSON.parse(event.data) as WsCombinedEnvelope;
          if (!parsed || !parsed.data) return;
          const eventType = parsed.data.e;

          if (eventType === 'kline') {
            const kMsg = parsed.data as unknown as WsKlinePayload;
            const k = kMsg.k;
            const bar: KlineBar = {
              openTime: k.t,
              closeTime: k.T,
              open: parseFloat(k.o),
              high: parseFloat(k.h),
              low: parseFloat(k.l),
              close: parseFloat(k.c),
              volume: parseFloat(k.v),
              quoteVolume: parseFloat(k.q),
              trades: k.n,
              takerBuyBaseVolume: parseFloat(k.V),
              takerBuyQuoteVolume: parseFloat(k.Q),
            };
            this.pendingBarByOpenTime.set(bar.openTime, bar);
            if (k.x) {
              this.pendingClosedBars.push(bar);
            }
          } else if (eventType === 'aggTrade') {
            const tMsg = parsed.data as unknown as WsAggTradePayload;
            this.pendingTrades.push({
              id: tMsg.a,
              price: parseFloat(tMsg.p),
              qty: parseFloat(tMsg.q),
              time: tMsg.T,
              isBuyerMaker: tMsg.m,
            });
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onerror = () => {
        // Handled in onclose
      };

      ws.onclose = () => {
        if (this.disposed) return;
        this.urlIndex++;
        this.scheduleReconnect();
      };
    } catch (err) {
      this.urlIndex++;
      this.scheduleReconnect(err instanceof Error ? err.message : undefined);
    }
  }

  private flushBatch(): void {
    if (
      this.pendingBarByOpenTime.size === 0 &&
      this.pendingTrades.length === 0 &&
      this.pendingClosedBars.length === 0
    ) {
      return;
    }

    const barUpdates = Array.from(this.pendingBarByOpenTime.values()).sort(
      (a, b) => a.openTime - b.openTime
    );
    const closedBars = this.pendingClosedBars.slice();
    const trades = this.pendingTrades.slice();

    this.pendingBarByOpenTime.clear();
    this.pendingClosedBars = [];
    this.pendingTrades = [];

    this.callbacks.onBatch({
      barUpdates,
      closedBars,
      trades,
      lastMessageTime: this.lastMessageAt,
    });
  }

  private checkWatchdog(): void {
    if (this.disposed || !this.ws) return;
    if (this.ws.readyState === WebSocket.OPEN && this.lastMessageAt > 0) {
      if (Date.now() - this.lastMessageAt > 30_000) {
        this.urlIndex++;
        this.ws.close();
      }
    }
  }

  private scheduleReconnect(errorMsg?: string): void {
    if (this.disposed) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);

    this.reconnectAttempt++;
    const baseDelay = Math.min(15_000, 800 * Math.pow(1.8, this.reconnectAttempt - 1));
    const jitter = Math.random() * 400;

    this.callbacks.onStatusChange('reconnecting', this.reconnectAttempt, errorMsg);
    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, baseDelay + jitter);
  }

  private cleanupSocketOnly(): void {
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.cleanupSocketOnly();
  }
}

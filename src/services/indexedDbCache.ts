import { intervalToMinutes } from '../core/candleAggregator';
import type {
  AggTrade,
  FetchKlineInterval,
  KlineBar,
  MarketType,
} from '../core/types';

const DB_NAME = 'AuctionLensDB';
const DB_VERSION = 3;

const STORE_KLINE_CHUNKS = 'klineChunks';
const STORE_TRADE_CHUNKS = 'tradeChunks';
const STORE_PREFS = 'preferences';

const TRADE_CHUNK_MS = 10 * 60_000;

interface StoredKlineChunkRecord {
  streamKey: string; // `${market}:${symbol}:${interval}`
  chunkStart: number;
  updatedAt: number;
  bars: KlineBar[];
}

interface StoredTradeChunkRecord {
  streamKey: string; // `${market}:${symbol}`
  chunkStart: number;
  updatedAt: number;
  trades: AggTrade[];
}

function makeKlineStreamKey(
  market: MarketType,
  symbol: string,
  interval: FetchKlineInterval
): string {
  return `${market}:${symbol.toUpperCase()}:${interval}`;
}

function makeTradeStreamKey(market: MarketType, symbol: string): string {
  return `${market}:${symbol.toUpperCase()}`;
}

function getKlineChunkSpanMs(interval: FetchKlineInterval): number {
  // 500 bars per chunk -> only a handful of IndexedDB records even for 1 full year of history
  return 500 * intervalToMinutes(interval) * 60_000;
}

export class AuctionLensCache {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new Error('IndexedDB unavailable in this environment'));
    }

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = () => {
        const db = req.result;
        if (db.objectStoreNames.contains('klines')) {
          db.deleteObjectStore('klines');
        }
        if (!db.objectStoreNames.contains(STORE_KLINE_CHUNKS)) {
          db.createObjectStore(STORE_KLINE_CHUNKS, {
            keyPath: ['streamKey', 'chunkStart'],
          });
        }
        if (!db.objectStoreNames.contains(STORE_TRADE_CHUNKS)) {
          db.createObjectStore(STORE_TRADE_CHUNKS, {
            keyPath: ['streamKey', 'chunkStart'],
          });
        }
        if (!db.objectStoreNames.contains(STORE_PREFS)) {
          db.createObjectStore(STORE_PREFS, { keyPath: 'key' });
        }
      };

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        this.dbPromise = null;
        reject(req.error);
      };
    });

    return this.dbPromise;
  }

  async getKlines(
    market: MarketType,
    startTimeMs: number,
    endTimeMs: number,
    symbol = 'BTCUSDT',
    interval: FetchKlineInterval = '1m'
  ): Promise<KlineBar[]> {
    try {
      const db = await this.openDb();
      const streamKey = makeKlineStreamKey(market, symbol, interval);
      const chunkSpan = getKlineChunkSpanMs(interval);
      const firstChunk = Math.floor(startTimeMs / chunkSpan) * chunkSpan;
      const lastChunk = Math.floor(endTimeMs / chunkSpan) * chunkSpan;

      return await new Promise<KlineBar[]>((resolve, reject) => {
        const tx = db.transaction(STORE_KLINE_CHUNKS, 'readonly');
        const store = tx.objectStore(STORE_KLINE_CHUNKS);
        const range = IDBKeyRange.bound(
          [streamKey, firstChunk],
          [streamKey, lastChunk]
        );
        const req = store.getAll(range);
        req.onsuccess = () => {
          const chunks = (req.result as StoredKlineChunkRecord[]) ?? [];
          chunks.sort((a, b) => a.chunkStart - b.chunkStart);
          const out: KlineBar[] = [];
          for (const ch of chunks) {
            for (const b of ch.bars) {
              if (b.openTime >= startTimeMs && b.openTime <= endTimeMs) {
                out.push(b);
              }
            }
          }
          resolve(out);
        };
        req.onerror = () => reject(req.error);
      });
    } catch {
      return [];
    }
  }

  async putKlines(
    market: MarketType,
    bars: KlineBar[],
    symbol = 'BTCUSDT',
    interval: FetchKlineInterval = '1m'
  ): Promise<void> {
    if (bars.length === 0) return;
    try {
      const db = await this.openDb();
      const streamKey = makeKlineStreamKey(market, symbol, interval);
      const chunkSpan = getKlineChunkSpanMs(interval);
      const grouped = new Map<number, KlineBar[]>();

      for (const bar of bars) {
        const chunkStart = Math.floor(bar.openTime / chunkSpan) * chunkSpan;
        let list = grouped.get(chunkStart);
        if (!list) {
          list = [];
          grouped.set(chunkStart, list);
        }
        list.push(bar);
      }

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_KLINE_CHUNKS, 'readwrite');
        const store = tx.objectStore(STORE_KLINE_CHUNKS);
        const now = Date.now();

        for (const [chunkStart, incoming] of grouped.entries()) {
          const getReq = store.get([streamKey, chunkStart]);
          getReq.onsuccess = () => {
            const existing = getReq.result as StoredKlineChunkRecord | undefined;
            let merged: KlineBar[];
            if (existing && existing.bars.length > 0) {
              const byTime = new Map<number, KlineBar>();
              for (const b of existing.bars) byTime.set(b.openTime, b);
              for (const b of incoming) byTime.set(b.openTime, b);
              merged = Array.from(byTime.values()).sort(
                (a, b) => a.openTime - b.openTime
              );
            } else {
              merged = incoming.slice().sort((a, b) => a.openTime - b.openTime);
            }
            const rec: StoredKlineChunkRecord = {
              streamKey,
              chunkStart,
              updatedAt: now,
              bars: merged,
            };
            store.put(rec);
          };
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Non-fatal cache write failure
    }
  }

  async getTrades(
    market: MarketType,
    startTimeMs: number,
    endTimeMs: number,
    symbol = 'BTCUSDT'
  ): Promise<AggTrade[]> {
    try {
      const db = await this.openDb();
      const streamKey = makeTradeStreamKey(market, symbol);
      const firstChunk = Math.floor(startTimeMs / TRADE_CHUNK_MS) * TRADE_CHUNK_MS;
      const lastChunk = Math.floor(endTimeMs / TRADE_CHUNK_MS) * TRADE_CHUNK_MS;

      return await new Promise<AggTrade[]>((resolve, reject) => {
        const tx = db.transaction(STORE_TRADE_CHUNKS, 'readonly');
        const store = tx.objectStore(STORE_TRADE_CHUNKS);
        const range = IDBKeyRange.bound(
          [streamKey, firstChunk],
          [streamKey, lastChunk]
        );
        const req = store.getAll(range);
        req.onsuccess = () => {
          const chunks = (req.result as StoredTradeChunkRecord[]) ?? [];
          chunks.sort((a, b) => a.chunkStart - b.chunkStart);
          const all: AggTrade[] = [];
          for (const ch of chunks) {
            for (const tr of ch.trades) {
              if (tr.time >= startTimeMs && tr.time <= endTimeMs) {
                all.push(tr);
              }
            }
          }
          resolve(all);
        };
        req.onerror = () => reject(req.error);
      });
    } catch {
      return [];
    }
  }

  async putTrades(
    market: MarketType,
    trades: AggTrade[],
    symbol = 'BTCUSDT'
  ): Promise<void> {
    if (trades.length === 0) return;
    try {
      const db = await this.openDb();
      const streamKey = makeTradeStreamKey(market, symbol);
      const grouped = new Map<number, AggTrade[]>();
      for (const tr of trades) {
        const chunkStart = Math.floor(tr.time / TRADE_CHUNK_MS) * TRADE_CHUNK_MS;
        let arr = grouped.get(chunkStart);
        if (!arr) {
          arr = [];
          grouped.set(chunkStart, arr);
        }
        arr.push(tr);
      }

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_TRADE_CHUNKS, 'readwrite');
        const store = tx.objectStore(STORE_TRADE_CHUNKS);
        const now = Date.now();

        for (const [chunkStart, incoming] of grouped.entries()) {
          const getReq = store.get([streamKey, chunkStart]);
          getReq.onsuccess = () => {
            const existing = getReq.result as StoredTradeChunkRecord | undefined;
            let merged: AggTrade[];
            if (existing && existing.trades.length > 0) {
              const seen = new Map<number, AggTrade>();
              for (const t of existing.trades) seen.set(t.id, t);
              for (const t of incoming) seen.set(t.id, t);
              merged = Array.from(seen.values()).sort(
                (a, b) => a.time - b.time || a.id - b.id
              );
            } else {
              merged = incoming.slice().sort((a, b) => a.time - b.time || a.id - b.id);
            }
            const rec: StoredTradeChunkRecord = {
              streamKey,
              chunkStart,
              updatedAt: now,
              trades: merged,
            };
            store.put(rec);
          };
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Non-fatal cache write failure
    }
  }

  async getPreference<T>(key: string): Promise<T | null> {
    try {
      const db = await this.openDb();
      return await new Promise<T | null>((resolve) => {
        const tx = db.transaction(STORE_PREFS, 'readonly');
        const req = tx.objectStore(STORE_PREFS).get(key);
        req.onsuccess = () => resolve(req.result ? (req.result.value as T) : null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  async setPreference<T>(key: string, value: T): Promise<void> {
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_PREFS, 'readwrite');
        tx.objectStore(STORE_PREFS).put({ key, value });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // Ignore
    }
  }

  async clearMarketCache(): Promise<void> {
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(
          [STORE_KLINE_CHUNKS, STORE_TRADE_CHUNKS],
          'readwrite'
        );
        tx.objectStore(STORE_KLINE_CHUNKS).clear();
        tx.objectStore(STORE_TRADE_CHUNKS).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // Ignore
    }
  }
}

export const marketCache = new AuctionLensCache();

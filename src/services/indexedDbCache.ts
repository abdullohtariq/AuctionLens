import type { AggTrade, KlineBar, MarketType } from '../core/types';

const DB_NAME = 'AuctionLensDB';
const DB_VERSION = 2;

const STORE_KLINES = 'klines';
const STORE_TRADE_CHUNKS = 'tradeChunks';
const STORE_PREFS = 'preferences';

const TRADE_CHUNK_MS = 10 * 60_000;

interface StoredKlineRecord {
  streamKey: string; // `${market}:${symbol}`
  openTime: number;
  bar: KlineBar;
}

interface StoredTradeChunkRecord {
  streamKey: string; // `${market}:${symbol}`
  chunkStart: number;
  updatedAt: number;
  trades: AggTrade[];
}

function makeStreamKey(market: MarketType, symbol: string): string {
  return `${market}:${symbol.toUpperCase()}`;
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
        // Recreate klines & tradeChunks stores on v2 upgrade to partition cleanly by market:symbol
        if (db.objectStoreNames.contains(STORE_KLINES)) {
          db.deleteObjectStore(STORE_KLINES);
        }
        db.createObjectStore(STORE_KLINES, { keyPath: ['streamKey', 'openTime'] });

        if (db.objectStoreNames.contains(STORE_TRADE_CHUNKS)) {
          db.deleteObjectStore(STORE_TRADE_CHUNKS);
        }
        db.createObjectStore(STORE_TRADE_CHUNKS, {
          keyPath: ['streamKey', 'chunkStart'],
        });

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
    symbol = 'BTCUSDT'
  ): Promise<KlineBar[]> {
    try {
      const db = await this.openDb();
      const streamKey = makeStreamKey(market, symbol);
      return await new Promise<KlineBar[]>((resolve, reject) => {
        const tx = db.transaction(STORE_KLINES, 'readonly');
        const store = tx.objectStore(STORE_KLINES);
        const range = IDBKeyRange.bound(
          [streamKey, startTimeMs],
          [streamKey, endTimeMs]
        );
        const req = store.getAll(range);
        req.onsuccess = () => {
          const rows = (req.result as StoredKlineRecord[]) ?? [];
          rows.sort((a, b) => a.openTime - b.openTime);
          resolve(rows.map((r) => r.bar));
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
    symbol = 'BTCUSDT'
  ): Promise<void> {
    if (bars.length === 0) return;
    try {
      const db = await this.openDb();
      const streamKey = makeStreamKey(market, symbol);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_KLINES, 'readwrite');
        const store = tx.objectStore(STORE_KLINES);
        for (const bar of bars) {
          const rec: StoredKlineRecord = {
            streamKey,
            openTime: bar.openTime,
            bar,
          };
          store.put(rec);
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
      const streamKey = makeStreamKey(market, symbol);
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
      const streamKey = makeStreamKey(market, symbol);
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
        const tx = db.transaction([STORE_KLINES, STORE_TRADE_CHUNKS], 'readwrite');
        tx.objectStore(STORE_KLINES).clear();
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

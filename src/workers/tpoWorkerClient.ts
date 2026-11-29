import { computeTpoProfiles } from '../core/tpoEngine';
import type {
  AggTrade,
  KlineBar,
  ProfileOperation,
  SessionConfig,
  TpoProfile,
} from '../core/types';
import type { WorkerInboundMessage, WorkerOutboundMessage } from './tpoWorker';

export interface TpoComputeResult {
  profiles: TpoProfile[];
  computeTimeMs: number;
  activeBarCount: number;
  activeTradeCount: number;
}

export class TpoWorkerClient {
  private worker: Worker | null = null;
  private nextRequestId = 1;
  private onResultCallback: ((res: TpoComputeResult) => void) | null = null;

  // Fallback state if Web Worker is unavailable (e.g. test environments)
  private fallbackBars: KlineBar[] = [];
  private fallbackTrades: AggTrade[] = [];
  private fallbackConfig: SessionConfig | null = null;
  private fallbackOps: ProfileOperation[] = [];
  private fallbackCutoff: number | null = null;

  constructor(onResult: (res: TpoComputeResult) => void) {
    this.onResultCallback = onResult;
    if (typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(new URL('./tpoWorker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker.onmessage = (e: MessageEvent<WorkerOutboundMessage>) => {
          if (e.data.type === 'PROFILES_COMPUTED' && this.onResultCallback) {
            this.onResultCallback({
              profiles: e.data.profiles,
              computeTimeMs: e.data.computeTimeMs,
              activeBarCount: e.data.activeBarCount,
              activeTradeCount: e.data.activeTradeCount,
            });
          }
        };
      } catch {
        this.worker = null;
      }
    }
  }

  setDataset(params: {
    bars: KlineBar[];
    trades: AggTrade[];
    config: SessionConfig;
    operations: ProfileOperation[];
    replayCutoffMs: number | null;
  }): void {
    const requestId = this.nextRequestId++;
    if (this.worker) {
      const msg: WorkerInboundMessage = {
        type: 'SET_DATASET',
        requestId,
        ...params,
      };
      this.worker.postMessage(msg);
      return;
    }

    this.fallbackBars = params.bars.slice();
    this.fallbackTrades = params.trades.slice();
    this.fallbackConfig = params.config;
    this.fallbackOps = params.operations;
    this.fallbackCutoff = params.replayCutoffMs;
    this.runFallback();
  }

  appendLive(params: {
    barUpdates: KlineBar[];
    newTrades: AggTrade[];
    referenceNowMs: number;
  }): void {
    const requestId = this.nextRequestId++;
    if (this.worker) {
      const msg: WorkerInboundMessage = {
        type: 'APPEND_LIVE',
        requestId,
        ...params,
      };
      this.worker.postMessage(msg);
      return;
    }

    for (const upd of params.barUpdates) {
      const n = this.fallbackBars.length;
      if (n > 0 && this.fallbackBars[n - 1].openTime === upd.openTime) {
        this.fallbackBars[n - 1] = upd;
      } else {
        this.fallbackBars.push(upd);
      }
    }
    this.fallbackTrades.push(...params.newTrades);
    this.runFallback(params.referenceNowMs);
  }

  updateParams(params: {
    config: SessionConfig;
    operations: ProfileOperation[];
    replayCutoffMs: number | null;
  }): void {
    const requestId = this.nextRequestId++;
    if (this.worker) {
      const msg: WorkerInboundMessage = {
        type: 'UPDATE_PARAMS',
        requestId,
        ...params,
      };
      this.worker.postMessage(msg);
      return;
    }

    this.fallbackConfig = params.config;
    this.fallbackOps = params.operations;
    this.fallbackCutoff = params.replayCutoffMs;
    this.runFallback();
  }

  private runFallback(referenceNowMs?: number): void {
    if (!this.fallbackConfig || !this.onResultCallback) return;
    const t0 = performance.now();
    const bars =
      this.fallbackCutoff !== null
        ? this.fallbackBars.filter((b) => b.openTime <= this.fallbackCutoff!)
        : this.fallbackBars;
    const trades =
      this.fallbackCutoff !== null
        ? this.fallbackTrades.filter((t) => t.time <= this.fallbackCutoff! + 59_999)
        : this.fallbackTrades;
    const profiles = computeTpoProfiles({
      bars,
      trades,
      config: this.fallbackConfig,
      operations: this.fallbackOps,
      referenceNowMs: this.fallbackCutoff ?? referenceNowMs ?? Date.now(),
    });
    this.onResultCallback({
      profiles,
      computeTimeMs: Math.round((performance.now() - t0) * 100) / 100,
      activeBarCount: bars.length,
      activeTradeCount: trades.length,
    });
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.onResultCallback = null;
  }
}

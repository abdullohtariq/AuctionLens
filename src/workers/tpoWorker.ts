import { computeTpoProfiles } from '../core/tpoEngine';
import type {
  AggTrade,
  KlineBar,
  ProfileOperation,
  SessionConfig,
  TpoProfile,
} from '../core/types';

export type WorkerInboundMessage =
  | {
      type: 'SET_DATASET';
      requestId: number;
      bars: KlineBar[];
      trades: AggTrade[];
      config: SessionConfig;
      operations: ProfileOperation[];
      replayCutoffMs: number | null;
    }
  | {
      type: 'APPEND_LIVE';
      requestId: number;
      barUpdates: KlineBar[];
      newTrades: AggTrade[];
      referenceNowMs: number;
    }
  | {
      type: 'UPDATE_PARAMS';
      requestId: number;
      config: SessionConfig;
      operations: ProfileOperation[];
      replayCutoffMs: number | null;
    };

export interface WorkerOutboundMessage {
  type: 'PROFILES_COMPUTED';
  requestId: number;
  profiles: TpoProfile[];
  computeTimeMs: number;
  activeBarCount: number;
  activeTradeCount: number;
}

let stateBars: KlineBar[] = [];
let stateTrades: AggTrade[] = [];
let stateConfig: SessionConfig = {
  mode: 'daily',
  openHourUTC: 0,
  openMinuteUTC: 0,
  customDurationMinutes: 480,
  bracketMinutes: 30,
  ibBrackets: 2,
  valueAreaPct: 70,
  tickSize: 50,
};
let stateOperations: ProfileOperation[] = [];
let stateReplayCutoffMs: number | null = null;

function upperBoundBars(bars: KlineBar[], cutoffMs: number): KlineBar[] {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (bars[mid].openTime <= cutoffMs) lo = mid + 1;
    else hi = mid;
  }
  return bars.slice(0, lo);
}

function upperBoundTrades(trades: AggTrade[], maxTimestampMs: number): AggTrade[] {
  let lo = 0;
  let hi = trades.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (trades[mid].time <= maxTimestampMs) lo = mid + 1;
    else hi = mid;
  }
  return trades.slice(0, lo);
}

function runComputation(requestId: number, referenceNowMs?: number): void {
  const t0 = performance.now();

  const activeBars =
    stateReplayCutoffMs !== null
      ? upperBoundBars(stateBars, stateReplayCutoffMs)
      : stateBars;

  const tradeCutoffEnd =
    stateReplayCutoffMs !== null
      ? activeBars.length > 0
        ? activeBars[activeBars.length - 1].closeTime
        : stateReplayCutoffMs + 59_999
      : null;

  const activeTrades =
    tradeCutoffEnd !== null
      ? upperBoundTrades(stateTrades, tradeCutoffEnd)
      : stateTrades;

  const effectiveNow =
    stateReplayCutoffMs !== null
      ? stateReplayCutoffMs
      : (referenceNowMs ?? Date.now());

  const profiles = computeTpoProfiles({
    bars: activeBars,
    trades: activeTrades,
    config: stateConfig,
    operations: stateOperations,
    referenceNowMs: effectiveNow,
  });

  const computeTimeMs = Math.round((performance.now() - t0) * 100) / 100;

  const response: WorkerOutboundMessage = {
    type: 'PROFILES_COMPUTED',
    requestId,
    profiles,
    computeTimeMs,
    activeBarCount: activeBars.length,
    activeTradeCount: activeTrades.length,
  };

  self.postMessage(response);
}

self.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;

  switch (msg.type) {
    case 'SET_DATASET': {
      stateBars = msg.bars;
      stateTrades = msg.trades;
      stateConfig = msg.config;
      stateOperations = msg.operations;
      stateReplayCutoffMs = msg.replayCutoffMs;
      runComputation(msg.requestId);
      break;
    }

    case 'APPEND_LIVE': {
      if (msg.barUpdates.length > 0) {
        for (const upd of msg.barUpdates) {
          const n = stateBars.length;
          if (n > 0 && stateBars[n - 1].openTime === upd.openTime) {
            stateBars[n - 1] = upd;
          } else if (n === 0 || upd.openTime > stateBars[n - 1].openTime) {
            stateBars.push(upd);
          } else {
            const idx = stateBars.findIndex((b) => b.openTime === upd.openTime);
            if (idx >= 0) stateBars[idx] = upd;
          }
        }
      }

      if (msg.newTrades.length > 0) {
        for (const tr of msg.newTrades) {
          const n = stateTrades.length;
          if (n === 0 || tr.time >= stateTrades[n - 1].time) {
            if (n === 0 || stateTrades[n - 1].id !== tr.id) {
              stateTrades.push(tr);
            }
          }
        }
        // Keep memory bounded if session runs continuously for days (> 750k raw trades)
        if (stateTrades.length > 750_000) {
          stateTrades = stateTrades.slice(stateTrades.length - 600_000);
        }
      }

      runComputation(msg.requestId, msg.referenceNowMs);
      break;
    }

    case 'UPDATE_PARAMS': {
      stateConfig = msg.config;
      stateOperations = msg.operations;
      stateReplayCutoffMs = msg.replayCutoffMs;
      runComputation(msg.requestId);
      break;
    }
  }
};

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReplayBar } from './components/ReplayBar';
import { SessionStatsPanel } from './components/SessionStatsPanel';
import { SettingsDialog } from './components/SettingsDialog';
import { TopToolbar } from './components/TopToolbar';
import { InteractionTool, TpoCanvasChart } from './components/TpoCanvasChart';
import { DEFAULT_DISPLAY_SETTINGS, THEME_PRESETS } from './core/themes';
import type {
  AggTrade,
  CandleInterval,
  ChartDisplaySettings,
  ChartThemeColors,
  ChartViewMode,
  FeedConnectionState,
  KlineBar,
  MarketType,
  ProfileOperation,
  SessionConfig,
  TpoProfile,
} from './core/types';
import {
  backfillHistoricalAggTrades,
  binanceRateLimiter,
  loadHistoricalKlines,
} from './services/binanceRest';
import { BinanceLiveSocket } from './services/binanceSocket';
import { marketCache } from './services/indexedDbCache';
import { TpoWorkerClient } from './workers/tpoWorkerClient';

const MS_PER_DAY = 86_400_000;

const DEFAULT_SESSION_CONFIG: SessionConfig = {
  mode: 'daily',
  openHourUTC: 0,
  openMinuteUTC: 0,
  customDurationMinutes: 480,
  bracketMinutes: 30,
  ibBrackets: 2,
  valueAreaPct: 70,
  tickSize: 50,
};

export const App: React.FC = () => {
  const [market, setMarket] = useState<MarketType>('spot');
  const [viewMode, setViewMode] = useState<ChartViewMode>('tpo');
  const [candleInterval, setCandleInterval] = useState<CandleInterval>('15m');
  const [sessionConfig, setSessionConfig] = useState<SessionConfig>(
    DEFAULT_SESSION_CONFIG
  );
  const [display, setDisplay] = useState<ChartDisplaySettings>(
    DEFAULT_DISPLAY_SETTINGS
  );
  const [colors, setColors] = useState<ChartThemeColors>(
    THEME_PRESETS[0].colors
  );

  const [historyDays, setHistoryDays] = useState<number>(5);
  const [bars1m, setBars1m] = useState<KlineBar[]>([]);
  const [profiles, setProfiles] = useState<TpoProfile[]>([]);
  const [operations, setOperations] = useState<ProfileOperation[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<InteractionTool>('cursor');
  const [showRightPanel, setShowRightPanel] = useState<boolean>(true);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [resetViewSignal, setResetViewSignal] = useState<number>(0);
  const [statusAnnouncement, setStatusAnnouncement] = useState<string>('');

  // Replay State
  const [replayActive, setReplayActive] = useState<boolean>(false);
  const [replayPlaying, setReplayPlaying] = useState<boolean>(false);
  const [replayCutoffMs, setReplayCutoffMs] = useState<number | null>(null);
  const [replaySpeed, setReplaySpeed] = useState<number>(15);

  // Diagnostics & Connection State
  const [workerStats, setWorkerStats] = useState({
    computeTimeMs: 0,
    activeBarCount: 0,
    activeTradeCount: 0,
  });
  const [connection, setConnection] = useState<FeedConnectionState>({
    status: 'connecting',
    market: 'spot',
    reconnectAttempt: 0,
    lastMessageTime: null,
    rateLimitWeightUsed: 0,
    historicalLoading: true,
    tradeBackfillProgress: 0,
    missingGapsRepaired: 0,
    errorMessage: null,
  });

  // Mutable refs for latest stream & worker state
  const workerClientRef = useRef<TpoWorkerClient | null>(null);
  const barsRef = useRef<KlineBar[]>([]);
  const tradesRef = useRef<AggTrade[]>([]);
  const configRef = useRef<SessionConfig>(sessionConfig);
  const opsRef = useRef<ProfileOperation[]>(operations);
  const cutoffRef = useRef<number | null>(replayCutoffMs);
  const prefsHydratedRef = useRef(false);

  configRef.current = sessionConfig;
  opsRef.current = operations;
  cutoffRef.current = replayCutoffMs;

  // Hydrate persisted user settings from IndexedDB on startup
  useEffect(() => {
    let active = true;
    (async () => {
      const [savedConfig, savedDisplay, savedColors, savedMarket, savedView] =
        await Promise.all([
          marketCache.getPreference<SessionConfig>('sessionConfig'),
          marketCache.getPreference<ChartDisplaySettings>('display'),
          marketCache.getPreference<ChartThemeColors>('colors'),
          marketCache.getPreference<MarketType>('market'),
          marketCache.getPreference<ChartViewMode>('viewMode'),
        ]);
      if (!active) return;
      if (savedConfig) setSessionConfig({ ...DEFAULT_SESSION_CONFIG, ...savedConfig });
      if (savedDisplay) setDisplay({ ...DEFAULT_DISPLAY_SETTINGS, ...savedDisplay });
      if (savedColors) setColors({ ...THEME_PRESETS[0].colors, ...savedColors });
      if (savedMarket === 'spot' || savedMarket === 'perp') setMarket(savedMarket);
      if (savedView === 'tpo' || savedView === 'combined' || savedView === 'candles') {
        setViewMode(savedView);
      }
      prefsHydratedRef.current = true;
    })();
    return () => {
      active = false;
    };
  }, []);

  // Persist user preferences when modified
  useEffect(() => {
    if (!prefsHydratedRef.current) return;
    void marketCache.setPreference('sessionConfig', sessionConfig);
  }, [sessionConfig]);

  useEffect(() => {
    if (!prefsHydratedRef.current) return;
    void marketCache.setPreference('display', display);
  }, [display]);

  useEffect(() => {
    if (!prefsHydratedRef.current) return;
    void marketCache.setPreference('colors', colors);
  }, [colors]);

  useEffect(() => {
    if (!prefsHydratedRef.current) return;
    void marketCache.setPreference('market', market);
  }, [market]);

  useEffect(() => {
    if (!prefsHydratedRef.current) return;
    void marketCache.setPreference('viewMode', viewMode);
  }, [viewMode]);

  // Instantiate dedicated TPO Web Worker client
  useEffect(() => {
    const client = new TpoWorkerClient((res) => {
      setProfiles(res.profiles);
      setWorkerStats({
        computeTimeMs: res.computeTimeMs,
        activeBarCount: res.activeBarCount,
        activeTradeCount: res.activeTradeCount,
      });
    });
    workerClientRef.current = client;
    return () => {
      client.dispose();
      workerClientRef.current = null;
    };
  }, []);

  // Recompute profiles inside Web Worker whenever parameters, split/merge ops, or replay cutoff change
  useEffect(() => {
    workerClientRef.current?.updateParams({
      config: sessionConfig,
      operations,
      replayCutoffMs: replayActive ? replayCutoffMs : null,
    });
  }, [sessionConfig, operations, replayActive, replayCutoffMs]);

  // Load Historical Data (Klines + Trade Volume Backfill) & Connect Live WebSocket Feed
  useEffect(() => {
    const abortCtrl = new AbortController();
    let liveTradePersistBuffer: AggTrade[] = [];

    barsRef.current = [];
    tradesRef.current = [];
    setBars1m([]);
    setOperations([]);
    setSelectedProfileId(null);

    setConnection((prev) => ({
      ...prev,
      market,
      status: 'connecting',
      historicalLoading: true,
      tradeBackfillProgress: 0,
      errorMessage: null,
    }));

    const endMs = Date.now();
    const startMs = endMs - historyDays * MS_PER_DAY;

    const pushFullDatasetToWorker = () => {
      workerClientRef.current?.setDataset({
        bars: barsRef.current,
        trades: tradesRef.current,
        config: configRef.current,
        operations: opsRef.current,
        replayCutoffMs: cutoffRef.current,
      });
    };

    // 1. Paginate & repair historical 1m Klines + backfill real AggTrades
    (async () => {
      try {
        const { bars, gapsRepaired } = await loadHistoricalKlines({
          market,
          startTimeMs: startMs,
          endTimeMs: Date.now(),
          signal: abortCtrl.signal,
          onProgress: (partialBars, gaps) => {
            if (abortCtrl.signal.aborted) return;
            barsRef.current = partialBars;
            setBars1m(partialBars);
            setConnection((prev) => ({
              ...prev,
              missingGapsRepaired: gaps,
              rateLimitWeightUsed: binanceRateLimiter.currentWeight,
            }));
            pushFullDatasetToWorker();
          },
          onWeightUpdate: (weight) => {
            setConnection((prev) => ({ ...prev, rateLimitWeightUsed: weight }));
          },
        });

        if (abortCtrl.signal.aborted) return;
        barsRef.current = bars;
        setBars1m(bars);
        setConnection((prev) => ({
          ...prev,
          historicalLoading: false,
          missingGapsRepaired: gapsRepaired,
        }));
        pushFullDatasetToWorker();

        // 2. Backfill real trade-by-trade aggTrades for exact Volume Profile
        await backfillHistoricalAggTrades({
          market,
          startTimeMs: startMs,
          endTimeMs: Date.now(),
          maxPages: market === 'spot' ? 40 : 18,
          signal: abortCtrl.signal,
          onChunk: (trades, pct) => {
            if (abortCtrl.signal.aborted) return;
            tradesRef.current = trades;
            setConnection((prev) => ({
              ...prev,
              tradeBackfillProgress: pct,
              rateLimitWeightUsed: binanceRateLimiter.currentWeight,
            }));
            pushFullDatasetToWorker();
          },
          onWeightUpdate: (weight) => {
            setConnection((prev) => ({ ...prev, rateLimitWeightUsed: weight }));
          },
        });
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setConnection((prev) => ({
          ...prev,
          historicalLoading: false,
          status: 'error',
          errorMessage: err instanceof Error ? err.message : String(err),
        }));
      }
    })();

    // 3. Connect Live Binance WebSocket stream (@kline_1m + @aggTrade)
    const socket = new BinanceLiveSocket(market, {
      onStatusChange: (status, attempt, errorMsg) => {
        if (abortCtrl.signal.aborted) return;
        setConnection((prev) => ({
          ...prev,
          status,
          reconnectAttempt: attempt,
          errorMessage: errorMsg ?? prev.errorMessage,
        }));
      },
      onBatch: ({ barUpdates, closedBars, trades, lastMessageTime }) => {
        if (abortCtrl.signal.aborted) return;

        // Merge bar updates into main-thread candle list
        if (barUpdates.length > 0) {
          const nextBars = barsRef.current.slice();
          for (const upd of barUpdates) {
            const n = nextBars.length;
            if (n > 0 && nextBars[n - 1].openTime === upd.openTime) {
              nextBars[n - 1] = upd;
            } else if (n === 0 || upd.openTime > nextBars[n - 1].openTime) {
              nextBars.push(upd);
            } else {
              const idx = nextBars.findIndex((b) => b.openTime === upd.openTime);
              if (idx >= 0) nextBars[idx] = upd;
            }
          }
          barsRef.current = nextBars;
          setBars1m(nextBars);
        }

        if (closedBars.length > 0) {
          void marketCache.putKlines(market, closedBars);
        }

        if (trades.length > 0) {
          tradesRef.current.push(...trades);
          if (tradesRef.current.length > 750_000) {
            tradesRef.current = tradesRef.current.slice(
              tradesRef.current.length - 600_000
            );
          }
          liveTradePersistBuffer.push(...trades);
          if (liveTradePersistBuffer.length >= 250) {
            const toSave = liveTradePersistBuffer;
            liveTradePersistBuffer = [];
            void marketCache.putTrades(market, toSave);
          }
        }

        setConnection((prev) => ({
          ...prev,
          lastMessageTime,
        }));

        // Only stream live deltas into active chart when not paused in historical replay
        if (cutoffRef.current === null) {
          workerClientRef.current?.appendLive({
            barUpdates,
            newTrades: trades,
            referenceNowMs: Date.now(),
          });
        }
      },
      onReconnectedAfterGap: () => {
        // Automatically repair any missed minutes while WebSocket was disconnected
        const lastKnownOpen =
          barsRef.current.length > 0
            ? barsRef.current[barsRef.current.length - 1].openTime - 60_000
            : Date.now() - 15 * 60_000;
        void loadHistoricalKlines({
          market,
          startTimeMs: lastKnownOpen,
          endTimeMs: Date.now(),
          signal: abortCtrl.signal,
          onProgress: (repairedBars, gaps) => {
            if (abortCtrl.signal.aborted || repairedBars.length === 0) return;
            const mergedMap = new Map<number, KlineBar>();
            for (const b of barsRef.current) mergedMap.set(b.openTime, b);
            for (const b of repairedBars) mergedMap.set(b.openTime, b);
            const sorted = Array.from(mergedMap.values()).sort(
              (a, b) => a.openTime - b.openTime
            );
            barsRef.current = sorted;
            setBars1m(sorted);
            if (gaps > 0) {
              setConnection((prev) => ({
                ...prev,
                missingGapsRepaired: prev.missingGapsRepaired + gaps,
              }));
            }
            pushFullDatasetToWorker();
          },
        });
      },
    });

    socket.start();

    return () => {
      abortCtrl.abort();
      if (liveTradePersistBuffer.length > 0) {
        void marketCache.putTrades(market, liveTradePersistBuffer);
      }
      socket.dispose();
    };
  }, [market, historyDays]);

  // Market Replay Playback Timer
  useEffect(() => {
    if (!replayActive || !replayPlaying) return;
    const timer = setInterval(() => {
      setReplayCutoffMs((prev) => {
        const maxTime =
          barsRef.current.length > 0
            ? barsRef.current[barsRef.current.length - 1].openTime
            : Date.now();
        if (prev === null) return maxTime;
        const next = prev + replaySpeed * 60_000;
        if (next >= maxTime) {
          setReplayPlaying(false);
          return maxTime;
        }
        return next;
      });
    }, 220);
    return () => clearInterval(timer);
  }, [replayActive, replayPlaying, replaySpeed]);

  // Visible 1m bars respecting Replay cutoff
  const visibleBars1m = useMemo(() => {
    if (!replayActive || replayCutoffMs === null) return bars1m;
    let lo = 0;
    let hi = bars1m.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (bars1m[mid].openTime <= replayCutoffMs) lo = mid + 1;
      else hi = mid;
    }
    return bars1m.slice(0, lo);
  }, [bars1m, replayActive, replayCutoffMs]);

  const lastPrice =
    visibleBars1m.length > 0
      ? visibleBars1m[visibleBars1m.length - 1].close
      : null;

  const latestSessionOpenPrice =
    profiles.length > 0 ? profiles[profiles.length - 1].openPrice : null;

  const priceChangePct =
    lastPrice !== null && latestSessionOpenPrice && latestSessionOpenPrice > 0
      ? ((lastPrice - latestSessionOpenPrice) / latestSessionOpenPrice) * 100
      : null;

  const handleToggleReplay = useCallback(() => {
    setReplayActive((prev) => {
      if (!prev) {
        // Start replay 24h prior to latest bar (or midpoint of loaded bars)
        const n = barsRef.current.length;
        if (n > 20) {
          const defaultStartIdx = Math.max(10, n - Math.min(1440, Math.floor(n * 0.4)));
          setReplayCutoffMs(barsRef.current[defaultStartIdx].openTime);
        } else {
          setReplayCutoffMs(Date.now() - 3600_000);
        }
        setReplayPlaying(false);
        setStatusAnnouncement('Entered historical market replay mode');
        return true;
      } else {
        setReplayPlaying(false);
        setReplayCutoffMs(null);
        setStatusAnnouncement('Returned to live market stream');
        return false;
      }
    });
  }, []);

  const handleSplitProfile = useCallback(
    (profileId: string, splitBracketIndex: number) => {
      setOperations((prev) => [
        ...prev,
        {
          id: `split-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: 'split',
          targetProfileId: profileId,
          splitBracketIndex,
        },
      ]);
      setActiveTool('cursor');
      setStatusAnnouncement('Profile split applied');
    },
    []
  );

  const handleMergeProfiles = useCallback(
    (firstId: string, secondId: string) => {
      setOperations((prev) => [
        ...prev,
        {
          id: `merge-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: 'merge',
          firstProfileId: firstId,
          secondProfileId: secondId,
        },
      ]);
      setActiveTool('cursor');
      setStatusAnnouncement('Adjacent profiles merged');
    },
    []
  );

  const minTimelineMs =
    bars1m.length > 0 ? bars1m[0].openTime : Date.now() - 5 * MS_PER_DAY;
  const maxTimelineMs =
    bars1m.length > 0 ? bars1m[bars1m.length - 1].openTime : Date.now();

  return (
    <div className="h-screen w-screen flex flex-col bg-[#090c10] text-slate-100 overflow-hidden">
      {/* Screen-reader live status region outside toolbar */}
      <p role="status" className="sr-only">
        {statusAnnouncement}
      </p>

      <TopToolbar
        market={market}
        onMarketChange={(m) => {
          setMarket(m);
          setReplayActive(false);
          setReplayCutoffMs(null);
          setResetViewSignal((s) => s + 1);
          setStatusAnnouncement(
            `Switched to Binance BTC/USDT ${m === 'spot' ? 'Spot' : 'Perpetual Futures'}`
          );
        }}
        lastPrice={lastPrice}
        priceChangePct={priceChangePct}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        candleInterval={candleInterval}
        onCandleIntervalChange={setCandleInterval}
        sessionConfig={sessionConfig}
        onSessionConfigChange={(patch) =>
          setSessionConfig((prev) => ({ ...prev, ...patch }))
        }
        unfoldLetters={display.unfoldLetters}
        onToggleUnfold={() =>
          setDisplay((prev) => ({ ...prev, unfoldLetters: !prev.unfoldLetters }))
        }
        activeTool={activeTool}
        onToolChange={setActiveTool}
        operationCount={operations.length}
        onUndoOperation={() => {
          setOperations((prev) => prev.slice(0, -1));
          setStatusAnnouncement('Undid last profile split or merge');
        }}
        onClearOperations={() => {
          setOperations([]);
          setStatusAnnouncement('Reset all profile splits and merges');
        }}
        replayActive={replayActive}
        onToggleReplay={handleToggleReplay}
        onLoadMoreHistory={() => {
          setHistoryDays((d) => Math.min(30, d + 3));
          setStatusAnnouncement('Loading 3 additional historical days');
        }}
        historyDaysLoaded={historyDays}
        onResetView={() => {
          setResetViewSignal((s) => s + 1);
          setStatusAnnouncement('Chart view reset');
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        showRightPanel={showRightPanel}
        onToggleRightPanel={() => setShowRightPanel((v) => !v)}
        connection={connection}
      />

      {/* Error / Regional Feed Notice Banner if Applicable */}
      {connection.errorMessage && connection.status === 'error' && (
        <div className="px-3 py-1.5 bg-rose-950/80 border-b border-rose-500/40 text-rose-200 text-xs flex items-center justify-between">
          <span>{connection.errorMessage}</span>
          {market === 'perp' && (
            <button
              type="button"
              onClick={() => setMarket('spot')}
              className="px-2 py-0.5 rounded bg-rose-500/25 hover:bg-rose-500/40 text-rose-100 font-medium"
            >
              Switch to Global Spot Feed
            </button>
          )}
        </div>
      )}

      {/* Historical Market Replay Transport Bar */}
      {replayActive && replayCutoffMs !== null && (
        <ReplayBar
          minTimeMs={minTimelineMs}
          maxTimeMs={maxTimelineMs}
          currentCutoffMs={replayCutoffMs}
          playing={replayPlaying}
          speedMultiplier={replaySpeed}
          bracketMinutes={sessionConfig.bracketMinutes}
          onTogglePlay={() => setReplayPlaying((p) => !p)}
          onSeek={(ts) => {
            setReplayPlaying(false);
            setReplayCutoffMs(ts);
          }}
          onStepMinutes={(deltaMin) => {
            setReplayPlaying(false);
            setReplayCutoffMs((prev) =>
              Math.max(
                minTimelineMs,
                Math.min(maxTimelineMs, (prev ?? maxTimelineMs) + deltaMin * 60_000)
              )
            );
          }}
          onSpeedChange={setReplaySpeed}
          onExitReplay={() => {
            setReplayPlaying(false);
            setReplayActive(false);
            setReplayCutoffMs(null);
          }}
        />
      )}

      {/* Main Workspace: Interactive Canvas + Optional Session Stats Inspector */}
      <main className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 min-w-0 h-full relative">
          <TpoCanvasChart
            profiles={profiles}
            bars1m={visibleBars1m}
            viewMode={viewMode}
            candleInterval={candleInterval}
            tickSize={sessionConfig.tickSize}
            colors={colors}
            display={display}
            activeTool={activeTool}
            selectedProfileId={selectedProfileId}
            lastPrice={lastPrice}
            onSelectProfile={setSelectedProfileId}
            onSplitProfile={handleSplitProfile}
            onMergeProfiles={handleMergeProfiles}
            resetViewSignal={resetViewSignal}
          />
        </div>

        {showRightPanel && (
          <SessionStatsPanel
            profiles={profiles}
            selectedProfileId={selectedProfileId}
            tickSize={sessionConfig.tickSize}
            valueAreaPct={sessionConfig.valueAreaPct}
            lastPrice={lastPrice}
            onSelectProfile={setSelectedProfileId}
            onSplitProfile={handleSplitProfile}
            onMergeProfiles={handleMergeProfiles}
          />
        )}
      </main>

      {/* Terminal Diagnostics Status Footer */}
      <footer className="h-6 px-3 bg-[#0c1017] border-t border-slate-800/90 flex items-center justify-between text-[11px] font-mono-tabular text-slate-400 shrink-0 overflow-x-auto gap-4">
        <div className="flex items-center gap-3 shrink-0">
          <span className="text-slate-300 font-semibold">
            BINANCE {market === 'spot' ? 'SPOT' : 'USD-M PERP'} · BTC/USDT
          </span>
          <span>
            WS:{' '}
            <strong
              className={
                connection.status === 'connected'
                  ? 'text-emerald-400'
                  : 'text-amber-400'
              }
            >
              {connection.status.toUpperCase()}
              {connection.reconnectAttempt > 0
                ? ` (retry #${connection.reconnectAttempt})`
                : ''}
            </strong>
          </span>
          <span>
            Profiles: <strong className="text-slate-200">{profiles.length}</strong>
          </span>
          <span>
            1m Bars:{' '}
            <strong className="text-slate-200">
              {workerStats.activeBarCount.toLocaleString('en-US')}
            </strong>
          </span>
          <span>
            Trades:{' '}
            <strong className="text-slate-200">
              {workerStats.activeTradeCount.toLocaleString('en-US')}
            </strong>{' '}
            ({connection.tradeBackfillProgress}%)
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {connection.missingGapsRepaired > 0 && (
            <span className="text-sky-400">
              Gaps Repaired: {connection.missingGapsRepaired}
            </span>
          )}
          <span>API Wt: {connection.rateLimitWeightUsed}/1200</span>
          <span>Worker: {workerStats.computeTimeMs}ms</span>
        </div>
      </footer>

      {/* Native Accessible Modal Settings Dialog */}
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        sessionConfig={sessionConfig}
        onSessionConfigChange={(patch) =>
          setSessionConfig((prev) => ({ ...prev, ...patch }))
        }
        display={display}
        onDisplayChange={(patch) =>
          setDisplay((prev) => ({ ...prev, ...patch }))
        }
        colors={colors}
        onColorsChange={setColors}
        onClearCache={() => {
          void marketCache.clearMarketCache();
          setStatusAnnouncement('Cleared local IndexedDB market cache');
        }}
      />
    </div>
  );
};

export default App;

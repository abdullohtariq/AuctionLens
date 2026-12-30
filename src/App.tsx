import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { MobileStatsDrawer } from './components/MobileStatsDrawer';
import { ReplayBar } from './components/ReplayBar';
import { SessionStatsPanel } from './components/SessionStatsPanel';
import { SettingsDialog } from './components/SettingsDialog';
import { SymbolSearchDialog } from './components/SymbolSearchDialog';
import { TopToolbar } from './components/TopToolbar';
import { InteractionTool, TpoCanvasChart } from './components/TpoCanvasChart';
import {
  intervalToMinutes,
  selectOptimalKlineInterval,
} from './core/candleAggregator';
import {
  computeAutoTickSize,
  FEATURED_INSTRUMENTS,
  formatInstrumentPrice,
  getBaseAssetFromSymbol,
  resolveSymbolForMarket,
  type CryptoInstrument,
} from './core/instruments';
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
const MAX_HISTORY_DAYS = 1825; // Up to 5 years of history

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
  const [symbol, setSymbol] = useState<string>('BTCUSDT');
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

  const [historyDays, setHistoryDays] = useState<number>(30);
  const [bars, setBars] = useState<KlineBar[]>([]);
  const [profiles, setProfiles] = useState<TpoProfile[]>([]);
  const [operations, setOperations] = useState<ProfileOperation[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<InteractionTool>('cursor');
  const [showRightPanel, setShowRightPanel] = useState<boolean>(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [symbolSearchOpen, setSymbolSearchOpen] = useState<boolean>(false);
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

  const workerClientRef = useRef<TpoWorkerClient | null>(null);
  const barsRef = useRef<KlineBar[]>([]);
  const tradesRef = useRef<AggTrade[]>([]);
  const configRef = useRef<SessionConfig>(sessionConfig);
  const opsRef = useRef<ProfileOperation[]>(operations);
  const cutoffRef = useRef<number | null>(replayCutoffMs);
  const prefsHydratedRef = useRef(false);
  const pendingAutoTickRef = useRef<boolean>(false);

  configRef.current = sessionConfig;
  opsRef.current = operations;
  cutoffRef.current = replayCutoffMs;

  const baseAsset = useMemo(() => getBaseAssetFromSymbol(symbol), [symbol]);

  // Select optimal Binance kline interval ('30m' | '15m' | '5m' | '1m')
  const fetchInterval = useMemo(
    () =>
      selectOptimalKlineInterval({
        viewMode,
        candleInterval,
        sessionConfig: {
          mode: sessionConfig.mode,
          openHourUTC: sessionConfig.openHourUTC,
          openMinuteUTC: sessionConfig.openMinuteUTC,
          customDurationMinutes: sessionConfig.customDurationMinutes,
          bracketMinutes: sessionConfig.bracketMinutes,
          ibBrackets: 2,
          valueAreaPct: 70,
          tickSize: 1,
        },
      }),
    [
      viewMode,
      candleInterval,
      sessionConfig.mode,
      sessionConfig.openHourUTC,
      sessionConfig.openMinuteUTC,
      sessionConfig.customDurationMinutes,
      sessionConfig.bracketMinutes,
    ]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      const [
        savedSymbol,
        savedConfig,
        savedDisplay,
        savedColors,
        savedMarket,
        savedView,
      ] = await Promise.all([
        marketCache.getPreference<string>('symbol'),
        marketCache.getPreference<SessionConfig>('sessionConfig'),
        marketCache.getPreference<ChartDisplaySettings>('display'),
        marketCache.getPreference<ChartThemeColors>('colors'),
        marketCache.getPreference<MarketType>('market'),
        marketCache.getPreference<ChartViewMode>('viewMode'),
      ]);
      if (!active) return;
      if (savedSymbol && /^[A-Z0-9]{4,20}$/.test(savedSymbol)) {
        setSymbol(savedSymbol);
      }
      if (savedConfig) {
        setSessionConfig({ ...DEFAULT_SESSION_CONFIG, ...savedConfig });
        if (savedConfig.mode === 'weekly') {
          setHistoryDays((d) => Math.max(120, d));
        }
      }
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

  useEffect(() => {
    if (!prefsHydratedRef.current) return;
    void marketCache.setPreference('symbol', symbol);
  }, [symbol]);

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

  useEffect(() => {
    workerClientRef.current?.updateParams({
      config: sessionConfig,
      operations,
      replayCutoffMs: replayActive ? replayCutoffMs : null,
    });
  }, [sessionConfig, operations, replayActive, replayCutoffMs]);

  const calibrateTickFromBars = useCallback((loadedBars: KlineBar[], force: boolean) => {
    if (loadedBars.length === 0) return;
    const latestPrice = loadedBars[loadedBars.length - 1].close;
    if (!Number.isFinite(latestPrice) || latestPrice <= 0) return;

    const cutoff24h = loadedBars[loadedBars.length - 1].openTime - MS_PER_DAY;
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = loadedBars.length - 1; i >= 0; i--) {
      if (loadedBars[i].openTime < cutoff24h) break;
      if (loadedBars[i].high > hi) hi = loadedBars[i].high;
      if (loadedBars[i].low < lo) lo = loadedBars[i].low;
    }
    const dayRange = hi > lo ? hi - lo : latestPrice * 0.035;
    const currentTick = configRef.current.tickSize;
    const estRows = dayRange / Math.max(1e-12, currentTick);

    if (force || estRows < 6 || estRows > 180) {
      const nextTick = computeAutoTickSize(latestPrice, dayRange);
      configRef.current = { ...configRef.current, tickSize: nextTick };
      setSessionConfig((prev) => ({ ...prev, tickSize: nextTick }));
    }
  }, []);

  // Reset operations when switching symbol or market
  useEffect(() => {
    tradesRef.current = [];
    setProfiles([]);
    setOperations([]);
    setSelectedProfileId(null);
  }, [market, symbol]);

  // Reset bar array & connect live WebSocket per (market, symbol, fetchInterval)
  useEffect(() => {
    const wsAbortCtrl = new AbortController();
    let liveTradePersistBuffer: AggTrade[] = [];

    barsRef.current = [];
    setBars([]);

    setConnection((prev) => ({
      ...prev,
      market,
      status: 'connecting',
      errorMessage: null,
    }));

    const pushFullDatasetToWorker = () => {
      workerClientRef.current?.setDataset({
        bars: barsRef.current,
        trades: tradesRef.current,
        config: configRef.current,
        operations: opsRef.current,
        replayCutoffMs: cutoffRef.current,
      });
    };

    const socket = new BinanceLiveSocket(
      market,
      {
        onStatusChange: (status, attempt, errorMsg) => {
          if (wsAbortCtrl.signal.aborted) return;
          setConnection((prev) => ({
            ...prev,
            status,
            reconnectAttempt: attempt,
            errorMessage: errorMsg ?? prev.errorMessage,
          }));
        },
        onBatch: ({ barUpdates, closedBars, trades, lastMessageTime }) => {
          if (wsAbortCtrl.signal.aborted) return;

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
            setBars(nextBars);
          }

          if (closedBars.length > 0) {
            void marketCache.putKlines(market, closedBars, symbol, fetchInterval);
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
              void marketCache.putTrades(market, toSave, symbol);
            }
          }

          setConnection((prev) => ({
            ...prev,
            lastMessageTime,
          }));

          if (cutoffRef.current === null) {
            workerClientRef.current?.appendLive({
              barUpdates,
              newTrades: trades,
              referenceNowMs: Date.now(),
            });
          }
        },
        onReconnectedAfterGap: () => {
          const stepMs = intervalToMinutes(fetchInterval) * 60_000;
          const lastKnownOpen =
            barsRef.current.length > 0
              ? barsRef.current[barsRef.current.length - 1].openTime - stepMs
              : Date.now() - 15 * stepMs;
          void loadHistoricalKlines({
            market,
            symbol,
            interval: fetchInterval,
            startTimeMs: lastKnownOpen,
            endTimeMs: Date.now(),
            existingBars: barsRef.current,
            signal: wsAbortCtrl.signal,
            onProgress: (repairedBars, gaps) => {
              if (wsAbortCtrl.signal.aborted || repairedBars.length === 0) return;
              const mergedMap = new Map<number, KlineBar>();
              for (const b of barsRef.current) mergedMap.set(b.openTime, b);
              for (const b of repairedBars) mergedMap.set(b.openTime, b);
              const sorted = Array.from(mergedMap.values()).sort(
                (a, b) => a.openTime - b.openTime
              );
              barsRef.current = sorted;
              setBars(sorted);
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
      },
      symbol,
      fetchInterval
    );

    socket.start();

    return () => {
      wsAbortCtrl.abort();
      if (liveTradePersistBuffer.length > 0) {
        void marketCache.putTrades(market, liveTradePersistBuffer, symbol);
      }
      socket.dispose();
    };
  }, [market, symbol, fetchInterval]);

  // High-speed historical kline backfill (non-blocking: releases historicalLoading BEFORE aggTrades run!)
  useEffect(() => {
    const abortCtrl = new AbortController();
    const effectiveDays =
      fetchInterval === '1m' ? Math.min(historyDays, 14) : historyDays;
    const endMs = Date.now();
    const startMs = endMs - effectiveDays * MS_PER_DAY;

    setConnection((prev) => ({
      ...prev,
      historicalLoading: true,
      errorMessage: null,
    }));

    const mergeAndPushBars = (incomingBars: KlineBar[]) => {
      if (incomingBars.length === 0) return;
      const mergedMap = new Map<number, KlineBar>();
      for (const b of barsRef.current) mergedMap.set(b.openTime, b);
      for (const b of incomingBars) mergedMap.set(b.openTime, b);
      const sorted = Array.from(mergedMap.values()).sort(
        (a, b) => a.openTime - b.openTime
      );
      barsRef.current = sorted;
      setBars(sorted);

      if (pendingAutoTickRef.current) {
        pendingAutoTickRef.current = false;
        calibrateTickFromBars(sorted, true);
      } else {
        calibrateTickFromBars(sorted, false);
      }

      workerClientRef.current?.setDataset({
        bars: sorted,
        trades: tradesRef.current,
        config: configRef.current,
        operations: opsRef.current,
        replayCutoffMs: cutoffRef.current,
      });
    };

    (async () => {
      try {
        const { bars: loadedBars, gapsRepaired } = await loadHistoricalKlines({
          market,
          symbol,
          interval: fetchInterval,
          startTimeMs: startMs,
          endTimeMs: Date.now(),
          existingBars: barsRef.current,
          signal: abortCtrl.signal,
          onProgress: (partialBars, gaps) => {
            if (abortCtrl.signal.aborted) return;
            mergeAndPushBars(partialBars);
            setConnection((prev) => ({
              ...prev,
              missingGapsRepaired: gaps,
              rateLimitWeightUsed: binanceRateLimiter.currentWeight,
            }));
          },
          onWeightUpdate: (weight) => {
            setConnection((prev) => ({ ...prev, rateLimitWeightUsed: weight }));
          },
        });

        if (abortCtrl.signal.aborted) return;
        mergeAndPushBars(loadedBars);

        // Immediately release historicalLoading so continuous pan-left prefetch is NEVER blocked by aggTrades!
        setConnection((prev) => ({
          ...prev,
          historicalLoading: false,
          missingGapsRepaired: gapsRepaired,
        }));

        // Run recent active-session trade-level Volume Profile upgrade silently in background
        if (tradesRef.current.length === 0) {
          await backfillHistoricalAggTrades({
            market,
            symbol,
            startTimeMs: endMs - MS_PER_DAY,
            endTimeMs: Date.now(),
            maxPages: market === 'spot' ? 20 : 12,
            signal: abortCtrl.signal,
            onChunk: (trades, pct) => {
              if (abortCtrl.signal.aborted) return;
              tradesRef.current = trades;
              setConnection((prev) => ({
                ...prev,
                tradeBackfillProgress: pct,
                rateLimitWeightUsed: binanceRateLimiter.currentWeight,
              }));
              workerClientRef.current?.setDataset({
                bars: barsRef.current,
                trades,
                config: configRef.current,
                operations: opsRef.current,
                replayCutoffMs: cutoffRef.current,
              });
            },
            onWeightUpdate: (weight) => {
              setConnection((prev) => ({ ...prev, rateLimitWeightUsed: weight }));
            },
          });
        }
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

    return () => {
      abortCtrl.abort();
    };
  }, [market, symbol, fetchInterval, historyDays, calibrateTickFromBars]);

  useEffect(() => {
    if (!replayActive || !replayPlaying) return;
    const timer = setInterval(() => {
      setReplayCutoffMs((prev) => {
        const maxTime =
          barsRef.current.length > 0
            ? barsRef.current[barsRef.current.length - 1].openTime
            : Date.now();
        if (prev === null) return maxTime;
        const stepMin = Math.max(intervalToMinutes(fetchInterval), replaySpeed);
        const next = prev + stepMin * 60_000;
        if (next >= maxTime) {
          setReplayPlaying(false);
          return maxTime;
        }
        return next;
      });
    }, 220);
    return () => clearInterval(timer);
  }, [replayActive, replayPlaying, replaySpeed, fetchInterval]);

  const visibleBars = useMemo(() => {
    if (!replayActive || replayCutoffMs === null) return bars;
    let lo = 0;
    let hi = bars.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (bars[mid].openTime <= replayCutoffMs) lo = mid + 1;
      else hi = mid;
    }
    return bars.slice(0, lo);
  }, [bars, replayActive, replayCutoffMs]);

  const lastPrice =
    visibleBars.length > 0 ? visibleBars[visibleBars.length - 1].close : null;

  useEffect(() => {
    if (lastPrice !== null) {
      document.title = `${baseAsset}/USDT $${formatInstrumentPrice(
        lastPrice,
        sessionConfig.tickSize
      )} — AuctionLens TPO`;
    } else {
      document.title = `${baseAsset}/USDT — AuctionLens TPO Terminal`;
    }
  }, [baseAsset, lastPrice, sessionConfig.tickSize]);

  const latestSessionOpenPrice =
    profiles.length > 0 ? profiles[profiles.length - 1].openPrice : null;

  const priceChangePct =
    lastPrice !== null && latestSessionOpenPrice && latestSessionOpenPrice > 0
      ? ((lastPrice - latestSessionOpenPrice) / latestSessionOpenPrice) * 100
      : null;

  const activeSummaryProfile = useMemo(() => {
    if (profiles.length === 0) return null;
    if (selectedProfileId) {
      return (
        profiles.find((p) => p.id === selectedProfileId) ??
        profiles[profiles.length - 1]
      );
    }
    return profiles[profiles.length - 1];
  }, [profiles, selectedProfileId]);

  const handleSelectInstrument = useCallback(
    (inst: CryptoInstrument) => {
      const curated = FEATURED_INSTRUMENTS.find((f) => f.symbol === inst.symbol);
      const seedTick = inst.defaultTick || curated?.defaultTick || 0;
      const supported = inst.supportedMarkets ?? curated?.supportedMarkets;

      if (seedTick > 0) {
        configRef.current = { ...configRef.current, tickSize: seedTick };
        setSessionConfig((prev) => ({ ...prev, tickSize: seedTick }));
        pendingAutoTickRef.current = false;
      } else {
        pendingAutoTickRef.current = true;
      }

      if (supported && !supported.includes(market)) {
        setMarket(supported[0]);
      }

      setSymbol(inst.symbol);
      setReplayActive(false);
      setReplayCutoffMs(null);
      setResetViewSignal((s) => s + 1);
      setStatusAnnouncement(`Switched symbol to ${inst.baseAsset}/USDT`);
    },
    [market]
  );

  const handleToggleReplay = useCallback(() => {
    setReplayActive((prev) => {
      if (!prev) {
        const n = barsRef.current.length;
        if (n > 10) {
          const defaultStartIdx = Math.max(4, Math.floor(n * 0.7));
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
    bars.length > 0 ? bars[0].openTime : Date.now() - 30 * MS_PER_DAY;
  const maxTimelineMs =
    bars.length > 0 ? bars[bars.length - 1].openTime : Date.now();

  const replayMinStep = intervalToMinutes(fetchInterval);

  return (
    <div className="h-screen h-[100dvh] w-screen flex flex-col bg-[#090c10] text-slate-100 overflow-hidden">
      <p role="status" className="sr-only">
        {statusAnnouncement}
      </p>

      <TopToolbar
        symbol={symbol}
        onOpenSymbolSearch={() => setSymbolSearchOpen(true)}
        market={market}
        onMarketChange={(m) => {
          const resolvedSym = resolveSymbolForMarket(symbol, m);
          if (resolvedSym !== symbol) {
            setSymbol(resolvedSym);
          }
          setMarket(m);
          setReplayActive(false);
          setReplayCutoffMs(null);
          setResetViewSignal((s) => s + 1);
          setStatusAnnouncement(
            `Switched to Binance ${getBaseAssetFromSymbol(resolvedSym)}/USDT ${
              m === 'spot' ? 'Spot' : 'Perpetual Futures'
            }`
          );
        }}
        lastPrice={lastPrice}
        priceChangePct={priceChangePct}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        candleInterval={candleInterval}
        onCandleIntervalChange={setCandleInterval}
        sessionConfig={sessionConfig}
        onSessionConfigChange={(patch) => {
          setSessionConfig((prev) => ({ ...prev, ...patch }));
          if (patch.mode === 'weekly') {
            setHistoryDays((d) => Math.max(120, d));
          }
        }}
        onAutoFitTick={() => {
          calibrateTickFromBars(barsRef.current, true);
          setStatusAnnouncement('Auto-calibrated TPO price tick increment');
        }}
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
          setHistoryDays((d) => Math.min(MAX_HISTORY_DAYS, d + 30));
          setStatusAnnouncement('Loading 30 additional historical days');
        }}
        onSetHistoryDays={(days) => {
          setHistoryDays(Math.max(7, Math.min(MAX_HISTORY_DAYS, days)));
          setStatusAnnouncement(`Loading ${days} days of historical data`);
        }}
        historyDaysLoaded={historyDays}
        onResetView={() => {
          setResetViewSignal((s) => s + 1);
          setStatusAnnouncement('Chart view reset');
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        showRightPanel={showRightPanel}
        onToggleRightPanel={() => setShowRightPanel((v) => !v)}
        mobileDrawerOpen={mobileDrawerOpen}
        onOpenMobileDrawer={() => setMobileDrawerOpen(true)}
        connection={connection}
      />

      {connection.errorMessage && connection.status === 'error' && (
        <div className="px-3 py-1.5 bg-rose-950/80 border-b border-rose-500/40 text-rose-200 text-xs flex items-center justify-between gap-2">
          <span className="truncate">{connection.errorMessage}</span>
          {market === 'perp' && (
            <button
              type="button"
              onClick={() => setMarket('spot')}
              className="px-2 py-0.5 rounded bg-rose-500/25 hover:bg-rose-500/40 text-rose-100 font-medium shrink-0"
            >
              Switch to Spot
            </button>
          )}
        </div>
      )}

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
            const effectiveStep =
              Math.sign(deltaMin) * Math.max(Math.abs(deltaMin), replayMinStep);
            setReplayCutoffMs((prev) =>
              Math.max(
                minTimelineMs,
                Math.min(
                  maxTimelineMs,
                  (prev ?? maxTimelineMs) + effectiveStep * 60_000
                )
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

      {/* Main Workspace */}
      <main className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 min-w-0 h-full relative">
          <TpoCanvasChart
            profiles={profiles}
            bars1m={visibleBars}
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
            onReachLeftEdge={() => {
              setHistoryDays((d) =>
                d < MAX_HISTORY_DAYS ? Math.min(MAX_HISTORY_DAYS, d + 30) : d
              );
            }}
            historicalLoading={connection.historicalLoading}
            resetViewSignal={resetViewSignal}
          />
        </div>

        {showRightPanel && (
          <SessionStatsPanel
            profiles={profiles}
            selectedProfileId={selectedProfileId}
            baseAsset={baseAsset}
            tickSize={sessionConfig.tickSize}
            valueAreaPct={sessionConfig.valueAreaPct}
            lastPrice={lastPrice}
            variant="sidebar"
            onSelectProfile={setSelectedProfileId}
            onSplitProfile={handleSplitProfile}
            onMergeProfiles={handleMergeProfiles}
          />
        )}
      </main>

      {/* Mobile At-a-Glance Auction Summary Strip (< 1024px) */}
      {activeSummaryProfile && (
        <button
          type="button"
          onClick={() => setMobileDrawerOpen(true)}
          aria-controls="mobile-stats-drawer"
          aria-expanded={mobileDrawerOpen}
          className="lg:hidden flex items-center justify-between gap-1.5 px-2 py-1.5 bg-[#121822] border-t border-slate-800 text-[10px] sm:text-[11px] font-mono-tabular shrink-0 text-left overflow-hidden"
        >
          <div className="flex items-center gap-2 min-w-0 truncate">
            <span className="font-sans font-semibold text-slate-200 shrink-0">
              {activeSummaryProfile.label}
            </span>
            <span className="text-amber-400 font-semibold shrink-0">
              POC{' '}
              {formatInstrumentPrice(
                activeSummaryProfile.pocPrice,
                sessionConfig.tickSize
              )}
            </span>
            <span className="text-cyan-300 shrink-0">
              VAH{' '}
              {formatInstrumentPrice(
                activeSummaryProfile.vahPrice + sessionConfig.tickSize,
                sessionConfig.tickSize
              )}
            </span>
            <span className="text-indigo-300 shrink-0">
              VAL{' '}
              {formatInstrumentPrice(
                activeSummaryProfile.valPrice,
                sessionConfig.tickSize
              )}
            </span>
            <span
              className={`shrink-0 ${
                activeSummaryProfile.cumulativeDelta >= 0
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }`}
            >
              Δ {activeSummaryProfile.cumulativeDelta >= 0 ? '+' : ''}
              {Math.round(activeSummaryProfile.cumulativeDelta)}
            </span>
          </div>
          <span className="flex items-center text-sky-400 font-sans font-medium shrink-0">
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
        </button>
      )}

      {/* Terminal Diagnostics Status Footer */}
      <footer className="h-6 px-2 sm:px-3 bg-[#0c1017] border-t border-slate-800/90 flex items-center justify-between text-[10px] sm:text-[11px] font-mono-tabular text-slate-400 shrink-0 overflow-hidden gap-2">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 truncate">
          <span className="text-slate-300 font-semibold shrink-0">
            {market === 'spot' ? 'SPOT' : 'PERP'} · {baseAsset}/USDT
          </span>
          <span className="shrink-0">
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
                ? ` (#${connection.reconnectAttempt})`
                : ''}
            </strong>
          </span>
          <span className="shrink-0">
            Profiles: <strong className="text-slate-200">{profiles.length}</strong>
          </span>
          <span className="hidden md:inline shrink-0">
            {fetchInterval} Bars:{' '}
            <strong className="text-slate-200">
              {workerStats.activeBarCount.toLocaleString('en-US')}
            </strong>
          </span>
          <span className="hidden sm:inline shrink-0">
            Trades:{' '}
            <strong className="text-slate-200">
              {workerStats.activeTradeCount.toLocaleString('en-US')}
            </strong>{' '}
            ({connection.tradeBackfillProgress}%)
          </span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {connection.missingGapsRepaired > 0 && (
            <span className="hidden sm:inline text-sky-400">
              Gaps: {connection.missingGapsRepaired}
            </span>
          )}
          <span className="hidden md:inline">
            API Wt: {connection.rateLimitWeightUsed}/1200
          </span>
          <span>{workerStats.computeTimeMs}ms</span>
        </div>
      </footer>

      {/* Mobile Swipeable Session Statistics Drawer */}
      <MobileStatsDrawer open={mobileDrawerOpen} onOpenChange={setMobileDrawerOpen}>
        <SessionStatsPanel
          profiles={profiles}
          selectedProfileId={selectedProfileId}
          baseAsset={baseAsset}
          tickSize={sessionConfig.tickSize}
          valueAreaPct={sessionConfig.valueAreaPct}
          lastPrice={lastPrice}
          variant="drawer"
          onSelectProfile={(id) => {
            setSelectedProfileId(id);
          }}
          onSplitProfile={(id, idx) => {
            handleSplitProfile(id, idx);
            setMobileDrawerOpen(false);
          }}
          onMergeProfiles={(firstId, secondId) => {
            handleMergeProfiles(firstId, secondId);
            setMobileDrawerOpen(false);
          }}
        />
      </MobileStatsDrawer>

      {/* Searchable Multi-Crypto Pair Selector Dialog */}
      <SymbolSearchDialog
        open={symbolSearchOpen}
        onClose={() => setSymbolSearchOpen(false)}
        currentSymbol={symbol}
        market={market}
        onSelectInstrument={handleSelectInstrument}
      />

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

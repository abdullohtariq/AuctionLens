import React, { useEffect, useMemo, useRef } from 'react';
import {
  Activity,
  BarChart3,
  ChevronDown,
  Columns,
  GitMerge,
  History,
  Maximize2,
  Play,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
} from 'lucide-react';
import {
  buildTickLadder,
  formatInstrumentPrice,
  formatTickLabel,
  getBaseAssetFromSymbol,
} from '../core/instruments';
import type {
  CandleInterval,
  ChartViewMode,
  FeedConnectionState,
  MarketType,
  SessionConfig,
  SessionMode,
} from '../core/types';
import type { InteractionTool } from './TpoCanvasChart';

export interface TopToolbarProps {
  symbol: string;
  onOpenSymbolSearch: () => void;
  market: MarketType;
  onMarketChange: (m: MarketType) => void;
  lastPrice: number | null;
  priceChangePct: number | null;
  viewMode: ChartViewMode;
  onViewModeChange: (v: ChartViewMode) => void;
  candleInterval: CandleInterval;
  onCandleIntervalChange: (c: CandleInterval) => void;
  sessionConfig: SessionConfig;
  onSessionConfigChange: (patch: Partial<SessionConfig>) => void;
  onAutoFitTick: () => void;
  unfoldLetters: boolean;
  onToggleUnfold: () => void;
  activeTool: InteractionTool;
  onToolChange: (t: InteractionTool) => void;
  operationCount: number;
  onUndoOperation: () => void;
  onClearOperations: () => void;
  replayActive: boolean;
  onToggleReplay: () => void;
  onLoadMoreHistory: () => void;
  onSetHistoryDays: (days: number) => void;
  historyDaysLoaded: number;
  onResetView: () => void;
  onOpenSettings: () => void;
  showRightPanel: boolean;
  onToggleRightPanel: () => void;
  mobileDrawerOpen: boolean;
  onOpenMobileDrawer: () => void;
  connection: FeedConnectionState;
}

const HISTORY_DAY_OPTIONS = [14, 30, 90, 180, 365];
const BRACKET_OPTIONS = [
  { label: '5m', value: 5 },
  { label: '15m', value: 15 },
  { label: '30m', value: 30 },
  { label: '1h', value: 60 },
  { label: '2h', value: 120 },
  { label: '4h', value: 240 },
];

export const TopToolbar: React.FC<TopToolbarProps> = ({
  symbol,
  onOpenSymbolSearch,
  market,
  onMarketChange,
  lastPrice,
  priceChangePct,
  viewMode,
  onViewModeChange,
  candleInterval,
  onCandleIntervalChange,
  sessionConfig,
  onSessionConfigChange,
  onAutoFitTick,
  unfoldLetters,
  onToggleUnfold,
  activeTool,
  onToolChange,
  operationCount,
  onUndoOperation,
  onClearOperations,
  replayActive,
  onToggleReplay,
  onLoadMoreHistory,
  onSetHistoryDays,
  historyDaysLoaded,
  onResetView,
  onOpenSettings,
  showRightPanel,
  onToggleRightPanel,
  mobileDrawerOpen,
  onOpenMobileDrawer,
  connection,
}) => {
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const startSentinelRef = useRef<HTMLSpanElement | null>(null);
  const endSentinelRef = useRef<HTMLSpanElement | null>(null);

  const baseAsset = getBaseAssetFromSymbol(symbol);

  const tickOptions = useMemo(
    () => buildTickLadder(lastPrice, sessionConfig.tickSize),
    [lastPrice, sessionConfig.tickSize]
  );

  // Roving tabindex fallback when native focusgroup is unsupported
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar || 'focusGroup' in HTMLElement.prototype) return;

    const getItems = () =>
      Array.from(bar.querySelectorAll<HTMLElement>('button, select')).filter(
        (el) => el.offsetParent !== null
      );

    const initItems = getItems();
    initItems.forEach((el, idx) => {
      el.tabIndex = idx === 0 ? 0 : -1;
    });

    const onFocusIn = (e: FocusEvent) => {
      const items = getItems();
      const target = e.target as HTMLElement;
      if (items.includes(target)) {
        items.forEach((el) => {
          el.tabIndex = el === target ? 0 : -1;
        });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key !== 'ArrowRight' &&
        e.key !== 'ArrowLeft' &&
        e.key !== 'Home' &&
        e.key !== 'End'
      ) {
        return;
      }
      const items = getItems();
      if (items.length === 0) return;
      const currentIdx = items.indexOf(document.activeElement as HTMLElement);
      if (currentIdx === -1) return;

      const rtl = getComputedStyle(bar).direction === 'rtl';
      let nextIdx = currentIdx;
      if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = items.length - 1;
      } else {
        const delta = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : rtl ? 1 : -1;
        nextIdx = (currentIdx + delta + items.length) % items.length;
      }

      e.preventDefault();
      items[nextIdx].focus();
    };

    bar.addEventListener('focusin', onFocusIn);
    bar.addEventListener('keydown', onKeyDown);
    return () => {
      bar.removeEventListener('focusin', onFocusIn);
      bar.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // Scroll-fade affordance fallback when CSS scroll-driven animations are unsupported
  useEffect(() => {
    const scroller = toolbarRef.current;
    const startEl = startSentinelRef.current;
    const endEl = endSentinelRef.current;
    if (
      !scroller ||
      !startEl ||
      !endEl ||
      (typeof CSS !== 'undefined' && CSS.supports('animation-timeline', 'scroll()'))
    ) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === startEl) {
            scroller.classList.toggle('more-start', !entry.isIntersecting);
          } else if (entry.target === endEl) {
            scroller.classList.toggle('more-end', !entry.isIntersecting);
          }
        }
      },
      { root: scroller, rootMargin: '1px' }
    );

    observer.observe(startEl);
    observer.observe(endEl);
    return () => observer.disconnect();
  }, []);

  const statusDotColor =
    connection.status === 'connected'
      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
      : connection.status === 'connecting' || connection.status === 'reconnecting'
        ? 'bg-amber-400 animate-pulse'
        : 'bg-rose-500';

  const hasExactTickInLadder = tickOptions.some(
    (t) => Math.abs(t - sessionConfig.tickSize) / Math.max(1e-12, t) < 1e-4
  );

  return (
    <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between bg-[#0f141c] border-b border-slate-800/90 shrink-0">
      {/* Row 1 on Mobile / Left Cluster on Desktop: Brand + Symbol Picker + Live Ticker + Mobile Actions */}
      <div className="flex items-center justify-between gap-1.5 px-2 sm:px-2.5 py-1.5 border-b border-slate-800/70 lg:border-b-0 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <div className="flex items-center gap-1 shrink-0">
            <div className="w-5 h-5 sm:w-6 sm:h-6 rounded bg-sky-500/15 border border-sky-400/40 flex items-center justify-center text-sky-400">
              <Activity className="w-3 h-3 sm:w-3.5 sm:h-3.5" aria-hidden="true" />
            </div>
            <span className="hidden sm:inline font-semibold text-sm tracking-tight text-slate-100">
              AuctionLens
            </span>
          </div>

          {/* Clickable Crypto & Gold Pair Selector Button */}
          <button
            type="button"
            onClick={onOpenSymbolSearch}
            title="Switch market (BTC, Gold XAU/PAXG, ETH, SOL, Silver XAG, and 500+ USDT pairs)"
            className={`flex items-center gap-1 px-2 py-0.5 rounded font-mono-tabular font-bold text-[11px] sm:text-xs shrink-0 transition-colors border ${
              symbol === 'XAUUSDT' || symbol === 'PAXGUSDT' || symbol === 'XAUTUSDT'
                ? 'bg-amber-500/18 hover:bg-amber-500/28 border-amber-400/50 text-amber-200'
                : 'bg-sky-500/15 hover:bg-sky-500/25 border-sky-500/40 text-sky-200'
            }`}
          >
            <span>{baseAsset}/USDT</span>
            <ChevronDown
              className={`w-3 h-3 ${
                symbol === 'XAUUSDT' || symbol === 'PAXGUSDT' || symbol === 'XAUTUSDT'
                  ? 'text-amber-400'
                  : 'text-sky-400'
              }`}
              aria-hidden="true"
            />
          </button>

          {/* Live Price Readout */}
          <div className="flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-0.5 rounded bg-[#161d29] border border-slate-800 shrink-0">
            <span
              className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full shrink-0 ${statusDotColor}`}
              title={`Binance ${market.toUpperCase()} ${symbol} feed: ${connection.status}`}
            />
            <span className="font-mono-tabular font-semibold text-[11px] sm:text-xs text-slate-100 whitespace-nowrap">
              {lastPrice !== null
                ? `$${formatInstrumentPrice(lastPrice, sessionConfig.tickSize)}`
                : 'Loading…'}
            </span>
            {priceChangePct !== null && (
              <span
                className={`font-mono-tabular text-[10px] sm:text-[11px] font-medium whitespace-nowrap ${
                  priceChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {priceChangePct >= 0 ? '+' : ''}
                {priceChangePct.toFixed(2)}%
              </span>
            )}
          </div>
        </div>

        {/* Mobile/Tablet Always-Accessible Stats Drawer & Settings Triggers */}
        <div className="flex items-center gap-1 lg:hidden shrink-0">
          <button
            type="button"
            aria-label="Session auction statistics"
            aria-controls="mobile-stats-drawer"
            aria-expanded={mobileDrawerOpen}
            onClick={onOpenMobileDrawer}
            className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-sky-500/35 bg-sky-500/15 text-sky-300"
          >
            <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Stats</span>
          </button>

          <button
            type="button"
            aria-label="Open chart settings and colors"
            onClick={onOpenSettings}
            className="p-1.5 rounded border border-slate-700 bg-slate-800/80 text-slate-200"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Row 2 on Mobile / Right Cluster on Desktop: Scroll-Fade Accessible Toolbar */}
      <div
        ref={toolbarRef}
        role="toolbar"
        aria-label="TPO and chart controls"
        aria-controls="tpo-chart-surface"
        {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
        className="toolbar-fade-scroller flex items-center gap-1.5 px-2.5 py-1.5 min-w-0"
      >
        <span
          ref={startSentinelRef}
          aria-hidden="true"
          style={{ minInlineSize: '1px', minBlockSize: '1px', flexShrink: 0 }}
        />

        {/* Market Feed Selector: Spot vs Perpetual Futures */}
        <div
          role="group"
          aria-label="Market data feed"
          className="flex items-center bg-[#161d29] p-0.5 rounded border border-slate-800 shrink-0"
        >
          <button
            type="button"
            aria-pressed={market === 'spot'}
            onClick={() => onMarketChange('spot')}
            className="px-2 py-1 text-xs font-medium rounded text-slate-300 transition-colors"
            title={`Binance ${baseAsset}/USDT Spot Data Feed`}
          >
            Spot
          </button>
          <button
            type="button"
            aria-pressed={market === 'perp'}
            onClick={() => onMarketChange('perp')}
            className="px-2 py-1 text-xs font-medium rounded text-slate-300 transition-colors"
            title={`Binance ${baseAsset}/USDT USD-M Perpetual Futures Feed`}
          >
            Perp
          </button>
        </div>

        <span
          role="separator"
          aria-orientation="vertical"
          className="h-5 border-l border-slate-800 mx-0.5 shrink-0"
        />

        {/* View Mode Selector: TPO / Combined / Candles */}
        <div
          role="group"
          aria-label="Chart view mode"
          className="flex items-center bg-[#161d29] p-0.5 rounded border border-slate-800 shrink-0"
        >
          {(['tpo', 'combined', 'candles'] as ChartViewMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={viewMode === mode}
              onClick={() => onViewModeChange(mode)}
              className="px-2 py-1 text-xs font-medium rounded capitalize text-slate-300 transition-colors"
            >
              {mode === 'tpo' ? 'TPO' : mode === 'combined' ? 'Combined' : 'Candles'}
            </button>
          ))}
        </div>

        {viewMode === 'candles' && (
          <div role="group" aria-label="Candlestick interval" className="flex items-center shrink-0">
            <select
              aria-label="Candlestick interval"
              value={candleInterval}
              onChange={(e) => onCandleIntervalChange(e.target.value as CandleInterval)}
              className="bg-[#161d29] text-xs font-mono-tabular text-slate-200 border border-slate-800 rounded px-1.5 py-1"
            >
              <option value="1m">1m Bars</option>
              <option value="5m">5m Bars</option>
              <option value="15m">15m Bars</option>
              <option value="30m">30m Bars</option>
            </select>
          </div>
        )}

        <span
          role="separator"
          aria-orientation="vertical"
          className="h-5 border-l border-slate-800 mx-0.5 shrink-0"
        />

        {/* Session Profile Period: Daily / Weekly / Custom */}
        <div
          role="group"
          aria-label="Session profile period"
          className="flex items-center bg-[#161d29] p-0.5 rounded border border-slate-800 shrink-0"
        >
          {(['daily', 'weekly', 'custom'] as SessionMode[]).map((sMode) => (
            <button
              key={sMode}
              type="button"
              aria-pressed={sessionConfig.mode === sMode}
              onClick={() => onSessionConfigChange({ mode: sMode })}
              className="px-2 py-1 text-xs font-medium rounded capitalize text-slate-300 transition-colors"
            >
              {sMode}
            </button>
          ))}
        </div>

        {/* Bracket Duration & Dynamic Asset Tick Increment */}
        <div
          role="group"
          aria-label="Bracket and tick parameters"
          className="flex items-center gap-1 shrink-0"
        >
          <select
            aria-label="TPO time bracket"
            title="Time bracket per TPO letter"
            value={sessionConfig.bracketMinutes}
            onChange={(e) =>
              onSessionConfigChange({ bracketMinutes: Number(e.target.value) })
            }
            className="bg-[#161d29] text-xs font-mono-tabular text-slate-200 border border-slate-800 rounded px-1.5 py-1"
          >
            {BRACKET_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label} TPO
              </option>
            ))}
          </select>

          <select
            aria-label="Price increment per TPO tick"
            title="Price increment per TPO row (USD)"
            value={
              hasExactTickInLadder
                ? String(
                    tickOptions.find(
                      (t) =>
                        Math.abs(t - sessionConfig.tickSize) / Math.max(1e-12, t) <
                        1e-4
                    ) ?? sessionConfig.tickSize
                  )
                : String(sessionConfig.tickSize)
            }
            onChange={(e) => {
              if (e.target.value === 'auto') {
                onAutoFitTick();
              } else if (e.target.value === 'custom') {
                onOpenSettings();
              } else {
                onSessionConfigChange({ tickSize: Number(e.target.value) });
              }
            }}
            className="bg-[#161d29] text-xs font-mono-tabular text-slate-200 border border-slate-800 rounded px-1.5 py-1"
          >
            {!hasExactTickInLadder && (
              <option value={String(sessionConfig.tickSize)}>
                {formatTickLabel(sessionConfig.tickSize)} Tick
              </option>
            )}
            {tickOptions.map((t) => (
              <option key={t} value={String(t)}>
                {formatTickLabel(t)} Tick
              </option>
            ))}
            <option value="auto">Auto Tick</option>
            <option value="custom">Custom…</option>
          </select>
        </div>

        <span
          role="separator"
          aria-orientation="vertical"
          className="h-5 border-l border-slate-800 mx-0.5 shrink-0"
        />

        {/* Profile Structural Manipulation */}
        <div
          role="group"
          aria-label="Profile manipulation tools"
          className="flex items-center gap-1 shrink-0"
        >
          <button
            type="button"
            aria-pressed={unfoldLetters}
            onClick={onToggleUnfold}
            title="Unfold TPO brackets into separate chronological columns"
            className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-slate-800 bg-[#161d29] text-slate-300"
          >
            <Columns className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline lg:hidden xl:inline">Unfold</span>
          </button>

          <button
            type="button"
            aria-pressed={activeTool === 'split'}
            onClick={() =>
              onToolChange(activeTool === 'split' ? 'cursor' : 'split')
            }
            title="Split TPO profile at a clicked letter bracket"
            className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-slate-800 bg-[#161d29] text-slate-300"
          >
            <Scissors className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline lg:hidden xl:inline">Split</span>
          </button>

          <button
            type="button"
            aria-pressed={activeTool === 'merge'}
            onClick={() =>
              onToolChange(activeTool === 'merge' ? 'cursor' : 'merge')
            }
            title="Merge two adjacent TPO profiles into a composite profile"
            className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-slate-800 bg-[#161d29] text-slate-300"
          >
            <GitMerge className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline lg:hidden xl:inline">Merge</span>
          </button>

          {operationCount > 0 && (
            <button
              type="button"
              onClick={onUndoOperation}
              onDoubleClick={onClearOperations}
              title={`Undo last Split/Merge (${operationCount} active — double-click to reset all)`}
              className="px-2 py-1 text-xs font-mono-tabular font-medium rounded border border-amber-500/40 bg-amber-500/15 text-amber-300"
            >
              Undo ({operationCount})
            </button>
          )}
        </div>

        <span
          role="separator"
          aria-orientation="vertical"
          className="h-5 border-l border-slate-800 mx-0.5 shrink-0"
        />

        {/* Replay, History Depth, Reset View, Desktop Inspector & Settings */}
        <div role="group" aria-label="Replay and workspace actions" className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            aria-pressed={replayActive}
            onClick={onToggleReplay}
            title="Toggle Historical Market Replay mode"
            className="flex items-center gap-1 px-1.5 py-1 text-xs font-medium rounded border border-slate-800 bg-[#161d29] text-slate-300"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Replay</span>
          </button>

          <select
            aria-label="Historical lookback days"
            title="Number of historical days loaded"
            value={historyDaysLoaded}
            onChange={(e) => onSetHistoryDays(Number(e.target.value))}
            className="bg-[#161d29] text-xs font-mono-tabular text-slate-200 border border-slate-800 rounded px-1.5 py-1"
          >
            {HISTORY_DAY_OPTIONS.map((d) => (
              <option key={d} value={d}>
                {d === 365 ? '1Y' : `${d}D`}
              </option>
            ))}
            {!HISTORY_DAY_OPTIONS.includes(historyDaysLoaded) && (
              <option value={historyDaysLoaded}>{historyDaysLoaded}D</option>
            )}
          </select>

          <button
            type="button"
            aria-disabled={connection.historicalLoading}
            onClick={() => {
              if (!connection.historicalLoading) onLoadMoreHistory();
            }}
            title={`Load 30 earlier historical days (currently ${historyDaysLoaded}d loaded)`}
            className="flex items-center gap-1 px-1.5 py-1 text-xs font-medium rounded border border-slate-800 bg-[#161d29] text-slate-300"
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="font-mono-tabular">+30d</span>
          </button>

          <button
            type="button"
            aria-label="Reset chart zoom and pan"
            title="Reset chart zoom and pan"
            onClick={onResetView}
            className="p-1.5 rounded border border-slate-800 bg-[#161d29] text-slate-300"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        <span
          ref={endSentinelRef}
          aria-hidden="true"
          style={{ minInlineSize: '1px', minBlockSize: '1px', flexShrink: 0 }}
        />
      </div>

      {/* Desktop Pinned Right Controls (Never Scrolled Offscreen) */}
      <div className="hidden lg:flex items-center gap-1 pr-2.5 py-1.5 shrink-0 border-l border-slate-800/80 pl-2">
        <button
          type="button"
          aria-pressed={showRightPanel}
          aria-label="Toggle session statistics sidebar"
          title="Toggle session statistics sidebar"
          onClick={onToggleRightPanel}
          className={`p-1.5 rounded border transition-colors ${
            showRightPanel
              ? 'bg-sky-500/18 text-sky-300 border-sky-500/45'
              : 'border-slate-800 bg-[#161d29] text-slate-300 hover:bg-slate-800'
          }`}
        >
          <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          aria-label="Open chart settings and colors"
          title="Chart settings, session times, and theme colors"
          onClick={onOpenSettings}
          className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-slate-200"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden 2xl:inline">Settings</span>
        </button>
      </div>
    </header>
  );
};

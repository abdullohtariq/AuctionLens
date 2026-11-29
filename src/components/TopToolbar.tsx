import React, { useEffect, useRef } from 'react';
import {
  Activity,
  Columns,
  GitMerge,
  History,
  Maximize2,
  Play,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
} from 'lucide-react';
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
  historyDaysLoaded: number;
  onResetView: () => void;
  onOpenSettings: () => void;
  showRightPanel: boolean;
  onToggleRightPanel: () => void;
  connection: FeedConnectionState;
}

const TICK_OPTIONS = [5, 10, 25, 50, 100, 250, 500];
const BRACKET_OPTIONS = [
  { label: '5m', value: 5 },
  { label: '15m', value: 15 },
  { label: '30m', value: 30 },
  { label: '1h', value: 60 },
  { label: '2h', value: 120 },
  { label: '4h', value: 240 },
];

export const TopToolbar: React.FC<TopToolbarProps> = ({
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
  historyDaysLoaded,
  onResetView,
  onOpenSettings,
  showRightPanel,
  onToggleRightPanel,
  connection,
}) => {
  const toolbarRef = useRef<HTMLDivElement | null>(null);

  // Roving tabindex fallback when native focusgroup is unsupported
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar || 'focusGroup' in HTMLElement.prototype) return;

    const getItems = () =>
      Array.from(
        bar.querySelectorAll<HTMLElement>('button, select')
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
      // Do not hijack Up/Down inside <select> elements
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') {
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
        const delta =
          e.key === 'ArrowRight' ? (rtl ? -1 : 1) : rtl ? 1 : -1;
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

  const statusDotColor =
    connection.status === 'connected'
      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
      : connection.status === 'connecting' || connection.status === 'reconnecting'
        ? 'bg-amber-400 animate-pulse'
        : 'bg-rose-500';

  return (
    <header className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#0f141c] border-b border-slate-800/90 shrink-0 overflow-x-auto">
      {/* Brand + Live Ticker */}
      <div className="flex items-center gap-2.5 shrink-0">
        <div className="flex items-center gap-1.5">
          <div className="w-6 h-6 rounded bg-sky-500/15 border border-sky-400/40 flex items-center justify-center text-sky-400">
            <Activity className="w-3.5 h-3.5" aria-hidden="true" />
          </div>
          <span className="font-semibold text-sm tracking-tight text-slate-100 hidden sm:inline">
            AuctionLens
          </span>
        </div>

        {/* Live Price Readout */}
        <div className="flex items-center gap-2 px-2 py-0.5 rounded bg-[#161d29] border border-slate-800">
          <span
            className={`w-2 h-2 rounded-full ${statusDotColor}`}
            title={`Binance ${market.toUpperCase()} feed: ${connection.status}`}
          />
          <span className="font-mono-tabular font-semibold text-xs text-slate-100">
            {lastPrice !== null
              ? `$${lastPrice.toLocaleString('en-US', {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })}`
              : 'Loading…'}
          </span>
          {priceChangePct !== null && (
            <span
              className={`font-mono-tabular text-[11px] font-medium ${
                priceChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {priceChangePct >= 0 ? '+' : ''}
              {priceChangePct.toFixed(2)}%
            </span>
          )}
        </div>
      </div>

      {/* Main Composite Accessible Toolbar */}
      <div
        ref={toolbarRef}
        role="toolbar"
        aria-label="TPO and chart controls"
        aria-controls="tpo-chart-surface"
        {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
        className="flex items-center gap-1.5 shrink-0"
      >
        {/* Market Feed Selector: Spot vs Perpetual Futures */}
        <div
          role="group"
          aria-label="Market data feed"
          className="flex items-center bg-[#161d29] p-0.5 rounded border border-slate-800"
        >
          <button
            type="button"
            aria-pressed={market === 'spot'}
            onClick={() => onMarketChange('spot')}
            className="px-2 py-1 text-xs font-medium rounded text-slate-300 transition-colors"
            title="Binance BTC/USDT Spot Data Feed"
          >
            Spot
          </button>
          <button
            type="button"
            aria-pressed={market === 'perp'}
            onClick={() => onMarketChange('perp')}
            className="px-2 py-1 text-xs font-medium rounded text-slate-300 transition-colors"
            title="Binance BTC/USDT USD-M Perpetual Futures Feed"
          >
            Perp
          </button>
        </div>

        <span
          role="separator"
          aria-orientation="vertical"
          className="h-5 border-l border-slate-800 mx-0.5"
        />

        {/* View Mode Selector: TPO / Combined / Candles */}
        <div
          role="group"
          aria-label="Chart view mode"
          className="flex items-center bg-[#161d29] p-0.5 rounded border border-slate-800"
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
          <div role="group" aria-label="Candlestick interval" className="flex items-center">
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
          className="h-5 border-l border-slate-800 mx-0.5"
        />

        {/* Session Profile Period: Daily / Weekly / Custom */}
        <div
          role="group"
          aria-label="Session profile period"
          className="flex items-center bg-[#161d29] p-0.5 rounded border border-slate-800"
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

        {/* Bracket Duration & Price Increment */}
        <div
          role="group"
          aria-label="Bracket and tick parameters"
          className="flex items-center gap-1"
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
              TICK_OPTIONS.includes(sessionConfig.tickSize)
                ? sessionConfig.tickSize
                : 'custom'
            }
            onChange={(e) => {
              if (e.target.value === 'custom') {
                onOpenSettings();
              } else {
                onSessionConfigChange({ tickSize: Number(e.target.value) });
              }
            }}
            className="bg-[#161d29] text-xs font-mono-tabular text-slate-200 border border-slate-800 rounded px-1.5 py-1"
          >
            {TICK_OPTIONS.map((t) => (
              <option key={t} value={t}>
                ${t} Tick
              </option>
            ))}
            {!TICK_OPTIONS.includes(sessionConfig.tickSize) && (
              <option value="custom">${sessionConfig.tickSize} Tick</option>
            )}
          </select>
        </div>

        <span
          role="separator"
          aria-orientation="vertical"
          className="h-5 border-l border-slate-800 mx-0.5"
        />

        {/* Profile Structural Manipulation: Unfold, Split, Merge, Reset */}
        <div
          role="group"
          aria-label="Profile manipulation tools"
          className="flex items-center gap-1"
        >
          <button
            type="button"
            aria-pressed={unfoldLetters}
            onClick={onToggleUnfold}
            title="Unfold TPO brackets into separate chronological columns"
            className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-slate-800 bg-[#161d29] text-slate-300"
          >
            <Columns className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden xl:inline">Unfold</span>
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
            <span className="hidden xl:inline">Split</span>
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
            <span className="hidden xl:inline">Merge</span>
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
          className="h-5 border-l border-slate-800 mx-0.5"
        />

        {/* Replay, History Pagination, Reset View, Inspector & Settings */}
        <div role="group" aria-label="Replay and workspace actions" className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={replayActive}
            onClick={onToggleReplay}
            title="Toggle Historical Market Replay mode"
            className="flex items-center gap-1 px-1.5 xl:px-2 py-1 text-xs font-medium rounded border border-slate-800 bg-[#161d29] text-slate-300"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden lg:inline">Replay</span>
          </button>

          <button
            type="button"
            aria-disabled={connection.historicalLoading}
            onClick={() => {
              if (!connection.historicalLoading) onLoadMoreHistory();
            }}
            title={`Load earlier historical days (currently ${historyDaysLoaded}d loaded)`}
            className="flex items-center gap-1 px-1.5 xl:px-2 py-1 text-xs font-medium rounded border border-slate-800 bg-[#161d29] text-slate-300"
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="font-mono-tabular">+3d</span>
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

          <button
            type="button"
            aria-pressed={showRightPanel}
            aria-label="Toggle session statistics sidebar"
            title="Toggle session statistics sidebar"
            onClick={onToggleRightPanel}
            className="p-1.5 rounded border border-slate-800 bg-[#161d29] text-slate-300"
          >
            <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label="Open chart settings and colors"
            title="Chart settings, session times, and theme colors"
            onClick={onOpenSettings}
            className="flex items-center gap-1 px-1.5 xl:px-2 py-1 text-xs font-medium rounded border border-slate-700 bg-slate-800/80 text-slate-200"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden 2xl:inline">Settings</span>
          </button>
        </div>
      </div>
    </header>
  );
};

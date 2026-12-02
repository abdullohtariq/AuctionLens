import React, { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  GitMerge,
  Scissors,
  Target,
} from 'lucide-react';
import { formatInstrumentPrice } from '../core/instruments';
import type { TpoProfile } from '../core/types';

export interface SessionStatsPanelProps {
  profiles: TpoProfile[];
  selectedProfileId: string | null;
  baseAsset: string;
  tickSize: number;
  valueAreaPct: number;
  lastPrice: number | null;
  variant?: 'sidebar' | 'drawer';
  onSelectProfile: (id: string) => void;
  onSplitProfile: (profileId: string, splitBracketIndex: number) => void;
  onMergeProfiles: (firstId: string, secondId: string) => void;
}

function fmtPrice(p: number, tickSize: number): string {
  return `$${formatInstrumentPrice(p, tickSize)}`;
}

export const SessionStatsPanel: React.FC<SessionStatsPanelProps> = ({
  profiles,
  selectedProfileId,
  baseAsset,
  tickSize,
  valueAreaPct,
  lastPrice,
  variant = 'sidebar',
  onSelectProfile,
  onSplitProfile,
  onMergeProfiles,
}) => {
  const [splitIdxInput, setSplitIdxInput] = useState<number>(1);

  const wrapperClass =
    variant === 'sidebar'
      ? 'hidden lg:flex w-76 bg-[#0f141c] border-l border-slate-800/90 flex-col shrink-0 overflow-y-auto terminal-scroller text-xs'
      : 'flex w-full bg-[#0f141c] flex-col text-xs';

  if (profiles.length === 0) {
    return (
      <aside className={`${wrapperClass} p-4 justify-center items-center text-center text-slate-400`}>
        Loading {baseAsset}/USDT market profiles…
      </aside>
    );
  }

  const currentIdx = Math.max(
    0,
    selectedProfileId
      ? profiles.findIndex((p) => p.id === selectedProfileId)
      : profiles.length - 1
  );
  const safeIdx = currentIdx === -1 ? profiles.length - 1 : currentIdx;
  const profile = profiles[safeIdx];

  const prevProfile = safeIdx > 0 ? profiles[safeIdx - 1] : null;
  const nextProfile = safeIdx < profiles.length - 1 ? profiles[safeIdx + 1] : null;

  const nakedPocs = profiles
    .filter((p) => p.isNakedPOC)
    .slice()
    .reverse();

  const buyPct =
    profile.totalVolume > 0
      ? Math.round((profile.totalBuyVolume / profile.totalVolume) * 100)
      : 50;

  const clampedSplitIdx = Math.max(
    1,
    Math.min(Math.max(1, profile.brackets.length - 1), splitIdxInput)
  );

  const ibRangeVal = Math.max(0, profile.ibHigh - profile.ibLow + tickSize);

  const InnerContent = (
    <>
      {/* Selected Session Switcher Header */}
      <div className="p-3 border-b border-slate-800/90 bg-[#131923]">
        <div className="flex items-center justify-between gap-1 mb-1.5">
          <button
            type="button"
            disabled={!prevProfile}
            onClick={() => prevProfile && onSelectProfile(prevProfile.id)}
            aria-label="Previous session profile"
            className="p-1.5 rounded bg-slate-800/70 hover:bg-slate-700 disabled:opacity-30 text-slate-300"
          >
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <div className="text-center truncate px-1">
            <div className="font-semibold text-slate-100 text-[13px] truncate">
              {profile.label}
            </div>
            <div className="text-[10px] text-slate-400 font-mono-tabular">
              {profile.brackets.length} brackets · {profile.totalTpoCount} TPOs
            </div>
          </div>

          <button
            type="button"
            disabled={!nextProfile}
            onClick={() => nextProfile && onSelectProfile(nextProfile.id)}
            aria-label="Next session profile"
            className="p-1.5 rounded bg-slate-800/70 hover:bg-slate-700 disabled:opacity-30 text-slate-300"
          >
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Status Tags */}
        <div className="flex flex-wrap items-center justify-center gap-1 mt-1">
          {profile.isDeveloping ? (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              DEVELOPING
            </span>
          ) : (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-800 text-slate-300 border border-slate-700">
              {profile.dayType}
            </span>
          )}
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular font-medium border ${
              profile.rotationFactor >= 0
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                : 'bg-rose-500/10 text-rose-300 border-rose-500/25'
            }`}
            title="Steidlmayer Rotation Factor across session brackets"
          >
            RF {profile.rotationFactor >= 0 ? '+' : ''}
            {profile.rotationFactor}
          </span>
          {profile.isNakedPOC && (
            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30">
              NAKED POC
            </span>
          )}
        </div>
      </div>

      {/* Key Price Levels */}
      <div className="p-3 border-b border-slate-800/90 space-y-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
          Auction Key Levels
        </div>

        <LevelRow
          label="Session High"
          value={fmtPrice(profile.highPrice + tickSize, tickSize)}
          badge={
            profile.isPoorHigh
              ? { text: 'POOR HI', tone: 'amber' }
              : profile.upperTailTicks >= 2
                ? { text: `Sell Tail (${profile.upperTailTicks}t)`, tone: 'rose' }
                : undefined
          }
        />
        <LevelRow
          label={`VAH (${valueAreaPct}%)`}
          value={fmtPrice(profile.vahPrice + tickSize, tickSize)}
          valueClass="text-cyan-300"
        />
        <LevelRow
          label="TPO POC"
          value={fmtPrice(profile.pocPrice, tickSize)}
          valueClass="text-amber-400 font-bold"
          badge={
            profile.isNakedPOC ? { text: 'UNTESTED', tone: 'rose' } : undefined
          }
        />
        <LevelRow
          label="Volume POC"
          value={fmtPrice(profile.vpocPrice, tickSize)}
          valueClass="text-sky-300"
        />
        <LevelRow
          label={`VAL (${valueAreaPct}%)`}
          value={fmtPrice(profile.valPrice, tickSize)}
          valueClass="text-indigo-300"
        />
        <LevelRow
          label="Session Low"
          value={fmtPrice(profile.lowPrice, tickSize)}
          badge={
            profile.isPoorLow
              ? { text: 'POOR LO', tone: 'amber' }
              : profile.lowerTailTicks >= 2
                ? { text: `Buy Tail (${profile.lowerTailTicks}t)`, tone: 'emerald' }
                : undefined
          }
        />
        <div className="pt-1 mt-1 border-t border-slate-800/70 grid grid-cols-2 gap-2 font-mono-tabular">
          <div>
            <span className="text-slate-500 block text-[10px]">Open</span>
            <span className="text-slate-200">{fmtPrice(profile.openPrice, tickSize)}</span>
          </div>
          <div>
            <span className="text-slate-500 block text-[10px]">Close / Last</span>
            <span className="text-slate-200">{fmtPrice(profile.closePrice, tickSize)}</span>
          </div>
        </div>
      </div>

      {/* Initial Balance & Range Extensions */}
      <div className="p-3 border-b border-slate-800/90 space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Initial Balance (IB)
          </span>
          <span className="text-[10px] font-mono-tabular text-purple-300">
            Range: {fmtPrice(ibRangeVal, tickSize)}
          </span>
        </div>

        <LevelRow
          label="IB High"
          value={fmtPrice(profile.ibHigh + tickSize, tickSize)}
          valueClass="text-purple-300"
        />
        <LevelRow
          label="IB Low"
          value={fmtPrice(profile.ibLow, tickSize)}
          valueClass="text-purple-300"
        />
        <LevelRow
          label="Ext Up"
          value={
            profile.rangeExtensionUp > 0
              ? `+${fmtPrice(profile.rangeExtensionUp, tickSize)} (${profile.ibExtUpLetter ?? ''})`
              : 'None'
          }
          valueClass={profile.rangeExtensionUp > 0 ? 'text-emerald-400' : 'text-slate-500'}
        />
        <LevelRow
          label="Ext Down"
          value={
            profile.rangeExtensionDown > 0
              ? `-${fmtPrice(profile.rangeExtensionDown, tickSize)} (${profile.ibExtDownLetter ?? ''})`
              : 'None'
          }
          valueClass={profile.rangeExtensionDown > 0 ? 'text-rose-400' : 'text-slate-500'}
        />
      </div>

      {/* Volume Profile & Order Flow Delta */}
      <div className="p-3 border-b border-slate-800/90 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Volume & Order Flow
          </span>
          <span
            className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-slate-300 border border-slate-700"
            title="Source of price-bucketed volume data for this session"
          >
            {profile.volumeSource === 'trades'
              ? 'Exact Trades'
              : profile.volumeSource === 'hybrid'
                ? 'Trades + Klines'
                : 'Kline Taker Vol'}
          </span>
        </div>

        <div className="flex justify-between font-mono-tabular">
          <span className="text-slate-400">Total Volume</span>
          <span className="text-slate-100 font-medium">
            {profile.totalVolume.toLocaleString('en-US', {
              maximumFractionDigits: profile.totalVolume >= 1000 ? 0 : 2,
            })}{' '}
            {baseAsset}
          </span>
        </div>

        <div className="flex justify-between font-mono-tabular">
          <span className="text-slate-400">Session Delta</span>
          <span
            className={`font-semibold ${
              profile.cumulativeDelta >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {profile.cumulativeDelta >= 0 ? '+' : ''}
            {profile.cumulativeDelta.toLocaleString('en-US', {
              maximumFractionDigits: Math.abs(profile.cumulativeDelta) >= 1000 ? 0 : 2,
            })}{' '}
            {baseAsset}
          </span>
        </div>

        <div>
          <div className="flex justify-between text-[10px] font-mono-tabular text-slate-400 mb-1">
            <span className="text-emerald-400">Buy {buyPct}%</span>
            <span className="text-rose-400">Sell {100 - buyPct}%</span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-rose-500/50 overflow-hidden flex">
            <div style={{ width: `${buyPct}%` }} className="h-full bg-emerald-400" />
          </div>
        </div>
      </div>

      {/* Single Prints Section */}
      <div className="p-3 border-b border-slate-800/90 space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Single Print Zones
          </span>
          <span className="font-mono-tabular text-[11px] text-slate-400">
            {profile.singlePrintZones.length}
          </span>
        </div>

        {profile.singlePrintZones.length === 0 ? (
          <div className="text-slate-500 text-[11px]">
            No interior single prints in this profile.
          </div>
        ) : (
          <div className="space-y-1 max-h-28 overflow-y-auto terminal-scroller pr-1">
            {profile.singlePrintZones.map((sp, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between px-2 py-1 rounded bg-[#161d29] border border-slate-800 font-mono-tabular text-[11px]"
              >
                <span className="text-slate-200">
                  [{sp.letter}] {fmtPrice(sp.lowPrice, tickSize)}–
                  {fmtPrice(sp.highPrice, tickSize)}
                </span>
                <span
                  className={
                    sp.filledTime === null ? 'text-rose-400 font-semibold' : 'text-slate-500'
                  }
                >
                  {sp.filledTime === null ? 'UNFILLED' : 'Filled'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Precision Split & Merge Controls */}
      <div className="p-3 border-b border-slate-800/90 space-y-2">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Split / Merge Selected Profile
        </div>

        {profile.brackets.length >= 2 ? (
          <div className="flex items-center gap-1.5">
            <select
              aria-label="Bracket letter to split profile at"
              value={clampedSplitIdx}
              onChange={(e) => setSplitIdxInput(Number(e.target.value))}
              className="flex-1 min-w-0 bg-[#161d29] border border-slate-700 rounded px-2 py-1.5 text-slate-200 font-mono-tabular"
            >
              {profile.brackets.slice(1).map((b, i) => (
                <option key={b.openTime} value={i + 1}>
                  At [{b.letter}] ({new Date(b.openTime).toISOString().slice(11, 16)} UTC)
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onSplitProfile(profile.id, clampedSplitIdx)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 font-medium shrink-0"
            >
              <Scissors className="w-3 h-3" aria-hidden="true" />
              <span>Split</span>
            </button>
          </div>
        ) : (
          <div className="text-[11px] text-slate-500">
            Need ≥2 brackets in profile to split.
          </div>
        )}

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={!prevProfile}
            onClick={() => prevProfile && onMergeProfiles(prevProfile.id, profile.id)}
            className="flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-35 text-sky-300 border border-sky-500/30 font-medium"
          >
            <GitMerge className="w-3 h-3" aria-hidden="true" />
            <span>Merge Prev</span>
          </button>
          <button
            type="button"
            disabled={!nextProfile}
            onClick={() => nextProfile && onMergeProfiles(profile.id, nextProfile.id)}
            className="flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-35 text-sky-300 border border-sky-500/30 font-medium"
          >
            <GitMerge className="w-3 h-3" aria-hidden="true" />
            <span>Merge Next</span>
          </button>
        </div>
      </div>

      {/* Active Naked POCs Watchlist */}
      <div className="p-3 space-y-1.5">
        <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          <Target className="w-3 h-3 text-rose-400" aria-hidden="true" />
          <span>Active Naked POCs ({nakedPocs.length})</span>
        </div>

        {nakedPocs.length === 0 ? (
          <div className="text-slate-500 text-[11px]">
            All historical POCs have been tested.
          </div>
        ) : (
          <div className="space-y-1">
            {nakedPocs.slice(0, 8).map((np) => {
              const distPct =
                lastPrice && lastPrice > 0
                  ? ((np.pocPrice - lastPrice) / lastPrice) * 100
                  : null;
              return (
                <button
                  key={np.id}
                  type="button"
                  onClick={() => onSelectProfile(np.id)}
                  className="w-full flex items-center justify-between px-2 py-1.5 rounded bg-[#161d29] hover:bg-slate-800 border border-slate-800 text-left font-mono-tabular text-[11px]"
                >
                  <span className="text-slate-300 truncate max-w-[90px]">
                    {np.label}
                  </span>
                  <span className="text-rose-300 font-semibold">
                    {fmtPrice(np.pocPrice, tickSize)}
                  </span>
                  {distPct !== null && (
                    <span
                      className={`text-[10px] ${
                        distPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {distPct >= 0 ? '+' : ''}
                      {distPct.toFixed(1)}%
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </>
  );

  if (variant === 'drawer') {
    return <div className={wrapperClass}>{InnerContent}</div>;
  }

  return (
    <aside aria-label="Session statistics and auction levels" className={wrapperClass}>
      {InnerContent}
    </aside>
  );
};

const LevelRow: React.FC<{
  label: string;
  value: string;
  valueClass?: string;
  badge?: { text: string; tone: 'amber' | 'rose' | 'emerald' };
}> = ({ label, value, valueClass = 'text-slate-200', badge }) => {
  const toneClass =
    badge?.tone === 'amber'
      ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
      : badge?.tone === 'rose'
        ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
        : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';

  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="text-slate-400 truncate">{label}</span>
        {badge && (
          <span
            className={`px-1 py-0.2 rounded text-[9px] font-semibold border shrink-0 ${toneClass}`}
          >
            {badge.text}
          </span>
        )}
      </div>
      <span className={`font-mono-tabular shrink-0 ${valueClass}`}>{value}</span>
    </div>
  );
};

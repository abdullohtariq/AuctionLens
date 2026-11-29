import React from 'react';
import {
  FastForward,
  Pause,
  Play,
  Rewind,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';

export interface ReplayBarProps {
  minTimeMs: number;
  maxTimeMs: number;
  currentCutoffMs: number;
  playing: boolean;
  speedMultiplier: number;
  bracketMinutes: number;
  onTogglePlay: () => void;
  onSeek: (timestampMs: number) => void;
  onStepMinutes: (deltaMinutes: number) => void;
  onSpeedChange: (speed: number) => void;
  onExitReplay: () => void;
}

const SPEED_OPTIONS = [1, 5, 15, 30, 60];

export const ReplayBar: React.FC<ReplayBarProps> = ({
  minTimeMs,
  maxTimeMs,
  currentCutoffMs,
  playing,
  speedMultiplier,
  bracketMinutes,
  onTogglePlay,
  onSeek,
  onStepMinutes,
  onSpeedChange,
  onExitReplay,
}) => {
  const formattedTime =
    new Date(currentCutoffMs).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 bg-[#121926] border-b border-sky-500/30 text-xs shrink-0">
      <div className="flex items-center gap-2">
        <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/40 font-semibold uppercase tracking-wider text-[10px]">
          Replay
        </span>
        <span className="font-mono-tabular text-slate-200 font-medium text-[11px] sm:text-xs">
          {formattedTime}
        </span>
      </div>

      {/* Transport Controls */}
      <div className="flex items-center gap-1 flex-wrap">
        <button
          type="button"
          onClick={() => onStepMinutes(-bracketMinutes)}
          title={`Step back 1 TPO bracket (-${bracketMinutes}m)`}
          aria-label={`Step back ${bracketMinutes} minutes`}
          className="p-1.5 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-200 border border-slate-700"
        >
          <Rewind className="w-3.5 h-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onStepMinutes(-1)}
          title="Step back 1 minute"
          aria-label="Step back 1 minute"
          className="p-1.5 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-200 border border-slate-700"
        >
          <SkipBack className="w-3.5 h-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={playing ? 'Pause market replay' : 'Play market replay'}
          className="flex items-center gap-1 px-2.5 sm:px-3 py-1 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold"
        >
          {playing ? (
            <>
              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Play</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => onStepMinutes(1)}
          title="Step forward 1 minute"
          aria-label="Step forward 1 minute"
          className="p-1.5 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-200 border border-slate-700"
        >
          <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onStepMinutes(bracketMinutes)}
          title={`Step forward 1 TPO bracket (+${bracketMinutes}m)`}
          aria-label={`Step forward ${bracketMinutes} minutes`}
          className="p-1.5 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-200 border border-slate-700"
        >
          <FastForward className="w-3.5 h-3.5" aria-hidden="true" />
        </button>

        <select
          aria-label="Replay speed"
          value={speedMultiplier}
          onChange={(e) => onSpeedChange(Number(e.target.value))}
          className="bg-slate-800 text-slate-200 border border-slate-700 rounded px-1.5 py-1 font-mono-tabular text-[11px] sm:text-xs"
        >
          {SPEED_OPTIONS.map((sp) => (
            <option key={sp} value={sp}>
              {sp}m/t
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={onExitReplay}
          aria-label="Exit market replay"
          className="flex items-center gap-1 px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 font-medium sm:hidden"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Timeline Scrubber */}
      <div className="flex items-center gap-2 w-full sm:flex-1 sm:min-w-[160px] sm:max-w-md">
        <input
          type="range"
          aria-label="Replay timeline position"
          min={minTimeMs}
          max={maxTimeMs}
          step={60_000}
          value={Math.min(maxTimeMs, Math.max(minTimeMs, currentCutoffMs))}
          onChange={(e) => onSeek(Number(e.target.value))}
          className="w-full cursor-pointer"
        />
      </div>

      <button
        type="button"
        onClick={onExitReplay}
        className="hidden sm:flex items-center gap-1 px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 font-medium"
      >
        <X className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Exit to Live</span>
      </button>
    </div>
  );
};

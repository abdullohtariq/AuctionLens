import React, { useEffect, useId, useRef } from 'react';
import { Trash2, X } from 'lucide-react';
import { THEME_PRESETS } from '../core/themes';
import type {
  ChartDisplaySettings,
  ChartThemeColors,
  SessionConfig,
} from '../core/types';

export interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  sessionConfig: SessionConfig;
  onSessionConfigChange: (patch: Partial<SessionConfig>) => void;
  display: ChartDisplaySettings;
  onDisplayChange: (patch: Partial<ChartDisplaySettings>) => void;
  colors: ChartThemeColors;
  onColorsChange: (next: ChartThemeColors) => void;
  onClearCache: () => void;
}

const SESSION_OPEN_PRESETS = [
  { label: '00:00 UTC (Crypto Daily)', hour: 0, minute: 0 },
  { label: '13:30 UTC (CME / NY RTH)', hour: 13, minute: 30 },
  { label: '08:00 UTC (London Open)', hour: 8, minute: 0 },
  { label: '01:00 UTC (Tokyo / Asia)', hour: 1, minute: 0 },
];

export const SettingsDialog: React.FC<SettingsDialogProps> = ({
  open,
  onClose,
  sessionConfig,
  onSessionConfigChange,
  display,
  onDisplayChange,
  colors,
  onColorsChange,
  onClearCache,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleNativeClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleNativeClose);

    let cleanupFallback: (() => void) | null = null;
    if (
      typeof HTMLDialogElement !== 'undefined' &&
      !('closedBy' in HTMLDialogElement.prototype)
    ) {
      const outside = (e: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        );
      };
      let pressedOutside = false;
      const onDown = (e: PointerEvent) => {
        pressedOutside = e.target === dialog && outside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && e.target === dialog && outside(e)) {
          dialog.close();
        }
        pressedOutside = false;
      };
      dialog.addEventListener('pointerdown', onDown);
      dialog.addEventListener('pointerup', onUp);
      cleanupFallback = () => {
        dialog.removeEventListener('pointerdown', onDown);
        dialog.removeEventListener('pointerup', onUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleNativeClose);
      cleanupFallback?.();
    };
  }, [onClose]);

  const timeString = `${String(sessionConfig.openHourUTC).padStart(2, '0')}:${String(
    sessionConfig.openMinuteUTC
  ).padStart(2, '0')}`;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="m-auto w-[calc(100vw-1rem)] sm:w-full max-w-2xl rounded-lg bg-[#0f141c] text-slate-100 border border-slate-700 shadow-2xl p-0 open:flex open:flex-col max-h-[90dvh]"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 sm:px-5 py-3 border-b border-slate-800 bg-[#131923] shrink-0">
        <h1 id={titleId} className="text-xs sm:text-sm font-semibold text-slate-100">
          Chart, TPO Auction & Theme Settings
        </h1>
        <form method="dialog">
          <button
            type="submit"
            value="close"
            {...({ autofocus: '' } as Record<string, string>)}
            aria-label="Close settings dialog"
            className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </form>
      </div>

      {/* Scrollable Body */}
      <div className="p-3.5 sm:p-5 overflow-y-auto terminal-scroller space-y-5 sm:space-y-6 text-xs">
        {/* Section 1: Session & Auction Calculation */}
        <section className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-sky-400">
            Session & TPO Parameters
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-slate-300 font-medium">
                Session Opening Time (UTC)
              </span>
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <input
                  type="time"
                  value={timeString}
                  onChange={(e) => {
                    const [hh, mm] = e.target.value.split(':').map(Number);
                    if (!Number.isNaN(hh) && !Number.isNaN(mm)) {
                      onSessionConfigChange({
                        openHourUTC: hh,
                        openMinuteUTC: mm,
                      });
                    }
                  }}
                  className="bg-[#161d29] border border-slate-700 rounded px-2.5 py-1.5 font-mono-tabular text-slate-100"
                />
                <select
                  aria-label="Session open preset"
                  value=""
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    const p = SESSION_OPEN_PRESETS[idx];
                    if (p) {
                      onSessionConfigChange({
                        openHourUTC: p.hour,
                        openMinuteUTC: p.minute,
                      });
                    }
                  }}
                  className="flex-1 min-w-[140px] bg-[#161d29] border border-slate-700 rounded px-2 py-1.5 text-slate-300"
                >
                  <option value="" disabled>
                    Session Presets…
                  </option>
                  {SESSION_OPEN_PRESETS.map((p, idx) => (
                    <option key={p.label} value={idx}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            </label>

            <label className="block space-y-1">
              <span className="text-slate-300 font-medium">
                Custom Session Duration (Minutes)
              </span>
              <input
                type="number"
                min={30}
                max={10080}
                step={30}
                value={sessionConfig.customDurationMinutes}
                onChange={(e) => {
                  const val = Math.max(30, Number(e.target.value) || 480);
                  onSessionConfigChange({ customDurationMinutes: val });
                }}
                className="w-full bg-[#161d29] border border-slate-700 rounded px-2.5 py-1.5 font-mono-tabular text-slate-100"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-slate-300 font-medium">
                Price Increment / Tick Size (USD)
              </span>
              <input
                type="number"
                min={0.000000001}
                max={10000}
                step="any"
                value={sessionConfig.tickSize}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val) && val > 0) {
                    onSessionConfigChange({ tickSize: val });
                  }
                }}
                className="w-full bg-[#161d29] border border-slate-700 rounded px-2.5 py-1.5 font-mono-tabular text-slate-100"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-slate-300 font-medium">
                Value Area Percentage ({sessionConfig.valueAreaPct}%)
              </span>
              <input
                type="range"
                min={50}
                max={95}
                step={1}
                value={sessionConfig.valueAreaPct}
                onChange={(e) =>
                  onSessionConfigChange({ valueAreaPct: Number(e.target.value) })
                }
                className="w-full mt-2"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-slate-300 font-medium">
                Initial Balance Brackets (First N Periods)
              </span>
              <input
                type="number"
                min={1}
                max={12}
                step={1}
                value={sessionConfig.ibBrackets}
                onChange={(e) =>
                  onSessionConfigChange({
                    ibBrackets: Math.max(1, Math.min(12, Number(e.target.value) || 2)),
                  })
                }
                className="w-full bg-[#161d29] border border-slate-700 rounded px-2.5 py-1.5 font-mono-tabular text-slate-100"
              />
            </label>
          </div>
        </section>

        {/* Section 2: Chart Overlays & Structural Visibility */}
        <section className="space-y-3 pt-4 border-t border-slate-800">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-sky-400">
            Structural Layers & Overlays
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <CheckboxOption
              label="Trade Volume Profile"
              checked={display.showVolumeProfile}
              onChange={(v) => onDisplayChange({ showVolumeProfile: v })}
            />
            <CheckboxOption
              label="Buy/Sell Delta Split"
              checked={display.showDeltaColoring}
              onChange={(v) => onDisplayChange({ showDeltaColoring: v })}
            />
            <CheckboxOption
              label="Point of Control (POC)"
              checked={display.showPOC}
              onChange={(v) => onDisplayChange({ showPOC: v })}
            />
            <CheckboxOption
              label="Naked POC Rays"
              checked={display.showNakedPOC}
              onChange={(v) => onDisplayChange({ showNakedPOC: v })}
            />
            <CheckboxOption
              label="VAH & VAL Lines"
              checked={display.showValueAreaLines}
              onChange={(v) => onDisplayChange({ showValueAreaLines: v })}
            />
            <CheckboxOption
              label="Initial Balance Rail"
              checked={display.showInitialBalance}
              onChange={(v) => onDisplayChange({ showInitialBalance: v })}
            />
            <CheckboxOption
              label="Single Print Zones"
              checked={display.showSinglePrints}
              onChange={(v) => onDisplayChange({ showSinglePrints: v })}
            />
            <CheckboxOption
              label="Poor High / Poor Low"
              checked={display.showPoorHighLow}
              onChange={(v) => onDisplayChange({ showPoorHighLow: v })}
            />
            <CheckboxOption
              label="Developing POC Line"
              checked={display.showDevelopingPOC}
              onChange={(v) => onDisplayChange({ showDevelopingPOC: v })}
            />
            <CheckboxOption
              label="Period Heatmap Colors"
              checked={display.showPeriodColors}
              onChange={(v) => onDisplayChange({ showPeriodColors: v })}
            />
            <CheckboxOption
              label="Unfold Letter Columns"
              checked={display.unfoldLetters}
              onChange={(v) => onDisplayChange({ unfoldLetters: v })}
            />
            <CheckboxOption
              label="Background Grid"
              checked={display.showGrid}
              onChange={(v) => onDisplayChange({ showGrid: v })}
            />
          </div>
        </section>

        {/* Section 3: Theme Presets & Color Customization */}
        <section className="space-y-3 pt-4 border-t border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-sky-400">
              Color Theme & Palette
            </h2>
            <div className="flex flex-wrap items-center gap-1.5">
              {THEME_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onColorsChange({ ...preset.colors })}
                  className="px-2.5 py-1 rounded bg-[#161d29] hover:bg-slate-800 border border-slate-700 text-slate-200 font-medium"
                >
                  {preset.name}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <ColorField
              label="Canvas BG"
              value={colors.background}
              onChange={(v) => onColorsChange({ ...colors, background: v })}
            />
            <ColorField
              label="VA TPO Letters"
              value={colors.tpoValueArea}
              onChange={(v) => onColorsChange({ ...colors, tpoValueArea: v })}
            />
            <ColorField
              label="Out-of-VA TPO"
              value={colors.tpoOutValueArea}
              onChange={(v) => onColorsChange({ ...colors, tpoOutValueArea: v })}
            />
            <ColorField
              label="POC Level"
              value={colors.pocLine}
              onChange={(v) => onColorsChange({ ...colors, pocLine: v })}
            />
            <ColorField
              label="Naked POC"
              value={colors.nakedPocLine}
              onChange={(v) => onColorsChange({ ...colors, nakedPocLine: v })}
            />
            <ColorField
              label="VAH Line"
              value={colors.vahLine}
              onChange={(v) => onColorsChange({ ...colors, vahLine: v })}
            />
            <ColorField
              label="VAL Line"
              value={colors.valLine}
              onChange={(v) => onColorsChange({ ...colors, valLine: v })}
            />
            <ColorField
              label="Initial Balance"
              value={colors.ibBar}
              onChange={(v) => onColorsChange({ ...colors, ibBar: v })}
            />
            <ColorField
              label="Developing POC"
              value={colors.developingPocLine}
              onChange={(v) => onColorsChange({ ...colors, developingPocLine: v })}
            />
            <ColorField
              label="Bull Candle"
              value={colors.candleUp}
              onChange={(v) => onColorsChange({ ...colors, candleUp: v })}
            />
            <ColorField
              label="Bear Candle"
              value={colors.candleDown}
              onChange={(v) => onColorsChange({ ...colors, candleDown: v })}
            />
          </div>
        </section>

        {/* Section 4: Local Storage / IndexedDB Cache */}
        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-800">
          <div>
            <div className="font-medium text-slate-200">Local IndexedDB Market Cache</div>
            <div className="text-slate-400 text-[11px]">
              Stores historical klines and aggregated trades locally for instant reloads and reduced API weight.
            </div>
          </div>
          <button
            type="button"
            onClick={onClearCache}
            className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 font-medium shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Purge Cache</span>
          </button>
        </section>
      </div>

      {/* Footer */}
      <div className="flex justify-end px-4 sm:px-5 py-3 border-t border-slate-800 bg-[#131923] shrink-0">
        <form method="dialog">
          <button
            type="submit"
            value="done"
            className="px-4 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs"
          >
            Done
          </button>
        </form>
      </div>
    </dialog>
  );
};

const CheckboxOption: React.FC<{
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <label className="flex items-center gap-2 px-2.5 py-2 rounded bg-[#161d29] border border-slate-800 cursor-pointer has-[:checked]:border-sky-500/50 has-[:checked]:bg-sky-500/10">
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="rounded border-slate-600"
    />
    <span className="text-slate-200 select-none">{label}</span>
  </label>
);

const ColorField: React.FC<{
  label: string;
  value: string;
  onChange: (val: string) => void;
}> = ({ label, value, onChange }) => (
  <label className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#161d29] border border-slate-800">
    <span className="text-slate-300 truncate">{label}</span>
    <input
      type="color"
      value={value.startsWith('#') ? value : '#38bdf8'}
      onChange={(e) => onChange(e.target.value)}
      className="w-6 h-6 rounded cursor-pointer bg-transparent border-0 p-0 shrink-0"
    />
  </label>
);

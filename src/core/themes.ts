import type { ChartDisplaySettings, ChartThemeColors } from './types';

export interface ThemePreset {
  id: string;
  name: string;
  colors: ChartThemeColors;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'sierra-midnight',
    name: 'Sierra Midnight',
    colors: {
      background: '#090c10',
      grid: '#141b24',
      text: '#e2e8f0',
      textMuted: '#64748b',
      tpoValueArea: '#38bdf8',
      tpoOutValueArea: '#475569',
      pocLine: '#f59e0b',
      nakedPocLine: '#fb7185',
      vahLine: '#22d3ee',
      valLine: '#818cf8',
      ibBar: '#a855f7',
      singlePrintFill: 'rgba(244, 63, 94, 0.14)',
      poorExtremeLine: '#eab308',
      developingPocLine: '#fde047',
      volumeVaBar: 'rgba(56, 189, 248, 0.42)',
      volumeOutBar: 'rgba(100, 116, 139, 0.28)',
      volumeBuyDelta: 'rgba(16, 185, 129, 0.62)',
      volumeSellDelta: 'rgba(239, 68, 68, 0.62)',
      candleUp: '#10b981',
      candleDown: '#ef4444',
      openMarker: '#22c55e',
      closeMarker: '#f97316',
    },
  },
  {
    id: 'cbot-classic',
    name: 'CBOT Pit Amber',
    colors: {
      background: '#0a0a0c',
      grid: '#18181b',
      text: '#f4f4f5',
      textMuted: '#71717a',
      tpoValueArea: '#fbbf24',
      tpoOutValueArea: '#52525b',
      pocLine: '#ef4444',
      nakedPocLine: '#ec4899',
      vahLine: '#34d399',
      valLine: '#60a5fa',
      ibBar: '#f59e0b',
      singlePrintFill: 'rgba(251, 191, 36, 0.13)',
      poorExtremeLine: '#38bdf8',
      developingPocLine: '#fb923c',
      volumeVaBar: 'rgba(251, 191, 36, 0.36)',
      volumeOutBar: 'rgba(82, 82, 91, 0.30)',
      volumeBuyDelta: 'rgba(34, 197, 94, 0.60)',
      volumeSellDelta: 'rgba(244, 63, 94, 0.60)',
      candleUp: '#22c55e',
      candleDown: '#f43f5e',
      openMarker: '#4ade80',
      closeMarker: '#38bdf8',
    },
  },
  {
    id: 'matrix-emerald',
    name: 'Orderflow Emerald',
    colors: {
      background: '#060d0b',
      grid: '#0f1f1b',
      text: '#ecfdf5',
      textMuted: '#52796f',
      tpoValueArea: '#2dd4bf',
      tpoOutValueArea: '#335c53',
      pocLine: '#facc15',
      nakedPocLine: '#f472b6',
      vahLine: '#38bdf8',
      valLine: '#38bdf8',
      ibBar: '#34d399',
      singlePrintFill: 'rgba(45, 212, 191, 0.13)',
      poorExtremeLine: '#fb923c',
      developingPocLine: '#fde047',
      volumeVaBar: 'rgba(45, 212, 191, 0.38)',
      volumeOutBar: 'rgba(51, 92, 83, 0.30)',
      volumeBuyDelta: 'rgba(52, 211, 153, 0.65)',
      volumeSellDelta: 'rgba(251, 113, 133, 0.65)',
      candleUp: '#34d399',
      candleDown: '#fb7185',
      openMarker: '#fde047',
      closeMarker: '#fb923c',
    },
  },
];

export const DEFAULT_DISPLAY_SETTINGS: ChartDisplaySettings = {
  showVolumeProfile: true,
  showDeltaColoring: true,
  showPOC: true,
  showNakedPOC: true,
  showValueAreaLines: true,
  showInitialBalance: true,
  showSinglePrints: true,
  showPoorHighLow: true,
  showDevelopingPOC: true,
  showPeriodColors: false,
  unfoldLetters: false,
  showGrid: true,
};

const PERIOD_PALETTE = [
  '#38bdf8', '#60a5fa', '#818cf8', '#a78bfa', '#c084fc', '#e879f9',
  '#f472b6', '#fb7185', '#f87171', '#fb923c', '#fbbf24', '#facc15',
  '#a3e635', '#4ade80', '#34d399', '#2dd4bf', '#22d3ee', '#0ea5e9',
];

export function getPeriodColor(bracketIndex: number): string {
  return PERIOD_PALETTE[Math.abs(bracketIndex) % PERIOD_PALETTE.length];
}

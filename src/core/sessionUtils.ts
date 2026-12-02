import type { SessionConfig } from './types';

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
const MS_PER_WEEK = 7 * MS_PER_DAY;
// 1970-01-05T00:00:00Z is the first Monday after Unix epoch
const MONDAY_EPOCH_OFFSET_MS = 4 * MS_PER_DAY;

/**
 * Converts a 0-based bracket index to standard Market Profile TPO letters:
 * 0..25  -> 'A'..'Z'
 * 26..51 -> 'a'..'z'
 * 52+    -> 'AA', 'AB', ...
 */
export function indexToTpoLetter(index: number): string {
  if (index < 0) return '?';
  if (index < 26) {
    return String.fromCharCode(65 + index);
  }
  if (index < 52) {
    return String.fromCharCode(97 + (index - 26));
  }
  const extra = index - 52;
  const first = Math.floor(extra / 26);
  const second = extra % 26;
  return String.fromCharCode(65 + (first % 26)) + String.fromCharCode(65 + second);
}

export interface SessionWindow {
  id: string;
  startTime: number;
  endTime: number;
  label: string;
}

/**
 * Computes deterministic UTC-anchored session start/end timestamps for any trade/bar timestamp.
 */
export function getSessionWindow(timestampMs: number, config: SessionConfig): SessionWindow {
  const openOffsetMs =
    (config.openHourUTC * 60 + config.openMinuteUTC) * MS_PER_MINUTE;

  if (config.mode === 'weekly') {
    const anchor = MONDAY_EPOCH_OFFSET_MS + openOffsetMs;
    const weekIndex = Math.floor((timestampMs - anchor) / MS_PER_WEEK);
    const startTime = anchor + weekIndex * MS_PER_WEEK;
    const endTime = startTime + MS_PER_WEEK;
    return {
      id: `weekly-${startTime}`,
      startTime,
      endTime,
      label: formatSessionLabel(startTime, config),
    };
  }

  if (config.mode === 'custom') {
    const durationMs = Math.max(15, config.customDurationMinutes) * MS_PER_MINUTE;
    const anchor = openOffsetMs;
    const slotIndex = Math.floor((timestampMs - anchor) / durationMs);
    const startTime = anchor + slotIndex * durationMs;
    const endTime = startTime + durationMs;
    return {
      id: `custom-${durationMs}-${startTime}`,
      startTime,
      endTime,
      label: formatSessionLabel(startTime, config),
    };
  }

  // Default: 'daily'
  const dayIndex = Math.floor((timestampMs - openOffsetMs) / MS_PER_DAY);
  const startTime = openOffsetMs + dayIndex * MS_PER_DAY;
  const endTime = startTime + MS_PER_DAY;
  return {
    id: `daily-${startTime}`,
    startTime,
    endTime,
    label: formatSessionLabel(startTime, config),
  };
}

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export function formatSessionLabel(startTimeMs: number, config: SessionConfig): string {
  const d = new Date(startTimeMs);
  const month = SHORT_MONTHS[d.getUTCMonth()];
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');

  if (config.mode === 'weekly') {
    return `Wk ${month} ${day}`;
  }
  if (config.mode === 'custom') {
    const hrs = (config.customDurationMinutes / 60).toFixed(
      config.customDurationMinutes % 60 === 0 ? 0 : 1
    );
    return `${month} ${day} ${hh}:${mm} (${hrs}h)`;
  }
  if (config.openHourUTC !== 0 || config.openMinuteUTC !== 0) {
    return `${month} ${day} ${hh}:${mm}`;
  }
  return `${month} ${day}`;
}

export function priceToTickIndex(price: number, tickSize: number): number {
  return Math.floor(price / tickSize + 1e-7);
}

export function tickIndexToPrice(tickIndex: number, tickSize: number): number {
  // Support everything from $500 BTC ticks down to 1e-8 meme-coin ticks without float drift
  return Number((tickIndex * tickSize).toPrecision(12));
}

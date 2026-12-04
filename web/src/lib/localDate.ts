/**
 * Local calendar-date helpers shared by the game streak and activity storage.
 *
 * The streak is a property of the player's local calendar, not of UTC.  These
 * functions deliberately use the device's local getters (`getFullYear`,
 * `getMonth`, `getDate`) and never `toISOString().slice(0, 10)`, which would
 * shift the day near midnight for most time zones.
 */

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export interface LocalDateParts {
  year: number;
  month: number;
  day: number;
}

export function localDateKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

export function localDateKeyFromIso(value: string): string | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return localDateKey(date);
}

export function parseDateKey(key: string): LocalDateParts | null {
  const match = DATE_KEY_PATTERN.exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function isValidDateKey(key: string): boolean {
  return parseDateKey(key) !== null;
}

/** Stable integer for a civil date, independent of the device time zone. */
export function dayNumber(key: string): number | null {
  const parts = parseDateKey(key);
  if (!parts) return null;
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / MS_PER_DAY);
}

export function addDays(key: string, delta: number): string | null {
  const value = dayNumber(key);
  if (value === null) return null;
  const shifted = new Date((value + Math.trunc(delta)) * MS_PER_DAY);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(
    2,
    "0",
  )}-${String(shifted.getUTCDate()).padStart(2, "0")}`;
}

export function daysBetween(from: string, to: string): number | null {
  const left = dayNumber(from);
  const right = dayNumber(to);
  if (left === null || right === null) return null;
  return right - left;
}

export function millisecondsUntilNextLocalMidnight(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
  return Math.max(1_000, next.getTime() - now.getTime());
}

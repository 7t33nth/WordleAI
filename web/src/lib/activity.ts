/**
 * Pure game-streak logic.
 *
 * A day counts when at least one guess was accepted by the game core.  Wins,
 * losses, language, word length, mode and hints do not matter: the streak only
 * measures regular play.  Activity days are stored as local `YYYY-MM-DD` keys.
 */

import type { GameRecord } from "../types";
import { dayNumber, isValidDateKey, localDateKey, localDateKeyFromIso } from "./localDate";

export interface GameStreak {
  current: number;
  max: number;
}

export function normalizeActivityDays(days: Iterable<string>): string[] {
  const unique = new Set<string>();
  for (const day of days) {
    if (isValidDateKey(day)) unique.add(day);
  }
  return [...unique].sort();
}

/** Idempotently add one local day; the same date can never count twice. */
export function addActivityDay(days: readonly string[], day: string): string[] {
  if (!isValidDateKey(day) || days.includes(day)) return [...days];
  return normalizeActivityDays([...days, day]);
}

export function mergeActivityDays(
  left: Iterable<string>,
  right: Iterable<string>,
): string[] {
  return normalizeActivityDays([...left, ...right]);
}

export function deriveActivityDaysFromGames(games: readonly GameRecord[]): string[] {
  const days: string[] = [];
  for (const game of games) {
    const day = localDateKeyFromIso(game.finishedAt);
    if (day) days.push(day);
  }
  return normalizeActivityDays(days);
}

/**
 * Returns the historical days that should initialise an empty activity store,
 * or null when the store already has history.
 *
 * Historical seeding runs once, when a pre-streak database is opened for the
 * first time.  Once any activity day exists it is authoritative: completed
 * games must not be re-derived on later launches because the local date of an
 * old game can change when the device time zone changes.
 */
export function activitySeedDays(
  existingDays: readonly string[],
  games: readonly GameRecord[],
): string[] | null {
  if (existingDays.length > 0) return null;
  const derived = deriveActivityDaysFromGames(games);
  return derived.length > 0 ? derived : null;
}

/**
 * Current streak counts back from today (or yesterday if today is still
 * unplayed).  A gap of two or more days resets it.  The historical maximum
 * always describes the longest run of consecutive activity days.
 */
export function computeGameStreak(
  activityDays: readonly string[],
  todayKey: string = localDateKey(),
): GameStreak {
  const days = normalizeActivityDays(activityDays);
  if (days.length === 0) return { current: 0, max: 0 };

  let run = 1;
  let max = 1;
  let previous = dayNumber(days[0]);
  for (let index = 1; index < days.length; index += 1) {
    const value = dayNumber(days[index]);
    if (previous !== null && value !== null && value === previous + 1) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > max) max = run;
    previous = value;
  }

  const last = dayNumber(days[days.length - 1]);
  const today = dayNumber(todayKey);
  const gap = last === null || today === null ? null : today - last;
  const current = gap === 0 || gap === 1 ? run : 0;
  return { current, max };
}

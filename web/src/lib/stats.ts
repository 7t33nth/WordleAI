import type { GameRecord, Locale } from "../types";

export interface StatsFilter {
  kind: "all" | "infinite" | "daily";
  language: string;
  length: string;
  mode: string;
}

export const EMPTY_FILTER: StatsFilter = {
  kind: "all",
  language: "all",
  length: "all",
  mode: "all",
};

export function filterGames(games: GameRecord[], filter: StatsFilter): GameRecord[] {
  return games.filter((game) => {
    if (filter.kind !== "all" && game.kind !== filter.kind) return false;
    if (filter.language !== "all" && game.language !== filter.language) return false;
    if (filter.length !== "all" && String(game.length) !== filter.length) return false;
    if (filter.mode !== "all" && game.mode !== filter.mode) return false;
    return true;
  });
}

export interface Stats {
  total: number;
  wins: number;
  winRate: number;
  avgAttempts: number;
  distribution: number[];
  currentStreak: number;
  maxStreak: number;
  assisted: number;
}

function chronological(games: GameRecord[]): GameRecord[] {
  return [...games].sort((a, b) => {
    const left = a.kind === "daily" && a.dailyDate ? a.dailyDate : a.finishedAt;
    const right = b.kind === "daily" && b.dailyDate ? b.dailyDate : b.finishedAt;
    return left.localeCompare(right);
  });
}

export function computeStats(games: GameRecord[]): Stats {
  const ordered = chronological(games);
  const total = ordered.length;
  const wins = ordered.filter((game) => game.won).length;
  const wonGames = ordered.filter((game) => game.won);
  const maxTries = Math.max(6, ...ordered.map((game) => game.maxAttempts));
  const distribution = Array.from({ length: maxTries }, () => 0);
  for (const game of wonGames) {
    const index = Math.min(game.attempts, maxTries) - 1;
    if (index >= 0) distribution[index] += 1;
  }

  let currentStreak = 0;
  let maxStreak = 0;
  for (const game of ordered) {
    if (game.won) {
      currentStreak += 1;
      maxStreak = Math.max(maxStreak, currentStreak);
    } else {
      currentStreak = 0;
    }
  }

  return {
    total,
    wins,
    winRate: total === 0 ? 0 : (wins / total) * 100,
    avgAttempts:
      wonGames.length === 0
        ? 0
        : wonGames.reduce((sum, game) => sum + game.attempts, 0) / wonGames.length,
    distribution,
    currentStreak,
    maxStreak,
    assisted: ordered.filter((game) => game.assisted).length,
  };
}

export interface DailyStreak {
  current: number;
  max: number;
}

function dayNumber(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(time)) return null;
  return Math.floor(time / 86_400_000);
}

export function computeDailyStreak(
  games: GameRecord[],
  options: { language?: string; today?: Date } = {},
): DailyStreak {
  const byDate = new Map<string, boolean>();
  for (const game of games) {
    if (game.kind !== "daily" || !game.dailyDate) continue;
    if (options.language && game.language !== options.language) continue;
    if (dayNumber(game.dailyDate) === null) continue;
    byDate.set(game.dailyDate, (byDate.get(game.dailyDate) ?? false) || game.won);
  }
  const dates = [...byDate.keys()].sort();
  if (dates.length === 0) return { current: 0, max: 0 };

  let run = 0;
  let max = 0;
  let trailing = 0;
  let previousDay: number | null = null;
  for (const date of dates) {
    const day = dayNumber(date)!;
    const won = byDate.get(date) === true;
    if (!won) {
      run = 0;
      trailing = 0;
    } else {
      run = previousDay !== null && day === previousDay + 1 ? run + 1 : 1;
      trailing = run;
      max = Math.max(max, run);
    }
    previousDay = day;
  }

  const lastDay = dayNumber(dates[dates.length - 1])!;
  const today = options.today ?? new Date();
  const todayDay = Math.floor(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) / 86_400_000,
  );
  const gap = todayDay - lastDay;
  const current = gap === 0 || gap === 1 ? trailing : 0;
  return { current, max };
}

export interface DailyLanguageStats {
  language: string;
  total: number;
  wins: number;
  currentStreak: number;
  maxStreak: number;
}

export function dailyStatsByLanguage(
  games: GameRecord[],
  today?: Date,
): DailyLanguageStats[] {
  const languages = [
    ...new Set(games.filter((game) => game.kind === "daily").map((game) => game.language)),
  ].sort();
  return languages.map((language) => {
    const daily = games.filter((game) => game.kind === "daily" && game.language === language);
    const stats = computeStats(daily);
    const streak = computeDailyStreak(daily, { language, today });
    return {
      language,
      total: stats.total,
      wins: stats.wins,
      currentStreak: streak.current,
      maxStreak: streak.max,
    };
  });
}

export function availableLanguages(games: GameRecord[]): string[] {
  return [...new Set(games.map((game) => game.language))].sort();
}

export function availableLengths(games: GameRecord[]): number[] {
  return [...new Set(games.map((game) => game.length))].sort((a, b) => a - b);
}

export function availableModes(games: GameRecord[]): string[] {
  return [...new Set(games.map((game) => game.mode))].sort();
}

export function emojiGrid(record: GameRecord): string {
  const symbols: Record<string, string> = { "0": "⬜", "1": "🟨", "2": "🟩" };
  return record.guesses
    .map((guess) => [...guess.pattern].map((signal) => symbols[signal] ?? "⬜").join(""))
    .join("\n");
}

export function shareText(record: GameRecord, locale: Locale): string {
  const header =
    record.kind === "daily" && record.dailyDate
      ? `WordleAI Daily ${record.dailyDate} ${record.won ? `${record.attempts}/${record.maxAttempts}` : "X"}`
      : `WordleAI ${record.won ? `${record.attempts}/${record.maxAttempts}` : "X"}`;
  const assisted = record.assisted ? (locale === "ru" ? " (assisted)" : " (assisted)") : "";
  return `${header}${assisted}\n${emojiGrid(record)}`;
}

export function formatDate(iso: string, locale: Locale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function formatDailyDate(value: string, locale: Locale): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

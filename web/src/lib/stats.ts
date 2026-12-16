import type { GameRecord, Locale } from "../types";

export interface StatsFilter {
  language: string;
  length: string;
  mode: string;
  assistanceType: string;
}

export const EMPTY_FILTER: StatsFilter = {
  language: "all",
  length: "all",
  mode: "all",
  assistanceType: "all",
};

export function filterGames(games: GameRecord[], filter: StatsFilter): GameRecord[] {
  return games.filter((game) => {
    if (filter.language !== "all" && game.language !== filter.language) return false;
    if (filter.length !== "all" && String(game.length) !== filter.length) return false;
    if (filter.mode !== "all" && game.mode !== filter.mode) return false;
    if (filter.assistanceType !== "all") {
      const assistanceType = getAssistanceType(game);
      if (assistanceType !== filter.assistanceType) return false;
    }
    return true;
  });
}

export function getAssistanceType(game: GameRecord): "self" | "hint" | "ai" | "unknown" {
  // If aiPlayed field is not present, treat as unknown
  if (game.aiPlayed === undefined) {
    return "unknown";
  }
  
  // If aiPlayed is true, it's AI played
  if (game.aiPlayed) {
    return "ai";
  }
  
  // If assisted is true and aiPlayed is false, it's with hint
  if (game.assisted) {
    return "hint";
  }
  
  // Otherwise, it's self-played
  return "self";
}

export interface Stats {
  total: number;
  wins: number;
  winRate: number;
  avgAttempts: number;
  distribution: number[];
  assisted: number;
  self: number;
  withHint: number;
  aiPlayed: number;
  unknown: number;
}

function chronological(games: GameRecord[]): GameRecord[] {
  return [...games].sort((a, b) => a.finishedAt.localeCompare(b.finishedAt));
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

  // Count by assistance type
  const self = ordered.filter((game) => getAssistanceType(game) === "self").length;
  const withHint = ordered.filter((game) => getAssistanceType(game) === "hint").length;
  const aiPlayed = ordered.filter((game) => getAssistanceType(game) === "ai").length;
  const unknown = ordered.filter((game) => getAssistanceType(game) === "unknown").length;

  return {
    total,
    wins,
    winRate: total === 0 ? 0 : (wins / total) * 100,
    avgAttempts:
      wonGames.length === 0
        ? 0
        : wonGames.reduce((sum, game) => sum + game.attempts, 0) / wonGames.length,
    distribution,
    assisted: ordered.filter((game) => game.assisted).length,
    self,
    withHint,
    aiPlayed,
    unknown,
  };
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
  const header = `WordleAI ${record.won ? `${record.attempts}/${record.maxAttempts}` : "X"}`;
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

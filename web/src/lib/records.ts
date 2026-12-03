import type { GameRecord, GameState, Guess } from "../types";

export const EXPORT_VERSION = 1;

export function recordFromState(state: GameState): GameRecord | null {
  if (state.status === "in_progress") return null;
  return {
    id: state.session_id,
    kind: state.kind,
    config: state.config.name,
    language: state.config.language,
    length: state.config.word_length,
    mode: state.config.mode,
    won: state.status === "won",
    attempts: state.attempts_used,
    maxAttempts: state.config.max_attempts,
    assisted: state.assisted,
    answer: state.answer ?? "",
    guesses: state.guesses,
    finishedAt: state.updated_at ?? state.created_at ?? new Date().toISOString(),
    dailyDate: state.daily_date,
  };
}

function isGuess(value: unknown): value is Guess {
  if (!value || typeof value !== "object") return false;
  const guess = value as Partial<Guess>;
  return (
    typeof guess.word === "string" &&
    typeof guess.pattern === "string" &&
    Array.isArray(guess.signals) &&
    guess.signals.every((signal) => signal === 0 || signal === 1 || signal === 2)
  );
}

export function isGameRecord(value: unknown): value is GameRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<GameRecord>;
  return (
    typeof record.id === "string" &&
    (record.kind === "infinite" || record.kind === "daily") &&
    typeof record.config === "string" &&
    typeof record.language === "string" &&
    typeof record.length === "number" &&
    typeof record.mode === "string" &&
    typeof record.won === "boolean" &&
    typeof record.attempts === "number" &&
    typeof record.maxAttempts === "number" &&
    typeof record.assisted === "boolean" &&
    typeof record.answer === "string" &&
    Array.isArray(record.guesses) &&
    record.guesses.every(isGuess) &&
    typeof record.finishedAt === "string" &&
    (record.dailyDate === null || typeof record.dailyDate === "string")
  );
}

export interface ExportPayload {
  app: "WordleAI";
  version: number;
  exportedAt: string;
  games: GameRecord[];
}

export function buildExport(games: GameRecord[]): ExportPayload {
  return {
    app: "WordleAI",
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    games,
  };
}

export function parseExport(raw: unknown): GameRecord[] {
  const candidate =
    Array.isArray(raw) ? raw : raw && typeof raw === "object" ? (raw as { games?: unknown }).games : null;
  if (!Array.isArray(candidate)) throw new Error("Invalid export payload");
  const games = candidate.filter(isGameRecord);
  if (games.length !== candidate.length) throw new Error("Invalid game record in export");
  return games;
}

import type { ActiveGame, GameRecord, GameState, Guess } from "../types";
import {
  deriveActivityDaysFromGames,
  mergeActivityDays,
  normalizeActivityDays,
} from "./activity";

export const EXPORT_VERSION = 2;

export function recordFromState(state: GameState): GameRecord | null {
  if (state.status === "in_progress") return null;
  return {
    id: state.session_id,
    config: state.config.name,
    language: state.config.language,
    length: state.config.word_length,
    mode: state.config.mode,
    won: state.status === "won",
    attempts: state.attempts_used,
    maxAttempts: state.config.max_attempts,
    assisted: state.assisted,
    aiPlayed: state.ai_played ?? false,
    answer: state.answer ?? "",
    guesses: state.guesses,
    finishedAt: state.updated_at ?? state.created_at ?? new Date().toISOString(),
  };
}

/**
 * A finished active session is already represented by a completed game
 * record.  Clearing statistics must also drop such an active session, while
 * an unfinished game (which never has a completed record) stays resumable.
 */
export function isCompletedActiveGame(
  active: ActiveGame | null,
  games: readonly GameRecord[],
): boolean {
  return active !== null && games.some((game) => game.id === active.sessionId);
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

/**
 * Accepts both current records and older records that still carry the legacy
 * ``kind``/``dailyDate`` fields.  Those extra fields are ignored, not rejected,
 * so exports produced before the Daily removal keep importing.
 */
export function isGameRecord(value: unknown): value is GameRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<GameRecord>;
  return (
    typeof record.id === "string" &&
    typeof record.config === "string" &&
    typeof record.language === "string" &&
    typeof record.length === "number" &&
    typeof record.mode === "string" &&
    typeof record.won === "boolean" &&
    typeof record.attempts === "number" &&
    typeof record.maxAttempts === "number" &&
    typeof record.assisted === "boolean" &&
    typeof record.aiPlayed === "boolean" &&
    typeof record.answer === "string" &&
    Array.isArray(record.guesses) &&
    record.guesses.every(isGuess) &&
    typeof record.finishedAt === "string"
  );
}

export interface ExportPayload {
  app: "WordleAI";
  version: number;
  exportedAt: string;
  games: GameRecord[];
  activityDays: string[];
}

export interface ParsedExport {
  games: GameRecord[];
  activityDays: string[];
}

export function buildExport(
  games: GameRecord[],
  activityDays: readonly string[] = [],
): ExportPayload {
  return {
    app: "WordleAI",
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    games,
    // Game records imply activity days; merging keeps old/manual data coherent.
    activityDays: mergeActivityDays(activityDays, deriveActivityDaysFromGames(games)),
  };
}

export function parseExport(raw: unknown): ParsedExport {
  const container =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as { games?: unknown; activityDays?: unknown })
      : null;
  const candidate = Array.isArray(raw) ? raw : (container?.games ?? null);
  if (!Array.isArray(candidate)) throw new Error("Invalid export payload");
  const games = candidate.filter(isGameRecord);
  if (games.length !== candidate.length) throw new Error("Invalid game record in export");

  const provided = normalizeActivityDays(
    Array.isArray(container?.activityDays)
      ? container.activityDays.filter((day): day is string => typeof day === "string")
      : [],
  );
  // Version 1 exports have no activityDays: derive them from completed games.
  return {
    games,
    activityDays: mergeActivityDays(provided, deriveActivityDaysFromGames(games)),
  };
}

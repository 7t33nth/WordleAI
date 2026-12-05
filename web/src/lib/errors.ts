import { ApiError } from "./api";
import type { TranslationKey } from "../i18n";

const CODE_KEYS: Record<string, TranslationKey> = {
  offline: "error.offline",
  not_in_dictionary: "error.not_in_dictionary",
  illegal_mode: "error.illegal_mode",
  repeated_guess: "error.repeated_guess",
  invalid_word: "error.invalid_word",
  game_over: "error.game_over",
  request_failed: "error.request_failed",
  unknown_config: "error.unknown_config",
  too_many_episodes: "error.too_many_episodes",
  rate_limited: "error.rate_limited",
  invalid_client_id: "error.invalid_client_id",
  solver_unavailable: "error.solver_unavailable",
  solver_failed: "error.solver_failed",
  solver_timeout: "error.solver_timeout",
  unknown_session: "error.unknown_session",
  stale_state: "error.stale_state",
  session_limit: "error.session_limit",
  ai_busy: "error.ai_busy",
  bc_unavailable: "error.bc_unavailable",
};

export function errorKey(error: unknown): TranslationKey {
  if (error instanceof ApiError) return CODE_KEYS[error.code] ?? "error.generic";
  return "error.generic";
}

export function errorMessage(
  error: unknown,
  t: (key: TranslationKey, params?: Record<string, string | number>) => string,
): string {
  if (error instanceof ApiError && error.code === "bc_unavailable" && error.message) {
    return error.message;
  }
  const key = errorKey(error);
  if (key === "error.generic" && error instanceof Error && error.message) return error.message;
  return t(key);
}

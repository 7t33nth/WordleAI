export interface Config {
  name: string;
  language: string;
  word_length: number;
  mode: string;
  max_attempts: number;
  n_answers: number;
  n_guesses: number;
  alphabet: string[];
  allow_repeat_guesses: boolean;
  rule_set: string;
  letter_variants: Record<string, string>;
}

export type GameStatus = "in_progress" | "won" | "lost";

export interface Guess {
  word: string;
  pattern: string;
  signals: number[];
  candidates_before: number;
  candidates_after: number;
}

export interface GameState {
  session_id: string;
  config: Config;
  status: GameStatus;
  attempts_used: number;
  remaining_attempts: number;
  max_attempts: number;
  guesses: Guess[];
  answer: string | null;
  assisted: boolean;
  ai_played: boolean;
  created_at: string | null;
  updated_at: string | null;
  session_token: string | null;
}

export interface LanguageGroup {
  id: string;
  lengths: Record<string, Config[]>;
}

export interface Catalog {
  languages: LanguageGroup[];
  errors: string[];
}

export interface Hint {
  word: string;
  entropy: number | null;
  candidates: number;
  legal_guesses: number;
  assisted: boolean;
  solver: string;
  model_label: string;
  /** Set when the hint came from the B4 backup because the trained agent was unavailable. */
  fallback_reason?: string | null;
}

export interface HintResponse {
  hint: Hint;
  state: GameState;
}

export interface SolverInfo {
  key: string;
  label: string;
  kind: "algorithm" | "learned" | "experimental";
  role: "primary" | "baseline" | "experimental";
  available: boolean;
  reason: string | null;
}

export interface AIStep {
  guess: string;
  pattern: string;
  signals: number[];
  candidates_before: number;
  candidates_after: number;
  legal_actions_before: number;
  remaining_attempts: number;
  entropy: number | null;
}

export interface AISolve {
  config: Config;
  solver: string;
  role: string;
  model: string;
  model_label: string;
  seed: number;
  answer: string;
  status: GameStatus;
  solved: boolean;
  attempts: number;
  duration_s: number;
  candidates_initial: number;
  steps: AIStep[];
}

export interface BenchmarkSolver {
  solver: string;
  games: number;
  wins: number;
  win_rate: number;
  avg_attempts: number;
  distribution: number[];
  error: string | null;
}

export interface Benchmark {
  config: Config;
  seed: number;
  episodes: number;
  results: BenchmarkSolver[];
}

export interface AnalyzeRecord {
  word: string;
  pattern: string;
  candidates_before: number;
  candidates_after: number;
}

export interface Analyze {
  config: Config;
  records: AnalyzeRecord[];
  candidates: string[];
  candidates_total: number;
  legal_guesses: number;
  hint: Hint | null;
  hint_unavailable_reason: string | null;
  /** The answer list had no match, so the full guess list was used. */
  extended_dictionary?: boolean;
  /** The board matched the player's unfinished game and marked it as assisted. */
  marked_game_assisted?: boolean;
}

export interface BCModel {
  config: string;
  available: boolean;
  reason: string | null;
  checkpoint: string | null;
  parameters: number | null;
  architecture: Record<string, unknown>;
  training: Record<string, unknown>;
  best_epoch: number | null;
  best_monitor_loss: number | null;
  observation_version: string | null;
}

export interface BCStatus {
  primary: string;
  torch_available: boolean;
  models: BCModel[];
}

export interface Overview {
  solvers: SolverInfo[];
  config_count: number;
  notes: string[];
}

export interface Health {
  status: string;
}

export interface GameRecord {
  id: string;
  config: string;
  language: string;
  length: number;
  mode: string;
  won: boolean;
  attempts: number;
  maxAttempts: number;
  assisted: boolean;
  aiPlayed?: boolean;
  answer: string;
  guesses: Guess[];
  finishedAt: string;
}

export interface ActiveGame {
  sessionId: string;
  sessionToken: string;
  config: string;
  language: string;
  /** Set once the server reports a final status; drives the floating resume button. */
  finished?: boolean;
}

export type ThemeMode = "system" | "light" | "dark";
export type Locale = "en" | "ru";

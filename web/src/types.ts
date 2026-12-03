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
export type SessionKind = "infinite" | "daily";

export interface Guess {
  word: string;
  pattern: string;
  signals: number[];
}

export interface GameState {
  session_id: string;
  kind: SessionKind;
  config: Config;
  status: GameStatus;
  attempts_used: number;
  remaining_attempts: number;
  max_attempts: number;
  guesses: Guess[];
  answer: string | null;
  assisted: boolean;
  daily_date: string | null;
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
  daily_languages: string[];
  errors: string[];
}

export interface Hint {
  word: string;
  entropy: number | null;
  candidates: number;
  legal_guesses: number;
  assisted: boolean;
}

export interface HintResponse {
  hint: Hint;
  state: GameState;
}

export interface DailyHistoryEntry {
  session_id: string;
  session_token: string;
  daily_date: string;
  status: GameStatus;
  attempts_used: number;
  assisted: boolean;
  answer: string | null;
  config: Config;
}

export interface DailyHistory {
  language: string;
  entries: DailyHistoryEntry[];
}

export interface SolverInfo {
  key: string;
  label: string;
  kind: "algorithm" | "learned" | "experimental";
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
}

export interface Overview {
  solvers: SolverInfo[];
  daily_languages: string[];
  config_count: number;
  notes: string[];
}

export interface Health {
  status: string;
  daily_secret_source: string;
  sessions: number;
  web_built: boolean;
}

export interface GameRecord {
  id: string;
  kind: SessionKind;
  config: string;
  language: string;
  length: number;
  mode: string;
  won: boolean;
  attempts: number;
  maxAttempts: number;
  assisted: boolean;
  answer: string;
  guesses: Guess[];
  finishedAt: string;
  dailyDate: string | null;
}

export interface ActiveGame {
  sessionId: string;
  sessionToken: string;
  kind: SessionKind;
  config: string;
  language: string;
  dailyDate: string | null;
}

export type ThemeMode = "system" | "light" | "dark";
export type Locale = "en" | "ru";

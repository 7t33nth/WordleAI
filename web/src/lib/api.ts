import type {
  AISolve,
  Analyze,
  Benchmark,
  Catalog,
  Config,
  DailyHistory,
  GameState,
  Health,
  HintResponse,
  SolverInfo,
} from "../types";
import { getClientId } from "./storage";

const BASE = (import.meta.env.VITE_API_BASE ?? "").replace(/\/+$/, "");

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

interface RequestOptions {
  method?: "GET" | "POST";
  body?: unknown;
  clientId?: boolean;
  sessionToken?: string;
  signal?: AbortSignal;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.clientId) headers["X-Client-Id"] = getClientId();
  if (options.sessionToken) headers["X-Session-Token"] = options.sessionToken;

  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
      credentials: "same-origin",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("offline", "Network request failed", 0);
  }

  if (!response.ok) {
    let code = "request_failed";
    let message = `HTTP ${response.status}`;
    try {
      const payload = (await response.json()) as {
        detail?: { code?: string; message?: string } | string | unknown[];
      };
      if (typeof payload.detail === "string") {
        message = payload.detail;
      } else if (Array.isArray(payload.detail)) {
        code = "invalid_request";
        message = payload.detail
          .map((item) => {
            if (typeof item === "object" && item && "msg" in item) return String(item.msg);
            return String(item);
          })
          .join("; ");
      } else if (payload.detail) {
        code = payload.detail.code ?? code;
        message = payload.detail.message ?? message;
      }
    } catch {
      /* Keep the HTTP status text. */
    }
    throw new ApiError(code, message, response.status);
  }

  return (await response.json()) as T;
}

export const api = {
  health: () => request<Health>("/api/health"),
  catalog: () => request<Catalog>("/api/catalog"),

  createGame: (config: string) =>
    request<GameState>("/api/games", { method: "POST", body: { config }, clientId: true }),

  getSession: (sessionId: string, sessionToken: string) =>
    request<GameState>(`/api/sessions/${encodeURIComponent(sessionId)}`, { sessionToken }),

  submitGuess: (sessionId: string, guess: string, sessionToken: string) =>
    request<GameState>(`/api/sessions/${encodeURIComponent(sessionId)}/guesses`, {
      method: "POST",
      body: { guess },
      sessionToken,
    }),

  hint: (sessionId: string, sessionToken: string) =>
    request<HintResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/hint`, {
      method: "POST",
      sessionToken,
    }),

  startDaily: (language: string) =>
    request<GameState>("/api/daily", {
      method: "POST",
      body: { language },
      clientId: true,
    }),

  dailyHistory: (language: string, limit = 30) =>
    request<DailyHistory>(
      `/api/daily/history?language=${encodeURIComponent(language)}&limit=${limit}`,
      { clientId: true },
    ),

  solvers: (config: string) =>
    request<SolverInfo[]>(`/api/ai/solvers?config=${encodeURIComponent(config)}`),

  solve: (config: string, solver = "b4", seed?: number) =>
    request<AISolve>("/api/ai/solve", {
      method: "POST",
      body: { config, solver, seed },
    }),

  benchmark: (config: string, solvers: string[], episodes: number, seed = 42) =>
    request<Benchmark>("/api/lab/benchmark", {
      method: "POST",
      body: { config, solvers, episodes, seed },
    }),

  analyze: (config: string, guesses: { word: string; signals: number[] }[], includeHint = true) =>
    request<Analyze>("/api/lab/analyze", {
      method: "POST",
      body: { config, guesses, include_hint: includeHint },
    }),
};

export function findConfig(catalog: Catalog, name: string): Config | null {
  for (const language of catalog.languages) {
    for (const configs of Object.values(language.lengths)) {
      const found = configs.find((config) => config.name === name);
      if (found) return found;
    }
  }
  return null;
}

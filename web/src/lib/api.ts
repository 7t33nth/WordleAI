import type {
  AISolve,
  Analyze,
  BCStatus,
  Benchmark,
  Catalog,
  Config,
  GameState,
  Health,
  HintResponse,
  SolverInfo,
} from "../types";
import { getClientId } from "./storage";

// The base URL for API calls
const BASE = (import.meta.env.VITE_API_BASE ?? import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");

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

// Helper to make API requests with error handling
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

// API client that allows background checking without blocking initial load
export const api = {
  health: () => request<Health>("/api/health"),
  
  // Catalog is required for main UI to function - this is a critical endpoint
  catalog: () => request<Catalog>("/api/catalog"),

  createGame: (config: string) =>
    request<GameState>("/api/games", { method: "POST", body: { config }, clientId: true }),

  getSession: (sessionId: string, sessionToken: string) =>
    request<GameState>(`/api/sessions/${encodeURIComponent(sessionId)}`, { sessionToken }),

  submitGuess: (sessionId: string, guess: string, sessionToken: string, signal?: AbortSignal) =>
    request<GameState>(`/api/sessions/${encodeURIComponent(sessionId)}/guesses`, {
      method: "POST",
      body: { guess },
      sessionToken,
      signal,
    }),

  hint: (sessionId: string, sessionToken: string, signal?: AbortSignal) =>
    request<HintResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/hint`, {
      method: "POST",
      sessionToken,
      signal,
    }),

  solvers: (config: string) =>
    request<SolverInfo[]>(`/api/ai/solvers?config=${encodeURIComponent(config)}`),

  // BC status is for displaying AI agent availability - this can be checked in background
  bcStatus: () => request<BCStatus>("/api/ai/bc"),

  solve: (config: string, solver = "bc", seed?: number, signal?: AbortSignal) =>
    request<AISolve>("/api/ai/solve", {
      method: "POST",
      body: { config, solver, seed },
      signal,
    }),

  benchmark: (config: string, solvers: string[], episodes: number, seed = 42) =>
    request<Benchmark>("/api/lab/benchmark", {
      method: "POST",
      body: { config, solvers, episodes, seed },
    }),

  analyze: (
    config: string,
    guesses: { word: string; signals: number[] }[],
    includeHint = true,
    activeGame?: { sessionId: string; sessionToken: string },
  ) =>
    request<Analyze>("/api/lab/analyze", {
      method: "POST",
      body: {
        config,
        guesses,
        include_hint: includeHint,
        session_id: activeGame?.sessionId,
      },
      sessionToken: activeGame?.sessionToken,
    }),
};

// Background health check function that can be called after initial load
export async function backgroundHealthCheck() {
  try {
    // Perform a lightweight health check in the background
    const health = await api.health();
    return health;
  } catch (error) {
    // If health check fails, we don't want to block UI but should log for debugging
    console.warn("Background API health check failed:", error);
    return null;
  }
}

export function findConfig(catalog: Catalog, name: string): Config | null {
  for (const language of catalog.languages) {
    for (const configs of Object.values(language.lengths)) {
      const found = configs.find((config) => config.name === name);
      if (found) return found;
    }
  }
  return null;
}

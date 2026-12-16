import { describe, expect, it } from "vitest";
import type { ActiveGame, GameState } from "../types";
import { deriveActivityDaysFromGames } from "./activity";
import {
  buildExport,
  isCompletedActiveGame,
  isGameRecord,
  parseExport,
  recordFromState,
} from "./records";

function state(overrides: Partial<GameState> = {}): GameState {
  return {
    session_id: "session-1",
    config: {
      name: "en_5_normal",
      language: "en",
      word_length: 5,
      mode: "normal",
      max_attempts: 6,
      n_answers: 2315,
      n_guesses: 12972,
      alphabet: [..."abcdefghijklmnopqrstuvwxyz"],
      allow_repeat_guesses: false,
      rule_set: "classic_v1",
      letter_variants: {},
    },
    status: "won",
    attempts_used: 1,
    remaining_attempts: 5,
    max_attempts: 6,
    guesses: [{ word: "crane", pattern: "22222", signals: [2, 2, 2, 2, 2], candidates_before: 2315, candidates_after: 1 }],
    answer: "crane",
    assisted: false,
    ai_played: false,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    session_token: "token-1",
    ...overrides,
  };
}

describe("recordFromState", () => {
  it("does not persist an unfinished game", () => {
    expect(recordFromState(state({ status: "in_progress", answer: null }))).toBeNull();
  });

  it("persists a completed game without Daily fields", () => {
    const record = recordFromState(state({ assisted: true }));
    expect(record).not.toBeNull();
    expect(record?.won).toBe(true);
    expect(record?.answer).toBe("crane");
    expect(record?.assisted).toBe(true);
    expect(record?.id).toBe("session-1");
    expect(record).not.toHaveProperty("kind");
    expect(record).not.toHaveProperty("dailyDate");
  });

  it("uses the server update time for the record timestamp", () => {
    const record = recordFromState(
      state({ updated_at: "2026-02-03T04:05:06Z", created_at: "2026-02-01T00:00:00Z" }),
    );
    expect(record?.finishedAt).toBe("2026-02-03T04:05:06Z");
  });
});

describe("export and import", () => {
  const record = recordFromState(state())!;

  it("round-trips games and activity days", () => {
    const payload = buildExport([record], ["2026-01-02"]);
    expect(payload.version).toBe(2);
    expect(payload.games).toHaveLength(1);
    expect(payload.activityDays).toEqual(
      expect.arrayContaining(["2026-01-02", ...deriveActivityDaysFromGames([record])]),
    );

    const parsed = parseExport(payload);
    expect(parsed.games).toHaveLength(1);
    expect(parsed.games[0].id).toBe(record.id);
    expect(parsed.activityDays).toEqual(payload.activityDays);
  });

  it("imports an old export without activity days and derives them from games", () => {
    const legacy = { app: "WordleAI", version: 1, games: [record], exportedAt: "2026-01-01" };
    const parsed = parseExport(legacy);
    expect(parsed.games).toHaveLength(1);
    expect(parsed.activityDays).toEqual(deriveActivityDaysFromGames([record]));
  });

  it("accepts records that still carry legacy Daily fields", () => {
    const legacyRecord = { ...record, kind: "daily", dailyDate: "2026-01-01" };
    expect(isGameRecord(legacyRecord)).toBe(true);
    const parsed = parseExport([legacyRecord]);
    expect(parsed.games[0].id).toBe(record.id);
  });

  it("keeps explicit version 2 activity days", () => {
    const parsed = parseExport({
      app: "WordleAI",
      version: 2,
      exportedAt: "2026-01-01",
      games: [record],
      activityDays: ["2020-05-05"],
    });
    expect(parsed.activityDays).toContain("2020-05-05");
  });

  it("rejects malformed payloads", () => {
    expect(() => parseExport({ games: [{ id: 1 }] })).toThrow();
    expect(() => parseExport({ games: "no" })).toThrow();
    expect(() => parseExport(null)).toThrow();
    expect(isGameRecord({ id: "x" })).toBe(false);
  });
});

describe("isCompletedActiveGame", () => {
  const completed = recordFromState(state())!;
  const active: ActiveGame = {
    sessionId: completed.id,
    sessionToken: "token-1",
    config: "en_5_normal",
    language: "en",
  };

  it("recognises a finished session by its completed record", () => {
    expect(isCompletedActiveGame(active, [completed])).toBe(true);
  });

  it("keeps an unfinished session that has no completed record", () => {
    expect(isCompletedActiveGame({ ...active, sessionId: "other" }, [completed])).toBe(false);
  });

  it("handles the absence of an active game", () => {
    expect(isCompletedActiveGame(null, [completed])).toBe(false);
  });
});

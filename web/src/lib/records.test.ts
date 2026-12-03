import { describe, expect, it } from "vitest";
import type { GameState } from "../types";
import { buildExport, isGameRecord, parseExport, recordFromState } from "./records";

function state(overrides: Partial<GameState> = {}): GameState {
  return {
    session_id: "session-1",
    kind: "infinite",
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
    guesses: [{ word: "crane", pattern: "22222", signals: [2, 2, 2, 2, 2] }],
    answer: "crane",
    assisted: false,
    daily_date: null,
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

  it("persists a completed game", () => {
    const record = recordFromState(state({ assisted: true }));
    expect(record).not.toBeNull();
    expect(record?.won).toBe(true);
    expect(record?.answer).toBe("crane");
    expect(record?.assisted).toBe(true);
    expect(record?.id).toBe("session-1");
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

  it("round-trips a valid export", () => {
    const parsed = parseExport(buildExport([record]));
    expect(parsed).toHaveLength(1);
    expect(parsed[0].id).toBe(record.id);
  });

  it("rejects malformed payloads", () => {
    expect(() => parseExport({ games: [{ id: 1 }] })).toThrow();
    expect(() => parseExport({ games: "no" })).toThrow();
    expect(isGameRecord({ id: "x" })).toBe(false);
  });
});

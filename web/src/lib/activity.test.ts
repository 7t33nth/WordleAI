import { describe, expect, it } from "vitest";
import type { GameRecord } from "../types";
import {
  activitySeedDays,
  addActivityDay,
  computeGameStreak,
  deriveActivityDaysFromGames,
  mergeActivityDays,
  normalizeActivityDays,
} from "./activity";
import { localDateKeyFromIso } from "./localDate";

function game(overrides: Partial<GameRecord>): GameRecord {
  return {
    id: overrides.id ?? "game",
    config: overrides.config ?? "en_5_normal",
    language: overrides.language ?? "en",
    length: overrides.length ?? 5,
    mode: overrides.mode ?? "normal",
    won: overrides.won ?? true,
    attempts: overrides.attempts ?? 3,
    maxAttempts: overrides.maxAttempts ?? 6,
    assisted: overrides.assisted ?? false,
    aiPlayed: overrides.aiPlayed ?? false,
    answer: overrides.answer ?? "crane",
    guesses: overrides.guesses ?? [
      { word: "slate", pattern: "00100", signals: [0, 0, 1, 0, 0], candidates_before: 2315, candidates_after: 120 },
      { word: "crane", pattern: "22222", signals: [2, 2, 2, 2, 2], candidates_before: 120, candidates_after: 1 },
    ],
    finishedAt: overrides.finishedAt ?? "2026-01-01T00:00:00Z",
  };
}

describe("activity day storage", () => {
  it("normalizes, deduplicates and rejects invalid keys", () => {
    expect(normalizeActivityDays(["2026-01-02", "bad", "2026-01-01", "2026-01-02"])).toEqual([
      "2026-01-01",
      "2026-01-02",
    ]);
  });

  it("adds a day idempotently", () => {
    const once = addActivityDay([], "2026-01-01");
    expect(once).toEqual(["2026-01-01"]);
    expect(addActivityDay(once, "2026-01-01")).toEqual(["2026-01-01"]);
    expect(addActivityDay(once, "not-a-date")).toEqual(["2026-01-01"]);
  });

  it("merges two sets without duplicates", () => {
    expect(mergeActivityDays(["2026-01-01"], ["2026-01-01", "2026-01-02"])).toEqual([
      "2026-01-01",
      "2026-01-02",
    ]);
  });

  it("derives activity from completed games regardless of language or mode", () => {
    const games = [
      game({ id: "a", language: "en", mode: "normal", finishedAt: "2026-01-01T10:00:00Z" }),
      game({ id: "b", language: "ru", mode: "hard", finishedAt: "2026-01-02T10:00:00Z" }),
      game({ id: "c", language: "en", mode: "strict_candidate", length: 4, finishedAt: "2026-01-02T18:00:00Z" }),
    ];
    expect(deriveActivityDaysFromGames(games)).toEqual(
      [...new Set(games.map((record) => localDateKeyFromIso(record.finishedAt)!))].sort(),
    );
  });
});

describe("activity seeding", () => {
  const completed = game({ id: "legacy", finishedAt: "2026-01-15T07:30:00Z" });

  it("seeds an empty store from completed games", () => {
    expect(activitySeedDays([], [completed])).toEqual([
      localDateKeyFromIso(completed.finishedAt)!,
    ]);
  });

  it("never re-derives historical days once activity exists", () => {
    expect(activitySeedDays(["2026-01-14"], [completed])).toBeNull();
  });

  it("does not seed from an empty game history", () => {
    expect(activitySeedDays([], [])).toBeNull();
  });
});

describe("computeGameStreak", () => {
  it("starts at one after the first accepted guess", () => {
    expect(computeGameStreak(["2026-01-05"], "2026-01-05")).toEqual({ current: 1, max: 1 });
  });

  it("does not count the same local date twice", () => {
    expect(
      computeGameStreak(["2026-01-05", "2026-01-05", "2026-01-05"], "2026-01-05"),
    ).toEqual({ current: 1, max: 1 });
  });

  it("continues on consecutive days", () => {
    expect(
      computeGameStreak(["2026-01-03", "2026-01-04", "2026-01-05"], "2026-01-05"),
    ).toEqual({ current: 3, max: 3 });
  });

  it("keeps yesterday's streak until today is missed", () => {
    expect(computeGameStreak(["2026-01-03", "2026-01-04"], "2026-01-05")).toEqual({
      current: 2,
      max: 2,
    });
  });

  it("resets the current streak after a missed day but keeps the maximum", () => {
    expect(
      computeGameStreak(["2026-01-01", "2026-01-02", "2026-01-03"], "2026-01-05"),
    ).toEqual({ current: 0, max: 3 });
  });

  it("starts a new run after a gap while preserving the historical maximum", () => {
    expect(
      computeGameStreak(
        ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-06", "2026-01-07"],
        "2026-01-07",
      ),
    ).toEqual({ current: 2, max: 3 });
  });

  it("returns zero for an empty history", () => {
    expect(computeGameStreak([], "2026-01-05")).toEqual({ current: 0, max: 0 });
  });
});

import { describe, expect, it } from "vitest";
import type { GameRecord } from "../types";
import {
  computeDailyStreak,
  computeStats,
  dailyStatsByLanguage,
  emojiGrid,
  filterGames,
  shareText,
  EMPTY_FILTER,
} from "./stats";

function game(overrides: Partial<GameRecord>): GameRecord {
  return {
    id: overrides.id ?? "game",
    kind: overrides.kind ?? "infinite",
    config: overrides.config ?? "en_5_normal",
    language: overrides.language ?? "en",
    length: overrides.length ?? 5,
    mode: overrides.mode ?? "normal",
    won: overrides.won ?? true,
    attempts: overrides.attempts ?? 3,
    maxAttempts: overrides.maxAttempts ?? 6,
    assisted: overrides.assisted ?? false,
    answer: overrides.answer ?? "crane",
    guesses: overrides.guesses ?? [
      { word: "slate", pattern: "00100", signals: [0, 0, 1, 0, 0] },
      { word: "crane", pattern: "22222", signals: [2, 2, 2, 2, 2] },
    ],
    finishedAt: overrides.finishedAt ?? "2026-01-01T00:00:00Z",
    dailyDate: overrides.dailyDate ?? null,
  };
}

describe("computeStats", () => {
  const games = [
    game({ id: "1", attempts: 3, finishedAt: "2026-01-01T00:00:00Z" }),
    game({ id: "2", attempts: 4, finishedAt: "2026-01-02T00:00:00Z" }),
    game({
      id: "3",
      won: false,
      attempts: 6,
      finishedAt: "2026-01-03T00:00:00Z",
    }),
    game({
      id: "4",
      attempts: 5,
      assisted: true,
      finishedAt: "2026-01-04T00:00:00Z",
    }),
  ];

  it("computes totals, averages, distribution and streaks", () => {
    const stats = computeStats(games);
    expect(stats.total).toBe(4);
    expect(stats.wins).toBe(3);
    expect(stats.winRate).toBeCloseTo(75);
    expect(stats.avgAttempts).toBeCloseTo(4);
    expect(stats.distribution).toEqual([0, 0, 1, 1, 1, 0]);
    expect(stats.currentStreak).toBe(1);
    expect(stats.maxStreak).toBe(2);
    expect(stats.assisted).toBe(1);
  });

  it("handles an empty history", () => {
    const stats = computeStats([]);
    expect(stats.total).toBe(0);
    expect(stats.winRate).toBe(0);
    expect(stats.avgAttempts).toBe(0);
    expect(stats.distribution.every((count) => count === 0)).toBe(true);
  });
});

describe("daily streaks", () => {
  const today = new Date("2026-01-10T12:00:00Z");

  it("counts consecutive calendar days, not consecutive records", () => {
    const games = [
      game({ id: "d1", kind: "daily", dailyDate: "2026-01-05", finishedAt: "2026-01-05T08:00:00Z" }),
      game({ id: "d2", kind: "daily", dailyDate: "2026-01-06", finishedAt: "2026-01-06T08:00:00Z" }),
      game({
        id: "d3",
        kind: "daily",
        dailyDate: "2026-01-07",
        won: false,
        finishedAt: "2026-01-07T08:00:00Z",
      }),
      game({ id: "d4", kind: "daily", dailyDate: "2026-01-08", finishedAt: "2026-01-08T08:00:00Z" }),
      game({ id: "d5", kind: "daily", dailyDate: "2026-01-09", finishedAt: "2026-01-09T08:00:00Z" }),
      game({ id: "inf", finishedAt: "2026-01-10T08:00:00Z" }),
    ];

    expect(computeDailyStreak(games, { today })).toEqual({ current: 2, max: 2 });
  });

  it("expires the current streak when the latest daily is older than yesterday", () => {
    const games = [
      game({ id: "d1", kind: "daily", dailyDate: "2026-01-05", finishedAt: "2026-01-05T08:00:00Z" }),
      game({ id: "d2", kind: "daily", dailyDate: "2026-01-06", finishedAt: "2026-01-06T08:00:00Z" }),
    ];

    expect(computeDailyStreak(games, { today })).toEqual({ current: 0, max: 2 });
  });

  it("splits daily results by language", () => {
    const games = [
      game({ id: "en1", kind: "daily", language: "en", dailyDate: "2026-01-05" }),
      game({ id: "en2", kind: "daily", language: "en", dailyDate: "2026-01-06" }),
      game({ id: "ru1", kind: "daily", language: "ru", dailyDate: "2026-01-05" }),
      game({ id: "ru2", kind: "daily", language: "ru", dailyDate: "2026-01-07" }),
    ];

    const byLanguage = dailyStatsByLanguage(games, new Date("2026-01-06T12:00:00Z"));
    expect(byLanguage).toEqual([
      { language: "en", total: 2, wins: 2, currentStreak: 2, maxStreak: 2 },
      { language: "ru", total: 2, wins: 2, currentStreak: 0, maxStreak: 1 },
    ]);
  });
});

describe("filterGames", () => {
  const games = [
    game({ id: "en", language: "en", length: 5, mode: "normal" }),
    game({ id: "ru", language: "ru", length: 5, mode: "hard" }),
    game({ id: "daily", kind: "daily", language: "en", length: 5, mode: "normal" }),
  ];

  it("filters by kind, language, length and mode", () => {
    expect(filterGames(games, { ...EMPTY_FILTER, language: "ru" }).map((g) => g.id)).toEqual(["ru"]);
    expect(filterGames(games, { ...EMPTY_FILTER, kind: "daily" }).map((g) => g.id)).toEqual([
      "daily",
    ]);
    expect(filterGames(games, { ...EMPTY_FILTER, mode: "hard" }).map((g) => g.id)).toEqual(["ru"]);
    expect(filterGames(games, { ...EMPTY_FILTER, length: "4" })).toHaveLength(0);
  });
});

describe("result rendering", () => {
  it("renders the emoji grid and share text", () => {
    const record = game({ id: "share", attempts: 2, dailyDate: "2026-01-05", kind: "daily" });
    expect(emojiGrid(record)).toBe("⬜⬜🟨⬜⬜\n🟩🟩🟩🟩🟩");
    const text = shareText(record, "en");
    expect(text).toContain("WordleAI Daily 2026-01-05 2/6");
    expect(text).toContain("🟩🟩🟩🟩🟩");
  });
});

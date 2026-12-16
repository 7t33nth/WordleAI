import { describe, expect, it } from "vitest";
import type { GameRecord } from "../types";
import {
  availableLanguages,
  availableLengths,
  availableModes,
  computeStats,
  emojiGrid,
  filterGames,
  shareText,
  EMPTY_FILTER,
} from "./stats";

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

describe("filterGames", () => {
  const games = [
    game({ id: "en5", language: "en", length: 5, mode: "normal" }),
    game({ id: "en4", language: "en", length: 4, mode: "normal" }),
    game({ id: "ru5", language: "ru", length: 5, mode: "hard" }),
    game({ id: "en5strict", language: "en", length: 5, mode: "strict_candidate" }),
  ];

  it("returns everything with the empty filter", () => {
    expect(filterGames(games, EMPTY_FILTER).map((item) => item.id)).toEqual([
      "en5",
      "en4",
      "ru5",
      "en5strict",
    ]);
  });

  it("filters by language, length and rules together", () => {
    expect(
      filterGames(games, { language: "en", length: "5", mode: "all" }).map((item) => item.id),
    ).toEqual(["en5", "en5strict"]);
    expect(
      filterGames(games, { language: "all", length: "all", mode: "hard" }).map((item) => item.id),
    ).toEqual(["ru5"]);
  });

  it("lists available filter values", () => {
    expect(availableLanguages(games)).toEqual(["en", "ru"]);
    expect(availableLengths(games)).toEqual([4, 5]);
    expect(availableModes(games)).toEqual(["hard", "normal", "strict_candidate"]);
  });
});

describe("computeStats", () => {
  it("computes wins, distribution, average and assisted count", () => {
    const stats = computeStats([
      game({ id: "a", won: true, attempts: 2, finishedAt: "2026-01-01T00:00:00Z" }),
      game({ id: "b", won: true, attempts: 4, assisted: true, finishedAt: "2026-01-02T00:00:00Z" }),
      game({ id: "c", won: false, attempts: 6, answer: "trace", finishedAt: "2026-01-03T00:00:00Z" }),
    ]);

    expect(stats.total).toBe(3);
    expect(stats.wins).toBe(2);
    expect(stats.winRate).toBeCloseTo((2 / 3) * 100);
    expect(stats.avgAttempts).toBe(3);
    expect(stats.assisted).toBe(1);
    expect(stats.distribution.slice(0, 4)).toEqual([0, 1, 0, 1]);
  });

  it("handles an empty history", () => {
    const stats = computeStats([]);
    expect(stats).toMatchObject({ total: 0, wins: 0, winRate: 0, avgAttempts: 0, assisted: 0 });
  });

  it("extends the distribution for longer configurations", () => {
    const stats = computeStats([game({ attempts: 8, maxAttempts: 9 })]);
    expect(stats.distribution.length).toBeGreaterThanOrEqual(9);
    expect(stats.distribution[7]).toBe(1);
  });
});

describe("sharing", () => {
  it("renders the emoji grid from patterns", () => {
    const grid = emojiGrid(game({}));
    expect(grid.split("\n")).toEqual(["⬜⬜🟨⬜⬜", "🟩🟩🟩🟩🟩"]);
  });

  it("builds a share text without Daily wording", () => {
    const text = shareText(game({ attempts: 2 }), "en");
    expect(text).toContain("WordleAI 2/6");
    expect(text).not.toMatch(/daily/i);
  });

  it("marks a lost game with X", () => {
    expect(shareText(game({ won: false, attempts: 6 }), "en")).toContain("WordleAI X");
  });
});

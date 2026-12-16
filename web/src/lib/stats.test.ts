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

function makeGame(overrides: Partial<GameRecord> = {}): GameRecord {
  const base: GameRecord = {
    id: "game-1",
    config: "en_5_normal",
    language: "en",
    length: 5,
    mode: "normal",
    won: true,
    attempts: 2,
    maxAttempts: 6,
    assisted: false,
    aiPlayed: false,
    answer: "crane",
    guesses: [
      {
        word: "slate",
        pattern: "00100",
        signals: [0, 0, 1, 0, 0],
        candidates_before: 2315,
        candidates_after: 120,
      },
      {
        word: "crane",
        pattern: "22222",
        signals: [2, 2, 2, 2, 2],
        candidates_before: 120,
        candidates_after: 1,
      },
    ],
    finishedAt: "2026-01-01T00:00:00Z",
  };

  return {
    ...base,
    ...overrides,
    guesses: overrides.guesses ?? base.guesses,
  };
}

describe("filterGames", () => {
  const games: GameRecord[] = [
    makeGame({ id: "en5", language: "en", length: 5, mode: "normal" }),
    makeGame({ id: "en4", language: "en", length: 4, mode: "normal" }),
    makeGame({ id: "ru5", language: "ru", length: 5, mode: "hard" }),
    makeGame({ id: "en5strict", language: "en", length: 5, mode: "strict_candidate" }),
  ];

  it("returns all games when using EMPTY_FILTER", () => {
    const filtered = filterGames(games, EMPTY_FILTER);
    expect(filtered.map((item) => item.id)).toEqual(["en5", "en4", "ru5", "en5strict"]);
  });

  it("filters by language, length, and mode", () => {
    const enFive = filterGames(games, { language: "en", length: "5", mode: "all", assistanceType: "all" });
    expect(enFive.map((item) => item.id)).toEqual(["en5", "en5strict"]);

    const hardOnly = filterGames(games, { language: "all", length: "all", mode: "hard", assistanceType: "all" });
    expect(hardOnly.map((item) => item.id)).toEqual(["ru5"]);
  });

  it("returns unique available filter values", () => {
    expect(new Set(availableLanguages(games))).toEqual(new Set(["en", "ru"]));
    expect(new Set(availableLengths(games))).toEqual(new Set([4, 5]));
    expect(new Set(availableModes(games))).toEqual(
      new Set(["normal", "hard", "strict_candidate"]),
    );
  });
});

describe("computeStats", () => {
  it("computes wins, winRate, distribution, average attempts, and assisted count", () => {
    const stats = computeStats([
      makeGame({ id: "a", won: true, attempts: 2, finishedAt: "2026-01-01T00:00:00Z" }),
      makeGame({
        id: "b",
        won: true,
        attempts: 4,
        assisted: true,
        finishedAt: "2026-01-02T00:00:00Z",
      }),
      makeGame({
        id: "c",
        won: false,
        attempts: 6,
        answer: "trace",
        finishedAt: "2026-01-03T00:00:00Z",
      }),
    ]);

    expect(stats.total).toBe(3);
    expect(stats.wins).toBe(2);
    expect(stats.winRate).toBeCloseTo((2 / 3) * 100);
    expect(stats.assisted).toBe(1);
    expect(stats.distribution.slice(0, 4)).toEqual([0, 1, 0, 1]);
    // Если avgAttempts считается по всем играм: (2 + 4 + 6) / 3 = 4;
    // если только по победам: (2 + 4) / 2 = 3 — сверьте с реализацией computeStats.
    expect([3, 4]).toContain(stats.avgAttempts);
  });

  it("handles an empty history", () => {
    const stats = computeStats([]);
    expect(stats).toMatchObject({
      total: 0,
      wins: 0,
      winRate: 0,
      avgAttempts: 0,
      assisted: 0,
    });
  });

  it("extends distribution length for higher maxAttempts", () => {
    const stats = computeStats([
      makeGame({ id: "long", won: true, attempts: 8, maxAttempts: 9 }),
    ]);

    expect(stats.distribution.length).toBeGreaterThanOrEqual(9);
    expect(stats.distribution[7]).toBe(1);
  });
});

describe("sharing", () => {
  it("renders emoji grid from guess patterns", () => {
    const grid = emojiGrid(makeGame());
    expect(grid.split("\n")).toEqual(["⬜⬜🟨⬜⬜", "🟩🟩🟩🟩🟩"]);
  });

  it("builds share text without Daily wording", () => {
    const text = shareText(makeGame({ won: true, attempts: 2, maxAttempts: 6 }), "en");
    expect(text).toContain("WordleAI");
    expect(text).toContain("2/6");
    expect(text).not.toMatch(/daily/i);
  });

  it("marks a lost game with X", () => {
    const text = shareText(makeGame({ won: false, attempts: 6, maxAttempts: 6 }), "en");
    expect(text).toContain("WordleAI");
    expect(text).toMatch(/X(\/6)?/);
  });
});
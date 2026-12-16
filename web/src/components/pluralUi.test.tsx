import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import { StatsScreen } from "../screens/StatsScreen";
import type { Config, GameRecord, GameState, Locale } from "../types";
import { GameResult } from "./GameResult";
import { StreakChip } from "./StreakChip";

const mockApp = vi.hoisted(() => ({
  locale: "ru" as Locale,
  streak: { current: 0, max: 0 },
  navigate: vi.fn(),
  games: [] as GameRecord[],
  gamesError: null as string | null,
  reloadGames: vi.fn(),
  activityDays: [] as string[],
  t: (key: string, params?: Record<string, string | number>) =>
    translate(mockApp.locale, key as never, params),
}));

vi.mock("../context/AppContext", () => ({
  useApp: () => mockApp,
}));

const config: Config = {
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
};

function wonState(attempts: number): GameState {
  return {
    session_id: `session-${attempts}`,
    config,
    status: "won",
    attempts_used: attempts,
    remaining_attempts: 6 - attempts,
    max_attempts: 6,
    guesses: [],
    answer: "crane",
    assisted: false,
    ai_played: false,
    created_at: "2026-12-16T10:00:00.000Z",
    updated_at: "2026-12-16T10:01:00.000Z",
    session_token: null,
  };
}

describe("Russian plurals in real components", () => {
  it.each([
    [3, "Угадано за 3 попытки."],
    [4, "Угадано за 4 попытки."],
    [5, "Угадано за 5 попыток."],
    [1, "Угадано за 1 попытку."],
  ])("GameResult renders %i attempts correctly", (attempts, expected) => {
    mockApp.locale = "ru";
    render(
      <GameResult
        state={wonState(attempts)}
        onNext={vi.fn()}
        onHome={vi.fn()}
        onCopy={vi.fn()}
        copied={false}
      />,
    );
    expect(screen.getByText(expected)).toBeInTheDocument();
  });

  it.each([
    [1, "день подряд"],
    [3, "дня подряд"],
    [5, "дней подряд"],
  ])("StreakChip renders %i days correctly", (days, expected) => {
    mockApp.locale = "ru";
    mockApp.streak = { current: days, max: days };
    render(<StreakChip />);
    expect(screen.getByText(expected)).toBeInTheDocument();
    expect(screen.getByText(String(days))).toBeInTheDocument();
  });

  it("StreakChip keeps the English singular and plural distinct", () => {
    mockApp.locale = "en";
    mockApp.streak = { current: 1, max: 1 };
    const { rerender } = render(<StreakChip />);
    expect(screen.getByText("day in a row")).toBeInTheDocument();

    mockApp.streak = { current: 3, max: 3 };
    rerender(<StreakChip />);
    expect(screen.getByText("days in a row")).toBeInTheDocument();
  });

  it("StatsScreen formats Russian average attempts with a comma (5,00) and plurals", () => {
    mockApp.locale = "ru";
    mockApp.games = [
      {
        id: "g1",
        config: "en_5_normal",
        language: "en",
        length: 5,
        mode: "normal",
        won: true,
        attempts: 5,
        maxAttempts: 6,
        assisted: false,
        aiPlayed: false,
        answer: "crane",
        guesses: [],
        finishedAt: "2026-12-16T10:00:00.000Z",
      },
      {
        id: "g2",
        config: "en_5_normal",
        language: "en",
        length: 5,
        mode: "normal",
        won: true,
        attempts: 5,
        maxAttempts: 6,
        assisted: false,
        aiPlayed: false,
        answer: "slate",
        guesses: [],
        finishedAt: "2026-12-16T10:05:00.000Z",
      },
    ];
    render(<StatsScreen />);
    expect(screen.getByText("5,00")).toBeInTheDocument();
    expect(screen.getAllByText("2 игры").length).toBeGreaterThanOrEqual(1);
  });
});

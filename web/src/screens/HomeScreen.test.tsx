import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import { homeRecordedGame } from "../lib/recordedGames";
import type { ActiveGame, Catalog, Config, GameRecord, Locale } from "../types";

function makeConfig(
  overrides: Partial<Config> & Pick<Config, "name" | "language" | "word_length" | "mode">,
): Config {
  return {
    max_attempts: 6,
    n_answers: 100,
    n_guesses: 1000,
    alphabet: [..."abcdefghijklmnopqrstuvwxyz"],
    allow_repeat_guesses: false,
    rule_set: "classic_v1",
    letter_variants: {},
    ...overrides,
  };
}

function makeRecord(overrides: Partial<GameRecord> & Pick<GameRecord, "id" | "finishedAt">): GameRecord {
  return {
    config: "en_5_normal",
    language: "en",
    length: 5,
    mode: "normal",
    won: true,
    attempts: 3,
    maxAttempts: 6,
    assisted: false,
    aiPlayed: false,
    answer: "crane",
    guesses: [],
    ...overrides,
  };
}

const sampleCatalog: Catalog = {
  errors: [],
  languages: [
    {
      id: "en",
      lengths: {
        "4": [makeConfig({ name: "en_4_normal", language: "en", word_length: 4, mode: "normal" })],
        "5": [
          makeConfig({ name: "en_5_normal", language: "en", word_length: 5, mode: "normal" }),
          makeConfig({ name: "en_5_hard", language: "en", word_length: 5, mode: "hard" }),
        ],
      },
    },
    {
      id: "ru",
      lengths: {
        "5": [makeConfig({ name: "ru_5_normal", language: "ru", word_length: 5, mode: "normal" })],
      },
    },
  ],
};

const mockApp = vi.hoisted(() => ({
  catalog: null as Catalog | null,
  catalogError: "Network request failed" as string | null,
  reloadCatalog: vi.fn(),
  bcStatus: null as unknown,
  bcError: "Network request failed" as string | null,
  reloadBC: vi.fn(),
  navigate: vi.fn(),
  active: null as ActiveGame | null,
  setActiveGame: vi.fn(),
  locale: "en" as Locale,
  t: (key: string, params?: Record<string, string | number>) =>
    translate("en", key as never, params),
  games: [] as GameRecord[],
  activityDays: [] as string[],
  activityReady: true,
  streak: { current: 0, max: 0 },
}));

vi.mock("../context/AppContext", () => ({
  useApp: () => mockApp,
}));

import { HomeScreen } from "./HomeScreen";

describe("HomeScreen", () => {
  beforeEach(() => {
    localStorage.clear();
    mockApp.catalog = null;
    mockApp.catalogError = "Network request failed";
    mockApp.bcStatus = null;
    mockApp.bcError = "Network request failed";
    mockApp.active = null;
    mockApp.games = [];
    mockApp.activityDays = [];
    mockApp.streak = { current: 0, max: 0 };
    mockApp.locale = "en";
    mockApp.t = (key, params) => translate(mockApp.locale, key as never, params);
    mockApp.navigate.mockReset();
    mockApp.setActiveGame.mockReset();
  });

  it("renders a real recorded game and confirmed facts on first visit without API", () => {
    render(<HomeScreen />);

    expect(screen.getByText("Recorded AI game")).toBeInTheDocument();
    expect(screen.getByText(homeRecordedGame.answer)).toBeInTheDocument();
    expect(screen.queryByText("LIVE")).not.toBeInTheDocument();
    expect(screen.getAllByRole("gridcell")).toHaveLength(
      homeRecordedGame.config.max_attempts * homeRecordedGame.config.word_length,
    );
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "How the AI plays" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Configure" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByText(/p95/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/100%/)).not.toBeInTheDocument();
    expect(screen.queryByText("Parameters")).not.toBeInTheDocument();
    expect(screen.queryByText("Trained BC agent")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Recent games" })).not.toBeInTheDocument();
  });

  it("expands Configure on first visit, starts with EN 5 normal, and preserves config across locale switch", async () => {
    mockApp.catalog = sampleCatalog;
    mockApp.catalogError = null;

    const { rerender } = render(<HomeScreen />);

    fireEvent.click(screen.getByRole("button", { name: "Configure" }));
    expect(screen.getByRole("button", { name: "Configure" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("dialog", { name: "Game setup" })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("option", { name: "English" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });

    fireEvent.click(screen.getByRole("option", { name: "Russian" }));
    expect(localStorage.getItem("wordleai.lastConfig.v1")).toBe("ru_5_normal");

    mockApp.locale = "ru";
    mockApp.t = (key, params) => translate("ru", key as never, params);
    rerender(<HomeScreen />);

    expect(screen.getByRole("option", { name: "Русский" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "Готово" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Настроить" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("shows returning view with a recorded AI game, restores last config and explains idle today", async () => {
    localStorage.setItem("wordleai.lastConfig.v1", "en_5_hard");
    mockApp.catalog = sampleCatalog;
    mockApp.catalogError = null;
    mockApp.streak = { current: 3, max: 5 };
    mockApp.bcError = null;
    mockApp.bcStatus = {
      primary: "bc",
      torch_available: true,
      models: [{ config: "en_5_hard", available: true, reason: null }],
    };

    render(<HomeScreen />);

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "English · 5 letters · Hard mode",
      );
    });
    expect(screen.getByRole("heading", { name: "Recorded AI game" })).toBeInTheDocument();
    expect(screen.getByText("No game played today yet")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Recent games" })).toBeInTheDocument();
    expect(screen.getByText("No games yet. Play your first word!")).toBeInTheDocument();

    // The status is stated exactly once, in plain words, with no BC/checkpoint jargon.
    expect(screen.getAllByText("AI agent available")).toHaveLength(1);
    expect(screen.queryByText(/checkpoint|BC/i)).not.toBeInTheDocument();
  });

  it("lists at most five recent games and links to full statistics", () => {
    mockApp.catalog = sampleCatalog;
    mockApp.catalogError = null;
    mockApp.games = [
      makeRecord({ id: "g1", finishedAt: "2026-12-01T10:00:00.000Z" }),
      makeRecord({ id: "g2", finishedAt: "2026-12-02T10:00:00.000Z", won: false, attempts: 6 }),
      makeRecord({ id: "g3", finishedAt: "2026-12-03T10:00:00.000Z", attempts: 4 }),
      makeRecord({ id: "g4", finishedAt: "2026-12-04T10:00:00.000Z", assisted: true }),
      makeRecord({ id: "g5", finishedAt: "2026-12-05T10:00:00.000Z", attempts: 2 }),
      makeRecord({ id: "g6", finishedAt: "2026-11-30T10:00:00.000Z", won: false, attempts: 6 }),
    ];

    render(<HomeScreen />);

    expect(screen.getByRole("heading", { name: "Recent games" })).toBeInTheDocument();
    const items = document.querySelectorAll(".home-recent-item");
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveTextContent("05 Dec 2026");
    expect(items[4]).toHaveTextContent("01 Dec 2026");
    expect(screen.queryByText("30 Nov 2026")).not.toBeInTheDocument();
    expect(screen.queryByText("crane")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "All statistics" }));
    expect(mockApp.navigate).toHaveBeenCalledWith("stats");
  });

  it("shows Continue game on returning visit when an active session exists", () => {
    mockApp.catalog = sampleCatalog;
    mockApp.catalogError = null;
    mockApp.active = {
      sessionId: "sess-1",
      sessionToken: "tok-1",
      config: "en_5_normal",
      language: "en",
      finished: false,
    };

    render(<HomeScreen />);

    expect(screen.getByRole("button", { name: "Continue game" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue game" }));
    expect(mockApp.navigate).toHaveBeenCalledWith("game");
  });
});

import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GameRecord } from "../types";

const db = vi.hoisted(() => ({
  getAllGames: vi.fn(),
  getAllActivityDays: vi.fn(),
  putGame: vi.fn(),
  putGames: vi.fn(),
  putGamesWithActivityDays: vi.fn(),
  putActivityDay: vi.fn(),
  putActivityDays: vi.fn(),
  clearAllLocalData: vi.fn(),
}));

vi.mock("../lib/db", () => db);

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      catalog: () => new Promise(() => undefined),
      bcStatus: () => new Promise(() => undefined),
      getSession: () => new Promise(() => undefined),
    },
  };
});

import { AppProvider, useApp } from "./AppContext";

type Ctx = ReturnType<typeof useApp>;
let ctx: Ctx;

function Probe() {
  ctx = useApp();
  return (
    <div>
      <span data-testid="games">
        {ctx.games.map((game) => game.id).join(",")}
      </span>
      <span data-testid="days">{ctx.activityDays.join(",")}</span>
      <span data-testid="error">{ctx.gamesError ?? ""}</span>
      <span data-testid="toast">{ctx.toastState?.message ?? ""}</span>
    </div>
  );
}

function renderApp() {
  return render(
    <AppProvider>
      <Probe />
    </AppProvider>,
  );
}

function record(
  id: string,
  finishedAt = "2026-12-01T10:00:00.000Z",
): GameRecord {
  return {
    id,
    config: "en_5_normal",
    language: "en",
    length: 5,
    mode: "normal",
    won: true,
    attempts: 3,
    maxAttempts: 6,
    assisted: false,
    answer: "crane",
    guesses: [],
    finishedAt,
  };
}

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
    onchange: null,
  })) as typeof window.matchMedia;
  window.localStorage.clear();
  window.location.hash = "#/";
  for (const fn of Object.values(db)) fn.mockReset();
  db.getAllGames.mockResolvedValue([]);
  db.getAllActivityDays.mockResolvedValue([]);
  db.putGame.mockResolvedValue(undefined);
  db.putGames.mockResolvedValue(undefined);
  db.putGamesWithActivityDays.mockResolvedValue(undefined);
  db.putActivityDay.mockResolvedValue(undefined);
  db.putActivityDays.mockResolvedValue(undefined);
});

describe("AppProvider storage handling", () => {
  it("does not count today in the streak when the activity save fails", async () => {
    renderApp();
    await waitFor(() => expect(ctx.activityReady).toBe(true));
    db.putActivityDay.mockRejectedValueOnce(new Error("quota"));
    let saved = true;
    await act(async () => {
      saved = await ctx.recordActivity(new Date(2026, 11, 19, 12));
    });
    expect(saved).toBe(false);
    expect(screen.getByTestId("days").textContent).toBe("");
    expect(screen.getByTestId("toast").textContent).toMatch(
      /could not be saved/i,
    );
  });

  it("counts today once the activity save succeeds", async () => {
    renderApp();
    await waitFor(() => expect(ctx.activityReady).toBe(true));
    await act(async () => {
      await ctx.recordActivity(new Date(2026, 11, 19, 12));
    });
    expect(screen.getByTestId("days").textContent).toBe("2026-12-19");
  });

  it("reports a failed import and does not claim the games were saved", async () => {
    renderApp();
    await waitFor(() => expect(ctx.gamesReady).toBe(true));
    db.putGamesWithActivityDays.mockRejectedValueOnce(new Error("quota"));
    await act(async () => {
      await expect(ctx.importRecords([record("a")])).rejects.toThrow("quota");
    });
    expect(screen.getByTestId("error").textContent).not.toBe("");
    expect(screen.getByTestId("games").textContent).toBe("");
  });

  it("keeps a game finished while the first load is still running", async () => {
    let finishLoad: (value: GameRecord[]) => void = () => undefined;
    db.getAllGames.mockReturnValue(
      new Promise<GameRecord[]>((resolve) => (finishLoad = resolve)),
    );
    renderApp();
    await act(async () => {
      await ctx.addGame(record("new", "2026-12-19T10:00:00.000Z"));
    });
    await act(async () => {
      finishLoad([record("old")]);
    });
    await waitFor(() => expect(ctx.gamesReady).toBe(true));
    expect(screen.getByTestId("games").textContent).toBe("new,old");
  });

  it("does not reload every game when the language changes", async () => {
    renderApp();
    await waitFor(() => expect(ctx.gamesReady).toBe(true));
    expect(db.getAllGames).toHaveBeenCalledTimes(1);
    act(() => ctx.setLocale(ctx.locale === "ru" ? "en" : "ru"));
    await act(async () => undefined);
    expect(db.getAllGames).toHaveBeenCalledTimes(1);
    expect(ctx.gamesReady).toBe(true);
  });

  it("does not bring cleared data back when clearing during the first load", async () => {
    let finishLoad: (value: GameRecord[]) => void = () => undefined;
    db.getAllGames.mockReturnValue(
      new Promise<GameRecord[]>((resolve) => (finishLoad = resolve)),
    );
    db.getAllActivityDays.mockResolvedValue(["2026-12-01"]);
    db.clearAllLocalData.mockResolvedValue(undefined);
    renderApp();
    await act(async () => {
      await ctx.clearAllGames();
    });
    await act(async () => {
      finishLoad([record("old")]);
    });
    await waitFor(() => expect(ctx.gamesReady).toBe(true));
    expect(screen.getByTestId("games").textContent).toBe("");
    expect(screen.getByTestId("days").textContent).toBe("");
  });

  it("keeps a day recorded while an import was reading back", async () => {
    renderApp();
    await waitFor(() => expect(ctx.gamesReady).toBe(true));
    let releaseRead: (days: string[]) => void = () => undefined;
    db.getAllGames.mockResolvedValueOnce([record("imported")]);
    db.getAllActivityDays.mockReturnValueOnce(
      new Promise<string[]>((resolve) => (releaseRead = resolve)),
    );
    let importing: Promise<number> = Promise.resolve(0);
    await act(async () => {
      importing = ctx.importRecords([record("imported")]);
    });
    await act(async () => {
      await ctx.recordActivity(new Date(2026, 11, 19, 12));
    });
    await act(async () => {
      releaseRead(["2026-12-01"]);
      await importing;
    });
    expect(screen.getByTestId("days").textContent).toContain("2026-12-19");
    expect(screen.getByTestId("days").textContent).toContain("2026-12-01");
  });
});

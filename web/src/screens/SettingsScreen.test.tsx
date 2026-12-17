import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import type { GameRecord, Locale, ThemeMode } from "../types";

function sampleGame(id = "g1"): GameRecord {
  return {
    id,
    config: "en_5_normal",
    language: "en",
    length: 5,
    mode: "normal",
    answer: "CRANE",
    won: true,
    attempts: 3,
    maxAttempts: 6,
    assisted: false,
    aiPlayed: false,
    guesses: [],
    finishedAt: "2026-01-15T12:00:00Z",
  };
}

const mockApp = vi.hoisted(() => ({
  theme: "system" as ThemeMode,
  setTheme: vi.fn(),
  locale: "en" as Locale,
  setLocale: vi.fn(),
  t: (key: string, params?: Record<string, string | number>) =>
    translate("en", key as never, params),
  games: [] as GameRecord[],
  gamesError: null as string | null,
  reloadGames: vi.fn(),
  importRecords: vi.fn(async (records: GameRecord[]) => records.length),
  clearAllGames: vi.fn(async () => undefined),
  activityDays: [] as string[],
  toast: vi.fn(),
  canInstall: false,
  installed: false,
  install: vi.fn(async () => true),
}));

vi.mock("../context/AppContext", () => ({
  useApp: () => mockApp,
}));

import { SettingsScreen } from "./SettingsScreen";

describe("SettingsScreen", () => {
  beforeEach(() => {
    mockApp.locale = "en";
    mockApp.t = (key, params) => translate(mockApp.locale, key as never, params);
    mockApp.games = [sampleGame()];
    mockApp.activityDays = ["2026-01-15"];
    mockApp.canInstall = false;
    mockApp.installed = false;
    mockApp.toast.mockReset();
    mockApp.importRecords.mockClear();
    mockApp.clearAllGames.mockReset();
    mockApp.clearAllGames.mockResolvedValue(undefined);
    mockApp.install.mockClear();
  });

  it("imports valid current and legacy JSON exports and rejects corrupted files", async () => {
    const { container } = render(<SettingsScreen />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;

    const validFile = {
      text: async () =>
        JSON.stringify({
          schema: "wordleai-stats-v1",
          games: [sampleGame("g2")],
          activityDays: ["2026-01-16"],
        }),
    } as unknown as File;
    fireEvent.change(input, { target: { files: [validFile] } });
    await waitFor(() => expect(mockApp.importRecords).toHaveBeenCalledTimes(1));
    expect(mockApp.toast).toHaveBeenCalledWith("Imported 1 games.");

    const legacyFile = {
      text: async () => JSON.stringify([sampleGame("g3")]),
    } as unknown as File;
    fireEvent.change(input, { target: { files: [legacyFile] } });
    await waitFor(() => expect(mockApp.importRecords).toHaveBeenCalledTimes(2));

    const badFile = { text: async () => "{not json" } as unknown as File;
    fireEvent.change(input, { target: { files: [badFile] } });
    await waitFor(() =>
      expect(mockApp.toast).toHaveBeenCalledWith(
        "This file is not a valid WordleAI export.",
        "error",
      ),
    );
  });

  it("handles delete modal cancel, confirm, and storage error", async () => {
    render(<SettingsScreen />);

    fireEvent.click(screen.getByRole("button", { name: "Delete local statistics" }));
    expect(
      screen.getByText(/Any unfinished active game will remain resumable/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mockApp.clearAllGames).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete local statistics" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mockApp.clearAllGames).toHaveBeenCalledTimes(1));
    expect(mockApp.toast).toHaveBeenCalledWith("Local statistics cleared.");

    mockApp.clearAllGames.mockRejectedValueOnce(new Error("boom"));
    fireEvent.click(screen.getByRole("button", { name: "Delete local statistics" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(mockApp.toast).toHaveBeenCalledWith(
        "Could not save games in this browser. Check that storage is available and try again.",
        "error",
      ),
    );
  });

  it("renders all three PWA branches and factual privacy/offline info in EN and RU", () => {
    const { rerender } = render(<SettingsScreen />);
    expect(
      screen.getByText("Use your browser menu to add the app to the home screen."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Statistics are stored in your browser on this device."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/IndexedDB/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/service worker/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/client ID/i)).not.toBeInTheDocument();

    mockApp.canInstall = true;
    rerender(<SettingsScreen />);
    const installBtn = screen.getByRole("button", { name: "Install app" });
    fireEvent.click(installBtn);
    expect(mockApp.install).toHaveBeenCalledTimes(1);

    mockApp.installed = true;
    mockApp.locale = "ru";
    mockApp.t = (key, params) => translate("ru", key as never, params);
    rerender(<SettingsScreen />);
    expect(screen.getByText("Приложение установлено.")).toBeInTheDocument();
  });

  it("keeps pressed state and selected styling in sync for theme and language pills", () => {
    mockApp.theme = "dark";
    mockApp.locale = "ru";
    mockApp.t = (key, params) => translate("ru", key as never, params);

    const { rerender } = render(<SettingsScreen />);
    const dark = screen.getByRole("button", { name: "Тёмная" });
    const light = screen.getByRole("button", { name: "Светлая" });
    expect(dark).toHaveAttribute("aria-pressed", "true");
    expect(dark).toHaveClass("selected");
    expect(light).toHaveAttribute("aria-pressed", "false");
    expect(light).not.toHaveClass("selected");

    fireEvent.click(light);
    expect(mockApp.setTheme).toHaveBeenCalledWith("light");

    const russian = screen.getByRole("button", { name: "Русский" });
    expect(russian).toHaveAttribute("aria-pressed", "true");
    expect(russian).toHaveClass("selected");
    fireEvent.click(screen.getByRole("button", { name: "English" }));
    expect(mockApp.setLocale).toHaveBeenCalledWith("en");

    mockApp.theme = "system";
    mockApp.locale = "en";
    mockApp.t = (key, params) => translate("en", key as never, params);
    rerender(<SettingsScreen />);
    expect(screen.getByRole("button", { name: "System" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "System" })).toHaveClass("selected");
  });
});

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import type { GameRecord, Locale } from "../types";

const mockApp = vi.hoisted(() => ({
  t: (key: string, params?: Record<string, string | number>) =>
    translate("en", key as never, params),
  locale: "en" as Locale,
  navigate: vi.fn(),
  games: [] as GameRecord[],
  gamesError: null as string | null,
  reloadGames: vi.fn(),
  activityDays: [] as string[],
  streak: { current: 0, max: 0 },
}));

vi.mock("../context/AppContext", () => ({
  useApp: () => mockApp,
}));

import { StatsScreen } from "./StatsScreen";

describe("StatsScreen", () => {
  beforeEach(() => {
    mockApp.navigate.mockReset();
  });

  it("links to Settings for data management instead of duplicating export/import/clear", () => {
    render(<StatsScreen />);

    expect(screen.queryByRole("button", { name: /Export/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Import/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Delete local statistics/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Manage data" }));
    expect(mockApp.navigate).toHaveBeenCalledWith("settings");
  });

  it("keeps all four filters as labelled native selects", () => {
    render(<StatsScreen />);

    const selects = screen.getAllByRole("combobox");
    expect(selects).toHaveLength(4);
    expect(selects.every((select) => select.tagName === "SELECT")).toBe(true);
    for (const name of ["Language", "Length", "Rules", "Assistance type"]) {
      const select = screen.getByRole("combobox", { name });
      expect(select).toHaveValue("all");
    }
  });
});

import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import { homeRecordedGame } from "../lib/recordedGames";

const mockApp = vi.hoisted(() => ({
  catalog: null as unknown,
  catalogError: "Network request failed" as string | null,
  reloadCatalog: vi.fn(),
  bcStatus: null as unknown,
  bcError: "Network request failed" as string | null,
  reloadBC: vi.fn(),
  navigate: vi.fn(),
  setActiveGame: vi.fn(),
  locale: "en",
  t: (key: string, params?: Record<string, string | number>) =>
    translate("en", key as never, params),
  activityDays: [] as string[],
  activityReady: true,
  streak: { current: 0, max: 0 },
}));

vi.mock("../context/AppContext", () => ({
  useApp: () => mockApp,
}));

import { HomeScreen } from "./HomeScreen";

describe("HomeScreen recorded replay", () => {
  beforeEach(() => {
    mockApp.catalog = null;
    mockApp.catalogError = "Network request failed";
    mockApp.bcStatus = null;
    mockApp.bcError = "Network request failed";
  });

  it("renders a real recorded game without any API response", () => {
    render(<HomeScreen />);

    expect(screen.getByText("Recorded AI game")).toBeInTheDocument();
    expect(screen.getByText(homeRecordedGame.answer)).toBeInTheDocument();
    expect(screen.queryByText("LIVE")).not.toBeInTheDocument();
    expect(screen.getAllByRole("cell")).toHaveLength(
      homeRecordedGame.config.max_attempts * homeRecordedGame.config.word_length,
    );
  });
});

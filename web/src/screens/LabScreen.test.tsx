import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import type { BCStatus, Catalog, Config } from "../types";

const mockApp = vi.hoisted(() => ({
  catalog: null as unknown,
  catalogError: null as string | null,
  reloadCatalog: vi.fn(),
  bcStatus: null as unknown,
  bcError: null as string | null,
  reloadBC: vi.fn(),
  navigate: vi.fn(),
  locale: "en",
  t: (key: string, params?: Record<string, string | number>) =>
    translate("en", key as never, params),
}));

const solversMock = vi.hoisted(() => vi.fn());

vi.mock("../context/AppContext", () => ({
  useApp: () => mockApp,
}));

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: { ...actual.api, solvers: solversMock } };
});

import { RESEARCH_SITE_URL, SOURCE_REPO_URL } from "../lib/links";
import { labRecordedGame } from "../lib/recordedGames";
import { LabScreen } from "./LabScreen";

function config(name: string): Config {
  return {
    name,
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
}

const catalog: Catalog = {
  errors: [],
  languages: [{ id: "en", lengths: { "5": [config("en_5_normal")] } }],
};

const bcStatus: BCStatus = {
  primary: "bc",
  torch_available: true,
  models: [
    {
      config: "en_5_normal",
      available: true,
      reason: null,
      checkpoint: "models/bc_en5/bc_model.pt",
      parameters: 233443,
      architecture: {},
      training: {},
      best_epoch: 28,
      best_monitor_loss: 0.0634,
      observation_version: "wordle-ai/observation-v1",
    },
  ],
};

describe("LabScreen", () => {
  beforeEach(() => {
    solversMock.mockReset();
    solversMock.mockResolvedValue([]);
    mockApp.catalog = catalog;
    mockApp.bcStatus = bcStatus;
    mockApp.bcError = null;
    mockApp.navigate.mockReset();
  });

  it("tells the BC story and opens the demo", async () => {
    const user = userEvent.setup();
    render(<LabScreen />);

    expect(
      screen.getByRole("heading", { level: 1, name: /meet the agent behind the hints/i }),
    ).toBeInTheDocument();
    expect(screen.getByText("5,594")).toBeInTheDocument();
    expect(screen.getByText(/96\.3% of full trajectories are identical/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /watch the bc live demo/i }));
    expect(mockApp.navigate).toHaveBeenCalledWith("demo");
  });

  it("links to the research site and source safely", async () => {
    render(<LabScreen />);

    const researchLinks = screen.getAllByRole("link", { name: /explore the research/i });
    expect(researchLinks).toHaveLength(2);
    for (const link of researchLinks) {
      expect(link).toHaveAttribute("href", RESEARCH_SITE_URL);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }

    const source = screen.getByRole("link", { name: /source on github/i });
    expect(source).toHaveAttribute("href", SOURCE_REPO_URL);
    expect(source).toHaveAttribute("target", "_blank");
    await waitFor(() => expect(solversMock).toHaveBeenCalled());
  });

  it("keeps benchmark out of the product UI", async () => {
    render(<LabScreen />);

    expect(screen.queryByRole("tab", { name: /benchmark/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /run benchmark/i })).not.toBeInTheDocument();
    await waitFor(() => expect(solversMock).toHaveBeenCalledWith("en_5_normal"));
  });

  it("keeps the assistant available as a secondary tool", async () => {
    const user = userEvent.setup();
    render(<LabScreen />);

    expect(screen.getByRole("heading", { name: "Candidate assistant" })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Solvers" }));
    expect(screen.getByRole("heading", { name: "Solver inventory" })).toBeInTheDocument();
  });

  it("shows the recorded trajectory replay without API data", () => {
    mockApp.catalog = null;
    mockApp.catalogError = "Network request failed";
    render(<LabScreen />);

    expect(screen.getByText("Real trajectory example")).toBeInTheDocument();
    expect(screen.getByText(labRecordedGame.answer)).toBeInTheDocument();
  });
});

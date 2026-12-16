import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import type { BCStatus, Catalog, Config, Locale } from "../types";

const mockApp = vi.hoisted(() => ({
  catalog: null as unknown,
  catalogError: null as string | null,
  reloadCatalog: vi.fn(),
  bcStatus: null as unknown,
  bcError: null as string | null,
  reloadBC: vi.fn(),
  navigate: vi.fn(),
  locale: "en" as Locale,
  t: (key: string, params?: Record<string, string | number>) =>
    translate(mockApp.locale, key as never, params),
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
    mockApp.catalogError = null;
    mockApp.bcStatus = bcStatus;
    mockApp.bcError = null;
    mockApp.locale = "en";
    mockApp.navigate.mockReset();
  });

  it("renders the research question, verified results, 5-step BC pipeline, and opens Live Demo", async () => {
    const user = userEvent.setup();
    render(<LabScreen />);

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: /can a neural model imitate a wordle teacher algorithm\?/i,
      }),
    ).toBeInTheDocument();

    expect(screen.getByText("5,594")).toBeInTheDocument();
    expect(screen.getByText(/335\/348 games \(96\.3%\)/i)).toBeInTheDocument();

    const methodSection = document.getElementById("method");
    expect(methodSection).not.toBeNull();
    const methodSteps = within(methodSection as HTMLElement).getAllByRole("listitem");
    expect(methodSteps).toHaveLength(5);

    expect(screen.getByTestId("experiment-charts-container")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /open live demo/i }));
    expect(mockApp.navigate).toHaveBeenCalledWith("demo");
  });

  it("orders the 7 research sections sequentially", () => {
    const { container } = render(<LabScreen />);
    const root = container.querySelector(".lab-screen");
    expect(root).not.toBeNull();

    const sectionIds = Array.from((root as HTMLElement).children).map((el) => el.id);
    expect(sectionIds).toEqual([
      "research-question",
      "verified-results",
      "method",
      "live-demo",
      "experiment-results",
      "limitations",
      "research-materials",
    ]);
  });

  it("shows Hard Mode, Russian, and PPO in limitations", () => {
    render(<LabScreen />);
    const limits = document.getElementById("limitations");
    expect(limits).not.toBeNull();
    const scoped = within(limits as HTMLElement);

    expect(scoped.getByRole("heading", { name: /hard mode \(en_5_hard\)/i })).toBeInTheDocument();
    expect(scoped.getByRole("heading", { name: /russian word list \(ru_5_normal\)/i })).toBeInTheDocument();
    expect(scoped.getByRole("heading", { name: /ppo negative result \(en_5_normal\)/i })).toBeInTheDocument();
  });

  it("links to the research site and source safely using canonical constants", () => {
    render(<LabScreen />);

    const researchLink = screen.getByRole("link", { name: /open research site/i });
    expect(researchLink).toHaveAttribute("href", RESEARCH_SITE_URL);
    expect(researchLink).toHaveAttribute("target", "_blank");
    expect(researchLink).toHaveAttribute("rel", "noopener noreferrer");

    const sourceLink = screen.getByRole("link", { name: /source on github/i });
    expect(sourceLink).toHaveAttribute("href", SOURCE_REPO_URL);
    expect(sourceLink).toHaveAttribute("target", "_blank");
    expect(sourceLink).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("keeps the benchmark, assistant, solver inventory, and dictionaryNote out of the UI", () => {
    render(<LabScreen />);

    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /run benchmark/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /candidate assistant/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /solver inventory/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/licensing must be reviewed/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/lab\.dictionaryNote/i)).not.toBeInTheDocument();
    expect(solversMock).not.toHaveBeenCalled();
  });

  it("labels the recorded game as a saved replay even without API data", () => {
    mockApp.catalog = null;
    mockApp.catalogError = "Network request failed";
    render(<LabScreen />);

    expect(screen.getByText(/saved replay · recorded episode/i)).toBeInTheDocument();
    expect(screen.getByText(labRecordedGame.answer)).toBeInTheDocument();
  });

  it("supports RU locale strings cleanly without Cyrillic BC", () => {
    mockApp.locale = "ru";
    const { container } = render(<LabScreen />);

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: /можно ли обучить модель воспроизводить решения алгоритма-учителя в wordle\?/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/replay · сохранённая партия/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /открыть live demo/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /ограничения и отрицательные эксперименты/i })).toBeInTheDocument();

    const textContent = container.textContent ?? "";
    expect(textContent).not.toMatch(/\bВС\b/);
    expect(textContent).not.toMatch(/лицензирование нужно проверить/i);
  });
});

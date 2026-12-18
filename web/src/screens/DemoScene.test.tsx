import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import type { AISolve, BCStatus, Catalog, Config } from "../types";

const mockApp = vi.hoisted(() => ({
  catalog: null as unknown,
  catalogError: null as string | null,
  reloadCatalog: vi.fn(),
  bcStatus: null as unknown,
  bcError: null as string | null,
  reloadBC: vi.fn(),
  active: null as unknown,
  navigate: vi.fn(),
  locale: "en",
  t: (key: string, params?: Record<string, string | number>) =>
    translate("en", key as never, params),
}));

const solveMock = vi.hoisted(() => vi.fn());

vi.mock("../context/AppContext", () => ({
  useApp: () => mockApp,
}));

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: { ...actual.api, solve: solveMock } };
});

import { DemoScene } from "./DemoScene";

function config(name: string, language: string): Config {
  return {
    name,
    language,
    word_length: 5,
    mode: "normal",
    max_attempts: 6,
    n_answers: 100,
    n_guesses: 1000,
    alphabet: [..."abcdefghijklmnopqrstuvwxyz"],
    allow_repeat_guesses: false,
    rule_set: "classic_v1",
    letter_variants: {},
  };
}

const catalog: Catalog = {
  errors: [],
  languages: [
    { id: "en", lengths: { "5": [config("en_5_normal", "en")] } },
    { id: "ru", lengths: { "5": [config("ru_5_normal", "ru")] } },
  ],
};

const available: BCStatus = {
  primary: "bc",
  torch_available: true,
  models: [
    {
      config: "en_5_normal",
      available: true,
      reason: null,
      checkpoint: "models/bc_en5/bc_model.pt",
      parameters: 1000,
      architecture: {},
      training: {},
      best_epoch: 1,
      best_monitor_loss: 0.1,
      observation_version: "v1",
    },
    {
      config: "ru_5_normal",
      available: true,
      reason: null,
      checkpoint: "models/bc_ru5/bc_model.pt",
      parameters: 1000,
      architecture: {},
      training: {},
      best_epoch: 1,
      best_monitor_loss: 0.1,
      observation_version: "v1",
    },
  ],
};

const trajectory: AISolve = {
  config: config("en_5_normal", "en"),
  solver: "bc",
  role: "primary",
  model: "bc",
  model_label: "BC - trained behavioral-cloning agent",
  seed: 1,
  answer: "crane",
  status: "won",
  solved: true,
  attempts: 1,
  duration_s: 0.12,
  candidates_initial: 100,
  steps: [
    {
      guess: "crane",
      pattern: "22222",
      signals: [2, 2, 2, 2, 2],
      candidates_before: 100,
      candidates_after: 1,
      legal_actions_before: 1000,
      remaining_attempts: 5,
      entropy: null,
    },
  ],
};

describe("DemoScene", () => {
  beforeEach(() => {
    solveMock.mockReset();
    mockApp.catalog = catalog;
    mockApp.bcStatus = available;
    mockApp.bcError = null;
    mockApp.active = null;
    mockApp.navigate.mockReset();
  });

  it("runs a real BC request and can be stopped", async () => {
    const user = userEvent.setup();
    solveMock.mockResolvedValue(trajectory);
    render(<DemoScene />);

    const start = await screen.findByRole("button", { name: "Start" });
    await waitFor(() => expect(start).toBeEnabled());
    await user.click(start);

    expect(
      await screen.findByText("The AI agent is typing its guess"),
    ).toBeInTheDocument();
    expect(solveMock).toHaveBeenCalledWith(
      "en_5_normal",
      "bc",
      undefined,
      expect.any(AbortSignal),
    );

    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(
      await screen.findByText("Ready to run a real AI episode"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("The AI agent is typing its guess"),
    ).not.toBeInTheDocument();
  });

  it("resumes after the tab returns, but keeps a pause the user chose", async () => {
    const user = userEvent.setup();
    solveMock.mockResolvedValue(trajectory);
    render(<DemoScene />);
    const start = await screen.findByRole("button", { name: "Start" });
    await waitFor(() => expect(start).toBeEnabled());
    await user.click(start);
    await screen.findByRole("button", { name: "Pause" });

    const setHidden = (hidden: boolean) => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => hidden,
      });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
    };

    setHidden(true);
    expect(
      await screen.findByRole("button", { name: "Resume" }),
    ).toBeInTheDocument();
    setHidden(false);
    expect(
      await screen.findByRole("button", { name: "Pause" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(
      await screen.findByRole("button", { name: "Resume" }),
    ).toBeInTheDocument();
    setHidden(true);
    setHidden(false);
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
  });

  it("asks for the next episode while the finished one stays on screen for 5 seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      solveMock.mockResolvedValue(trajectory);
      render(<DemoScene />);
      const start = await screen.findByRole("button", { name: "Start" });
      await waitFor(() => expect(start).toBeEnabled());
      await user.click(start);
      expect(solveMock).toHaveBeenCalledTimes(1);

      // The finished game stays visible and the next request is already out.
      await waitFor(() => expect(solveMock).toHaveBeenCalledTimes(2), {
        timeout: 8000,
      });
      expect(
        await screen.findByText("The AI agent solved the word"),
      ).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(4000);
      });
      expect(
        screen.getByText("The AI agent solved the word"),
      ).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(1500);
      });
      await waitFor(() =>
        expect(
          screen.queryByText("The AI agent solved the word"),
        ).not.toBeInTheDocument(),
      );
      expect(screen.getByText("Secret word")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("aborts the running request when the configuration changes", async () => {
    let captured: AbortSignal | null = null;
    solveMock.mockImplementation(
      (
        _config: string,
        _solver: string,
        _seed?: number,
        signal?: AbortSignal,
      ) =>
        new Promise((_resolve, reject) => {
          captured = signal ?? null;
          signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );

    const user = userEvent.setup();
    render(<DemoScene />);

    const start = await screen.findByRole("button", { name: "Start" });
    await waitFor(() => expect(start).toBeEnabled());
    await user.click(start);

    expect(
      await screen.findByText("The AI agent is playing on the server…"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Game setup" }));
    await user.click(await screen.findByRole("option", { name: /Russian/ }));

    await waitFor(() => expect(captured?.aborted).toBe(true));
    expect(
      await screen.findByText("Ready to run a real AI episode"),
    ).toBeInTheDocument();
    expect(solveMock).toHaveBeenCalledTimes(1);
  });

  it("disables Start when no BC checkpoint is available", async () => {
    mockApp.bcStatus = {
      primary: "bc",
      torch_available: true,
      models: [
        { config: "en_5_normal", available: false, reason: "Not deployed" },
      ],
    };

    render(<DemoScene />);
    const start = await screen.findByRole("button", { name: "Start" });
    expect(start).toBeDisabled();
    expect(
      screen.getByText("The trained AI agent is not available"),
    ).toBeInTheDocument();
  });

  it("moves focus into the settings drawer once, not on every render", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<DemoScene />);
    await user.click(
      await screen.findByRole("button", { name: /change|setup|configure/i }),
    );

    const drawer = await screen.findByRole("dialog", { name: "Run settings" });
    const controls = drawer.querySelectorAll<HTMLElement>(
      "button, input, select, textarea",
    );
    expect(controls.length).toBeGreaterThan(1);
    expect(controls[0]).toHaveFocus();

    // A keyboard user moves on to another control while the demo keeps updating.
    controls[1].focus();
    rerender(<DemoScene />);
    rerender(<DemoScene />);
    expect(controls[1]).toHaveFocus();
  });
});

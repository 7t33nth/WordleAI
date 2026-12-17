import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { translate } from "../i18n";
import type { Catalog, Config } from "../types";

const mockApp = vi.hoisted(() => ({
  bcStatus: null as unknown,
  locale: "en",
  t: (key: string, params?: Record<string, string | number>) =>
    translate("en", key as never, params),
}));

vi.mock("../context/AppContext", () => ({
  useApp: () => mockApp,
}));

import { ConfigPicker } from "./ConfigPicker";

function config(overrides: Partial<Config> & Pick<Config, "name" | "language" | "word_length" | "mode">): Config {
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

const catalog: Catalog = {
  errors: [],
  languages: [
    {
      id: "en",
      lengths: {
        "4": [config({ name: "en_4_normal", language: "en", word_length: 4, mode: "normal" })],
        "5": [
          config({ name: "en_5_normal", language: "en", word_length: 5, mode: "normal" }),
          config({ name: "en_5_hard", language: "en", word_length: 5, mode: "hard" }),
          config({ name: "en_5_strict", language: "en", word_length: 5, mode: "strict_candidate" }),
        ],
      },
    },
    {
      id: "ru",
      lengths: {
        "5": [config({ name: "ru_5_normal", language: "ru", word_length: 5, mode: "normal" })],
      },
    },
  ],
};

function Harness({ initial, bcOnly = false }: { initial: string; bcOnly?: boolean }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <span data-testid="value">{value}</span>
      <ConfigPicker
        catalog={catalog}
        value={value}
        onChange={setValue}
        idPrefix="test"
        bcOnly={bcOnly}
      />
    </>
  );
}

describe("ConfigPicker", () => {
  beforeEach(() => {
    mockApp.bcStatus = null;
  });

  it("falls back to the nearest valid configuration in BC-only mode", async () => {
    mockApp.bcStatus = {
      primary: "bc",
      torch_available: true,
      models: [{ config: "en_5_normal", available: true }],
    };

    render(<Harness initial="en_5_strict" bcOnly />);

    await waitFor(() => expect(screen.getByTestId("value")).toHaveTextContent("en_5_normal"));
  });

  it("disables languages, lengths and modes without a BC checkpoint", () => {
    mockApp.bcStatus = {
      primary: "bc",
      torch_available: true,
      models: [{ config: "en_5_normal", available: true }],
    };

    render(<Harness initial="en_5_normal" bcOnly />);

    expect(screen.getByRole("option", { name: /English/ })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("option", { name: /Russian/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("option", { name: /4 letters/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("option", { name: /5 letters/ })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("option", { name: /Hard mode/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("option", { name: /Normal/ })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getAllByText(/No trained AI model/).length).toBeGreaterThanOrEqual(3);
  });

  it("hides locked lengths for Russian when only 5 letters are available and shows single word count", () => {
    render(<Harness initial="ru_5_normal" />);

    expect(screen.queryByRole("option", { name: /4 letters/ })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: /5 letters/ })).toBeInTheDocument();
    expect(screen.getByText("Russian currently supports 5-letter words only.")).toBeInTheDocument();
    expect(screen.getAllByText(/100 words/)).toHaveLength(1);
    expect(screen.getByText("Any word from the dictionary is allowed.")).toBeInTheDocument();
  });

  it("does not label a language with a misleading game count", () => {
    render(<Harness initial="en_5_normal" />);

    const english = screen.getByRole("option", { name: /^English/ });
    expect(english.querySelector("small")).toBeNull();
    expect(screen.queryByText(/Игр:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\d+ games\b/)).not.toBeInTheDocument();
  });

  it("moves the selected ARIA state and selected styling when the choice changes", async () => {
    render(<Harness initial="en_5_normal" />);

    const english = screen.getByRole("option", { name: /^English/ });
    const russian = screen.getByRole("option", { name: /^Russian/ });
    expect(english).toHaveAttribute("aria-selected", "true");
    expect(english).toHaveClass("selected");
    expect(russian).toHaveAttribute("aria-selected", "false");
    expect(russian).not.toHaveClass("selected");

    fireEvent.click(russian);

    await waitFor(() => expect(screen.getByTestId("value")).toHaveTextContent("ru_5_normal"));
    expect(screen.getByRole("option", { name: /^Russian/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("option", { name: /^Russian/ })).toHaveClass("selected");
    expect(screen.getByRole("option", { name: /^English/ })).not.toHaveClass("selected");
  });
});

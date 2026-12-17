import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import type { Config, Guess, Locale } from "../types";

const mockApp = vi.hoisted(() => ({
  locale: "en" as Locale,
  t: (key: string, params?: Record<string, string | number>) =>
    translate(mockApp.locale, key as never, params),
}));

vi.mock("../context/AppContext", () => ({
  useApp: () => mockApp,
}));

import { Board } from "./Board";
import { GameLegend } from "./GameLegend";
import { Keyboard } from "./Keyboard";

function setLocale(locale: Locale) {
  mockApp.locale = locale;
  mockApp.t = (key, params) => translate(locale, key as never, params);
}

const config: Config = {
  name: "test",
  language: "en",
  word_length: 5,
  mode: "normal",
  max_attempts: 6,
  n_answers: 10,
  n_guesses: 10,
  alphabet: [..."abcdefghijklmnopqrstuvwxyz"],
  allow_repeat_guesses: false,
  rule_set: "classic_v1",
  letter_variants: {},
};

const ruAlphabet = [..."абвгдежзийклмнопрстуфхцчшщъыьэюя"];

const ruConfig: Config = {
  ...config,
  name: "ru_5_normal",
  language: "ru",
  alphabet: ruAlphabet,
  letter_variants: { ё: "е" },
};

describe("Board", () => {
  beforeEach(() => setLocale("en"));

  it("renders an accessible grid and marks revealed tiles", () => {
    const guesses: Guess[] = [
      {
        word: "slate",
        pattern: "21010",
        signals: [2, 1, 0, 1, 0],
        candidates_before: 2315,
        candidates_after: 120,
      },
    ];
    render(
      <Board
        config={config}
        guesses={guesses}
        current="cr"
        status="in_progress"
        animateIndex={0}
        shake={false}
      />,
    );

    expect(screen.getByRole("grid", { name: "Game board" })).toBeInTheDocument();
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(6);
    expect(rows[0]).toHaveAttribute("aria-label", "Attempt 1 of 6");

    const cells = screen.getAllByRole("gridcell");
    expect(cells).toHaveLength(30);
    expect(cells[0]).toHaveClass("tile-green");
    expect(cells[0]).toHaveAttribute("data-state", "green");
    expect(cells[0]).toHaveAttribute("data-pattern", "2");
    expect(cells[0]).toHaveAttribute("aria-label", "s, on the right spot");
    expect(cells[1]).toHaveClass("tile-yellow");
    expect(cells[1]).toHaveAttribute("data-state", "yellow");
    expect(cells[1]).toHaveAttribute("aria-label", "l, in the word, wrong spot");
    expect(cells[2]).toHaveClass("tile-grey");
    expect(cells[2]).toHaveAttribute("data-state", "grey");
    expect(cells[2]).toHaveAttribute("aria-label", "a, not in the word");
    expect(cells[0]).toHaveTextContent("s");
    expect(cells[5]).toHaveTextContent("c");
    expect(cells[5]).toHaveAttribute("data-state", "filled");
    expect(cells[5]).toHaveAttribute("aria-label", "c, not checked yet");
    expect(cells[6]).toHaveTextContent("r");
    expect(cells[7]).toHaveTextContent("");
    expect(cells[7]).toHaveAttribute("data-state", "empty");
    expect(cells[7]).toHaveAttribute("aria-label", "empty");
  });

  it("localizes board labels and tile state cues in Russian", () => {
    setLocale("ru");
    const guesses: Guess[] = [
      {
        word: "слово",
        pattern: "21010",
        signals: [2, 1, 0, 1, 0],
        candidates_before: 100,
        candidates_after: 10,
      },
    ];
    render(
      <Board
        config={ruConfig}
        guesses={guesses}
        current=""
        status="in_progress"
        animateIndex={null}
        shake={false}
      />,
    );

    expect(screen.getByRole("grid", { name: "Игровое поле" })).toBeInTheDocument();
    expect(screen.getAllByRole("row")[0]).toHaveAttribute("aria-label", "Попытка 1 из 6");
    const cells = screen.getAllByRole("gridcell");
    expect(cells[0]).toHaveAttribute("aria-label", "с, на своём месте");
    expect(cells[1]).toHaveAttribute("aria-label", "л, есть в слове, но не на месте");
    expect(cells[2]).toHaveAttribute("aria-label", "о, нет в слове");
    expect(cells[5]).toHaveAttribute("aria-label", "пусто");
  });
});

describe("Keyboard", () => {
  beforeEach(() => setLocale("en"));

  it("reports key state, localized names and forwards presses", async () => {
    const user = userEvent.setup();
    const onKey = vi.fn();
    const guesses: Guess[] = [
      {
        word: "abc",
        pattern: "210",
        signals: [2, 1, 0],
        candidates_before: 26,
        candidates_after: 5,
      },
    ];
    const { container } = render(
      <Keyboard
        config={{ ...config, alphabet: ["a", "b", "c"] }}
        guesses={guesses}
        onKey={onKey}
        disabled={false}
      />,
    );

    expect(screen.getByRole("group", { name: "On-screen keyboard" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "a, on the right spot" })).toHaveAttribute(
      "data-state",
      "green",
    );
    expect(screen.getByRole("button", { name: "b, in the word, wrong spot" })).toHaveAttribute(
      "data-state",
      "yellow",
    );
    expect(screen.getByRole("button", { name: "c, not in the word" })).toHaveAttribute(
      "data-state",
      "grey",
    );

    const actionRow = container.querySelector(".keyboard-row:last-child");
    expect(actionRow).not.toBeNull();
    expect(within(actionRow as HTMLElement).getAllByRole("button")).toHaveLength(4);

    await user.click(screen.getByRole("button", { name: "a, on the right spot" }));
    await user.click(screen.getByRole("button", { name: "Enter" }));
    await user.click(screen.getByRole("button", { name: "Backspace" }));
    expect(onKey).toHaveBeenNthCalledWith(1, "a");
    expect(onKey).toHaveBeenNthCalledWith(2, "enter");
    expect(onKey).toHaveBeenNthCalledWith(3, "backspace");
  });

  it("keeps the 12-letter Russian row and places Enter and Backspace in the last row", () => {
    setLocale("ru");
    const onKey = vi.fn();
    const { container } = render(
      <Keyboard config={ruConfig} guesses={[]} onKey={onKey} disabled={false} />,
    );

    expect(screen.getByRole("group", { name: "Экранная клавиатура" })).toBeInTheDocument();
    const rows = [...container.querySelectorAll<HTMLElement>(".keyboard-row")];
    expect(rows).toHaveLength(3);

    const firstRow = within(rows[0]).getAllByRole("button");
    expect(firstRow).toHaveLength(12);
    expect(firstRow[0]).toHaveTextContent("й");
    expect(firstRow[11]).toHaveTextContent("ъ");

    const secondRow = within(rows[1]).getAllByRole("button");
    expect(secondRow).toHaveLength(11);
    expect(secondRow[0]).toHaveTextContent("ф");

    const lastRow = within(rows[2]).getAllByRole("button");
    expect(lastRow).toHaveLength(11);
    expect(lastRow[0]).toHaveAccessibleName("Ввод");
    expect(lastRow[0]).toHaveTextContent("Ввод");
    expect(lastRow[10]).toHaveAccessibleName("Стереть");
    expect(within(rows[2]).getAllByText("я", { selector: ".key-label" })).toHaveLength(1);

    const letters = container.querySelectorAll<HTMLElement>(".key[data-letter]");
    expect(letters).toHaveLength(32);
    expect(new Set([...letters].map((key) => key.dataset.letter)).size).toBe(32);
  });

  it("localizes Russian key state labels and disables all keys when requested", () => {
    setLocale("ru");
    const guesses: Guess[] = [
      {
        word: "йцуке",
        pattern: "21010",
        signals: [2, 1, 0, 1, 0],
        candidates_before: 100,
        candidates_after: 10,
      },
    ];
    render(
      <Keyboard config={ruConfig} guesses={guesses} onKey={vi.fn()} disabled />,
    );

    expect(screen.getByRole("button", { name: "й, на своём месте" })).toHaveAttribute(
      "data-state",
      "green",
    );
    expect(screen.getByRole("button", { name: "ц, есть в слове, но не на месте" })).toHaveAttribute(
      "data-state",
      "yellow",
    );
    expect(screen.getByRole("button", { name: "у, нет в слове" })).toHaveAttribute(
      "data-state",
      "grey",
    );
    expect(screen.getByRole("button", { name: "Ввод" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Стереть" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "я" })).toBeDisabled();
  });

  it("builds rows for an unknown alphabet without losing order", () => {
    const onKey = vi.fn();
    const { container } = render(
      <Keyboard
        config={{ ...config, language: "xx", alphabet: ["a", "b", "c"] }}
        guesses={[]}
        onKey={onKey}
        disabled={false}
      />,
    );
    const rows = [...container.querySelectorAll<HTMLElement>(".keyboard-row")];
    expect(rows).toHaveLength(1);
    expect(
      [...rows[0].querySelectorAll<HTMLElement>(".key[data-letter]")].map(
        (key) => key.dataset.letter,
      ),
    ).toEqual(["a", "b", "c"]);
  });
});

describe("GameLegend", () => {
  beforeEach(() => setLocale("en"));

  it("shows patterned swatches with text and numeric state labels", () => {
    const { rerender } = render(<GameLegend />);
    const list = screen.getByRole("list", { name: "Board and key state marks" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Correct");
    expect(items[0]).toHaveTextContent("2");
    expect(items[1]).toHaveTextContent("Present");
    expect(items[1]).toHaveTextContent("1");
    expect(items[2]).toHaveTextContent("Absent");
    expect(items[2]).toHaveTextContent("0");
    expect(items[0].querySelector(".legend-swatch")).toHaveClass("tile-green");
    expect(items[1].querySelector(".legend-swatch")).toHaveClass("tile-yellow");
    expect(items[2].querySelector(".legend-swatch")).toHaveClass("tile-grey");

    setLocale("ru");
    rerender(<GameLegend />);
    expect(screen.getByRole("list", { name: "Обозначения поля и клавиш" })).toBeInTheDocument();
    expect(screen.getByText("На месте")).toBeInTheDocument();
    expect(screen.getByText("Не на месте")).toBeInTheDocument();
    expect(screen.getByText("Нет буквы")).toBeInTheDocument();
  });
});

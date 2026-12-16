import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Config, Guess } from "../types";
import { Board } from "./Board";
import { Keyboard } from "./Keyboard";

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

describe("Board", () => {
  it("renders every row and marks revealed tiles", () => {
    const guesses: Guess[] = [{ word: "slate", pattern: "21010", signals: [2, 1, 0, 1, 0], candidates_before: 2315, candidates_after: 120 }];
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
    const cells = screen.getAllByRole("cell");
    expect(cells).toHaveLength(30);
    expect(cells[0]).toHaveClass("tile-green");
    expect(cells[1]).toHaveClass("tile-yellow");
    expect(cells[2]).toHaveClass("tile-grey");
    expect(cells[0]).toHaveTextContent("s");
    expect(cells[5]).toHaveTextContent("c");
    expect(cells[6]).toHaveTextContent("r");
    expect(cells[7]).toHaveTextContent("");
  });
});

describe("Keyboard", () => {
  it("reports key state and forwards presses", async () => {
    const user = userEvent.setup();
    const onKey = vi.fn();
    const guesses: Guess[] = [{ word: "abc", pattern: "210", signals: [2, 1, 0], candidates_before: 26, candidates_after: 5 }];
    render(
      <Keyboard config={{ ...config, alphabet: ["a", "b", "c"] }} guesses={guesses} onKey={onKey} disabled={false} />,
    );
    expect(screen.getByRole("button", { name: "a" })).toHaveAttribute("data-state", "green");
    expect(screen.getByRole("button", { name: "b" })).toHaveAttribute("data-state", "yellow");
    expect(screen.getByRole("button", { name: "c" })).toHaveAttribute("data-state", "grey");

    await user.click(screen.getByRole("button", { name: "a" }));
    await user.click(screen.getByRole("button", { name: "Enter" }));
    await user.click(screen.getByRole("button", { name: "Backspace" }));
    expect(onKey).toHaveBeenNthCalledWith(1, "a");
    expect(onKey).toHaveBeenNthCalledWith(2, "enter");
    expect(onKey).toHaveBeenNthCalledWith(3, "backspace");
  });
});

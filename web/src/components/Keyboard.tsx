import type { Config, Guess } from "../types";

const LAYOUTS: Record<string, string[]> = {
  en: ["qwertyuiop", "asdfghjkl", "zxcvbnm"],
  ru: ["йцукенгшщзхъ", "фывапролджэ", "ячсмитьбю"],
};

function layoutFor(config: Config): string[][] {
  const alphabet = new Set(config.alphabet);
  const base = LAYOUTS[config.language] ?? [];
  const rows = base
    .map((row) => [...row].filter((letter) => alphabet.has(letter)))
    .filter((row) => row.length > 0);
  const present = new Set(rows.flat());
  const leftovers = config.alphabet.filter((letter) => !present.has(letter));
  if (leftovers.length > 0) rows.push(leftovers);
  if (rows.length === 0) {
    const chunk = Math.max(1, Math.ceil(config.alphabet.length / 3));
    for (let index = 0; index < config.alphabet.length; index += chunk) {
      rows.push(config.alphabet.slice(index, index + chunk));
    }
  }
  return rows;
}

function keyStates(guesses: Guess[]): Map<string, number> {
  const states = new Map<string, number>();
  const rank: Record<string, number> = { "0": 1, "1": 2, "2": 3 };
  for (const guess of guesses) {
    [...guess.word].forEach((letter, index) => {
      const value = rank[guess.pattern[index] ?? "0"] ?? 1;
      if (value > (states.get(letter) ?? 0)) states.set(letter, value);
    });
  }
  return states;
}

export function Keyboard({
  config,
  guesses,
  onKey,
  disabled,
}: {
  config: Config;
  guesses: Guess[];
  onKey: (key: string) => void;
  disabled: boolean;
}) {
  const rows = layoutFor(config);
  const states = keyStates(guesses);
  const stateName = (value: number | undefined) =>
    value === 3 ? "green" : value === 2 ? "yellow" : value === 1 ? "grey" : "unused";

  return (
    <div className="keyboard" aria-label="On-screen keyboard">
      {rows.map((row, rowIndex) => (
        <div className="keyboard-row" key={rowIndex}>
          {row.map((letter) => (
            <button
              key={letter}
              type="button"
              className="key"
              data-state={stateName(states.get(letter))}
              onClick={() => onKey(letter)}
              disabled={disabled}
              aria-label={letter}
            >
              {letter}
            </button>
          ))}
        </div>
      ))}
      <div className="keyboard-row keyboard-actions">
        <button
          type="button"
          className="key key-action"
          onClick={() => onKey("enter")}
          disabled={disabled}
        >
          Enter
        </button>
        <button
          type="button"
          className="key key-action key-backspace"
          onClick={() => onKey("backspace")}
          disabled={disabled}
          aria-label="Backspace"
        >
          ⌫
        </button>
      </div>
    </div>
  );
}

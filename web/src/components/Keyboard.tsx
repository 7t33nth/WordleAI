import { useApp } from "../context/AppContext";
import type { TranslationKey } from "../i18n";
import type { Config, Guess } from "../types";
import { Icon } from "./Icon";

const LAYOUTS: Record<string, string[]> = {
  en: ["qwertyuiop", "asdfghjkl", "zxcvbnm"],
  ru: ["йцукенгшщзхъ", "фывапролджэ", "ячсмитьбю"],
};

type KeyState = "green" | "yellow" | "grey" | "unused";

const STATE_KEYS: Record<KeyState, TranslationKey> = {
  green: "game.keyStateGreen",
  yellow: "game.keyStateYellow",
  grey: "game.keyStateGrey",
  unused: "game.keyStateUnused",
};

function layoutFor(config: Config): string[][] {
  const alphabet = config.alphabet;
  const allowed = new Set(alphabet);
  const used = new Set<string>();
  const rows: string[][] = [];

  for (const baseRow of LAYOUTS[config.language] ?? []) {
    const row: string[] = [];
    for (const letter of baseRow) {
      if (!allowed.has(letter) || used.has(letter)) continue;
      used.add(letter);
      row.push(letter);
    }
    if (row.length > 0) rows.push(row);
  }

  const leftovers = alphabet.filter((letter) => !used.has(letter));

  if (rows.length === 0) {
    const rowCount = Math.max(1, Math.ceil(alphabet.length / 10));
    const rowLength = Math.max(1, Math.ceil(alphabet.length / rowCount));
    for (let index = 0; index < alphabet.length; index += rowLength) {
      rows.push(alphabet.slice(index, index + rowLength));
    }
    return rows;
  }

  const maxRowLength = Math.max(10, ...rows.map((row) => row.length));
  let cursor = 0;
  while (cursor < leftovers.length) {
    const lastRow = rows.length < 3 ? rows[rows.length - 1] : null;
    if (lastRow && lastRow.length < maxRowLength) {
      const take = Math.min(maxRowLength - lastRow.length, leftovers.length - cursor);
      lastRow.push(...leftovers.slice(cursor, cursor + take));
      cursor += take;
    } else {
      rows.push(leftovers.slice(cursor, cursor + 10));
      cursor += 10;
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

function stateName(value: number | undefined): KeyState {
  return value === 3 ? "green" : value === 2 ? "yellow" : value === 1 ? "grey" : "unused";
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
  const { t } = useApp();
  const rows = layoutFor(config);
  const states = keyStates(guesses);
  const renderedRows = rows.length > 0 ? rows : [[]];

  return (
    <div
      className="keyboard"
      role="group"
      aria-label={t("game.keyboardLabel")}
      lang={config.language}
    >
      {renderedRows.map((row, rowIndex) => {
        const isLastRow = rowIndex === renderedRows.length - 1;
        return (
          <div className="keyboard-row" key={rowIndex}>
            {isLastRow ? (
              <button
                type="button"
                className="key key-action key-enter"
                onClick={() => onKey("enter")}
                disabled={disabled}
                aria-label={t("game.keyEnter")}
              >
                <span aria-hidden="true">{t("game.keyEnter")}</span>
              </button>
            ) : null}
            {row.map((letter) => {
              const state = stateName(states.get(letter));
              const stateLabel = t(STATE_KEYS[state]);
              return (
                <button
                  key={letter}
                  type="button"
                  className="key"
                  data-state={state}
                  data-letter={letter}
                  onClick={() => onKey(letter)}
                  disabled={disabled}
                  aria-label={state === "unused" ? letter : `${letter}, ${stateLabel}`}
                >
                  <span className="key-label">{letter}</span>
                </button>
              );
            })}
            {isLastRow ? (
              <button
                type="button"
                className="key key-action key-backspace"
                onClick={() => onKey("backspace")}
                disabled={disabled}
                aria-label={t("game.keyBackspace")}
                title={t("game.keyBackspace")}
              >
                <Icon name="backspace" size={18} />
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

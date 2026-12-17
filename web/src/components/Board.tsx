import { useApp } from "../context/AppContext";
import type { TranslationKey } from "../i18n";
import type { Config, GameStatus, Guess } from "../types";

type TileState = "green" | "yellow" | "grey" | "empty";

const STATE_KEYS: Record<Exclude<TileState, "empty">, TranslationKey> = {
  green: "game.stateGreen",
  yellow: "game.stateYellow",
  grey: "game.stateGrey",
};

function signalState(signal: string): TileState {
  if (signal === "2") return "green";
  if (signal === "1") return "yellow";
  if (signal === "0") return "grey";
  return "empty";
}

export function Board({
  config,
  guesses,
  current,
  status,
  animateIndex,
  shake,
  readOnly = false,
}: {
  config: Config;
  guesses: Guess[];
  current: string;
  status: GameStatus;
  animateIndex: number | null;
  shake: boolean;
  readOnly?: boolean;
}) {
  const { t } = useApp();
  const rows = Array.from({ length: config.max_attempts }, (_, index) => index);
  const currentLetters = [...current];

  return (
    <div
      className={`board ${shake && !readOnly ? "shake" : ""} ${readOnly ? "board-readonly" : ""}`.trim()}
      style={{ ["--cols" as string]: config.word_length }}
      role="grid"
      aria-label={t("game.boardLabel")}
      aria-rowcount={config.max_attempts}
      aria-colcount={config.word_length}
      aria-readonly={readOnly || undefined}
      lang={config.language}
    >
      {rows.map((rowIndex) => {
        const guess = guesses[rowIndex];
        const isCurrent =
          !readOnly && !guess && rowIndex === guesses.length && status === "in_progress";
        const letters = guess
          ? [...guess.word]
          : isCurrent
            ? [
                ...currentLetters,
                ...Array.from(
                  { length: Math.max(0, config.word_length - currentLetters.length) },
                  () => "",
                ),
              ]
            : Array.from({ length: config.word_length }, () => "");
        const animate = !readOnly && animateIndex === rowIndex;
        const rowLabel = t("game.attemptsOf", {
          used: rowIndex + 1,
          max: config.max_attempts,
        });
        return (
          <div
            className="board-row"
            key={rowIndex}
            role="row"
            aria-rowindex={rowIndex + 1}
            aria-label={rowLabel}
          >
            {letters.map((letter, columnIndex) => {
              const state = guess ? signalState(guess.pattern[columnIndex] ?? "") : "empty";
              const tileLabel = letter
                ? state !== "empty"
                  ? `${letter}, ${t(STATE_KEYS[state])}`
                  : `${letter}, ${t("game.tileTyped")}`
                : t("game.tileEmpty");
              const dataState = state !== "empty" ? state : letter ? "filled" : "empty";
              return (
                <div
                  key={`${rowIndex}-${columnIndex}`}
                  className={[
                    "tile",
                    letter ? "filled" : "",
                    state !== "empty" ? `tile-${state}` : "",
                    animate ? "reveal" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  style={animate ? { animationDelay: `${columnIndex * 70}ms` } : undefined}
                  role="gridcell"
                  aria-colindex={columnIndex + 1}
                  aria-label={tileLabel}
                  data-state={dataState}
                  data-pattern={guess ? (guess.pattern[columnIndex] ?? "") : undefined}
                >
                  {letter}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

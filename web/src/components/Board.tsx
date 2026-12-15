import type { Config, GameStatus, Guess } from "../types";

function signalState(signal: string): "green" | "yellow" | "grey" | "empty" {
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
  const rows = Array.from({ length: config.max_attempts }, (_, index) => index);
  const currentLetters = [...current];

  return (
    <div
      className={`board ${shake && !readOnly ? "shake" : ""} ${readOnly ? "board-readonly" : ""}`.trim()}
      style={{ ["--cols" as string]: config.word_length }}
      aria-label="Game board"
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
        return (
          <div className="board-row" key={rowIndex} role="row">
            {letters.map((letter, columnIndex) => {
              const state = guess ? signalState(guess.pattern[columnIndex] ?? "") : "empty";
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
                  role="cell"
                  aria-label={letter ? `${letter} ${state}` : "empty"}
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

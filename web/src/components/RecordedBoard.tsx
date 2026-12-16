import { useApp } from "../context/AppContext";
import type { AISolve, Guess } from "../types";
import { Board } from "./Board";

export function RecordedBoard({
  game,
  label,
  className = "",
  hideLabel = false,
}: {
  game: AISolve;
  label: string;
  className?: string;
  hideLabel?: boolean;
}) {
  const { t } = useApp();
  const guesses: Guess[] = game.steps.map((step) => ({
    word: step.guess,
    pattern: step.pattern,
    signals: step.signals,
    candidates_before: step.candidates_before,
    candidates_after: step.candidates_after,
  }));

  return (
    <div className={`recorded-board ${className}`.trim()}>
      {!hideLabel ? (
        <div className="recorded-board-head">
          <span className="recorded-board-label">{label}</span>
        </div>
      ) : null}
      <div className="recorded-board-board">
        <Board
          config={game.config}
          guesses={guesses}
          current=""
          status={game.status}
          animateIndex={null}
          shake={false}
          readOnly
        />
      </div>
      <div className="recorded-board-foot">
        <span>{t("common.answer")}</span>
        <strong>{game.answer}</strong>
      </div>
    </div>
  );
}

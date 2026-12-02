import { useApp } from "../context/AppContext";
import { recordFromState } from "../lib/records";
import { emojiGrid, shareText } from "../lib/stats";
import type { GameState } from "../types";

export function GameResult({
  state,
  onNext,
  onHome,
  onDaily,
  onCopy,
  copied,
}: {
  state: GameState;
  onNext: () => void;
  onHome: () => void;
  onDaily?: () => void;
  onCopy: (text: string) => void;
  copied: boolean;
}) {
  const { t, locale } = useApp();
  if (state.status === "in_progress") return null;
  const record = recordFromState(state);
  const won = state.status === "won";

  return (
    <section className={`result-card ${won ? "result-won" : "result-lost"}`} aria-live="polite">
      <div className="result-heading">
        <h2>{won ? t("game.wonTitle") : t("game.lostTitle")}</h2>
        <span className={`badge ${won ? "badge-success" : "badge-danger"}`}>
          {won ? t("common.won") : t("common.lost")}
        </span>
      </div>
      <p>
        {won
          ? t("game.wonBody", { n: state.attempts_used })
          : t("game.lostBody", { answer: state.answer ?? "—" })}
      </p>
      {state.assisted ? <span className="badge badge-assisted">{t("game.assistedBadge")}</span> : null}
      {record ? (
        <pre className="emoji-result" aria-label="Result grid">
          {emojiGrid(record)}
        </pre>
      ) : null}
      <div className="result-actions">
        {state.kind === "daily" ? (
          onDaily ? (
            <button type="button" className="button button-primary" onClick={onDaily}>
              {t("game.dailyNext")}
            </button>
          ) : null
        ) : (
          <button type="button" className="button button-primary" onClick={onNext}>
            {t("game.nextGame")}
          </button>
        )}
        <button
          type="button"
          className="button button-secondary"
          onClick={() => {
            if (record) onCopy(shareText(record, locale));
          }}
        >
          {copied ? t("common.copied") : t("game.copyResult")}
        </button>
        <button type="button" className="button button-ghost" onClick={onHome}>
          {t("game.changeSettings")}
        </button>
      </div>
    </section>
  );
}

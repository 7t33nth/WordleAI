import { useApp } from "../context/AppContext";
import { recordFromState } from "../lib/records";
import { pluralKey } from "../lib/plural";
import { emojiGrid, shareText } from "../lib/stats";
import type { GameState } from "../types";
import { Icon } from "./Icon";

export function GameResult({
  state,
  onNext,
  onHome,
  onCopy,
  copied,
}: {
  state: GameState;
  onNext: () => void;
  onHome: () => void;
  onCopy: (text: string) => void;
  copied: boolean;
}) {
  const { t, locale } = useApp();
  if (state.status === "in_progress") return null;
  const record = recordFromState(state);
  const won = state.status === "won";

  return (
    <section className={`result-card ${won ? "result-won" : "result-lost"}`} aria-live="polite">
      <div className="result-hero">
        <span className="result-icon" aria-hidden="true">
          <Icon name={won ? "trophy" : "target"} size={22} />
        </span>
        <div>
          <p className="eyebrow">{won ? t("common.won") : t("common.lost")}</p>
          <h2>{won ? t("game.wonTitle") : t("game.lostTitle")}</h2>
        </div>
      </div>
      <p className="result-body">
        {won
          ? t(
              pluralKey(locale, state.attempts_used, {
                one: "game.wonBodyOne",
                few: "game.wonBodyFew",
                many: "game.wonBodyMany",
              }),
              { n: state.attempts_used },
            )
          : t("game.lostBody", { answer: state.answer ?? "—" })}
      </p>
      {won ? (
        <p className="result-answer">
          {t("game.answerWas", { answer: state.answer ?? "—" })}
        </p>
      ) : null}
      {state.assisted ? <span className="badge badge-assisted">{t("game.assistedBadge")}</span> : null}
      {record ? (
        <pre className="emoji-result" aria-label="Result grid">
          {emojiGrid(record)}
        </pre>
      ) : null}
      <div className="result-actions">
        <button type="button" className="button button-primary" onClick={onNext}>
          <Icon name="refresh" size={15} />
          {t("game.nextGame")}
        </button>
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

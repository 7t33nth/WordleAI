import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { useApp } from "../context/AppContext";
import { formatDecimal, pluralKey } from "../lib/plural";
import type { AISolve, AIStep, Config, Locale } from "../types";
import { Loading } from "./Feedback";
import { Modal } from "./Modal";

function signalState(signal: number): string {
  return signal === 2 ? "green" : signal === 1 ? "yellow" : "grey";
}

function StepRow({
  step,
  index,
  locale,
  bitLabel,
}: {
  step: AIStep;
  index: number;
  locale: Locale;
  bitLabel: string;
}) {
  return (
    <div className="ai-step">
      <span className="ai-step-index">{index + 1}</span>
      <div className="ai-step-tiles">
        {[...step.guess].map((letter, position) => (
          <span key={position} className={`mini-tile tile-${signalState(step.signals[position] ?? 0)}`}>
            {letter}
          </span>
        ))}
      </div>
      <div className="ai-step-meta">
        <span>
          {step.candidates_before} → {step.candidates_after}
        </span>
        {step.entropy !== null ? (
          <span>
            {formatDecimal(step.entropy, locale)} {bitLabel}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function AISolverPanel({
  config,
  onClose,
}: {
  config: Config;
  onClose: () => void;
}) {
  const { t, locale } = useApp();
  const [result, setResult] = useState<AISolve | null>(null);
  const [visible, setVisible] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async () => {
    setLoading(true);
    setError(null);
    setResult(null);
    setVisible(0);
    try {
      const value = await api.solve(config.name, "bc");
      setResult(value);
    } catch (caught) {
      setError(errorMessage(caught, t));
    } finally {
      setLoading(false);
    }
  }, [config.name, t]);

  useEffect(() => {
    if (!result) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || result.steps.length === 0) {
      setVisible(result.steps.length);
      return;
    }
    setVisible(1);
    const timer = window.setInterval(() => {
      setVisible((current) => {
        if (current >= result.steps.length) {
          window.clearInterval(timer);
          return current;
        }
        return current + 1;
      });
    }, 650);
    return () => window.clearInterval(timer);
  }, [result]);

  const complete = result !== null && visible >= result.steps.length;

  return (
    <Modal title={t("game.aiTitle")} onClose={onClose} closeLabel={t("common.close")}>
      <p className="muted">{t("game.aiBody")}</p>
      <p>
        <span className="badge">{t("game.aiSeparate")}</span>
      </p>

      {loading ? <Loading label={t("lab.running")} /> : null}
      {error ? <div className="error-box">{error}</div> : null}

      {!result && !loading ? (
        <button type="button" className="button button-primary" onClick={() => void run()}>
          {t("game.aiRun")}
        </button>
      ) : null}

      {result ? (
        <div className="ai-result">
          <p>
            <span className="badge badge-success">{t("home.heroAgent")}</span>
          </p>
          <div className="ai-progress">
            <div
              className="ai-progress-bar"
              style={{ width: `${(visible / Math.max(1, result.steps.length)) * 100}%` }}
            />
          </div>
          <div className="ai-steps">
            {result.steps.slice(0, visible).map((step, index) => (
              <StepRow
                key={`${step.guess}-${index}`}
                step={step}
                index={index}
                locale={locale}
                bitLabel={t("common.bit")}
              />
            ))}
          </div>

          {complete ? (
            <div className={`ai-summary ${result.solved ? "result-won" : "result-lost"}`}>
              <strong>
                {result.solved
                  ? t(
                      pluralKey(locale, result.attempts, {
                        one: "game.aiSolvedOne",
                        few: "game.aiSolvedFew",
                        many: "game.aiSolvedMany",
                      }),
                      { n: result.attempts },
                    )
                  : t(
                      pluralKey(locale, result.attempts, {
                        one: "game.aiFailedOne",
                        few: "game.aiFailedFew",
                        many: "game.aiFailedMany",
                      }),
                      { n: result.attempts },
                    )}
              </strong>
              <p>
                {t("game.aiAnswer")}: <strong>{result.answer}</strong>
              </p>
              <p className="muted">
                {t("game.aiDuration", { value: formatDecimal(result.duration_s, locale) })}
              </p>
              <button type="button" className="button button-secondary" onClick={() => void run()}>
                {t("game.aiAgain")}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

import { useEffect, useState } from "react";
import { useApp } from "../context/AppContext";
import { api, findConfig } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { firstConfigName } from "../lib/format";
import type { Analyze, Config } from "../types";
import { ErrorBox, Loading } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { ConfigPicker } from "../components/ConfigPicker";

function signalClass(signal: number): string {
  return signal === 2 ? "green" : signal === 1 ? "yellow" : "grey";
}

export function AssistantScreen() {
  const { t, catalog, catalogError, reloadCatalog, bcError, reloadBC } = useApp();

  const [configName, setConfigName] = useState("");
  const [word, setWord] = useState("");
  const [signals, setSignals] = useState<number[]>([]);
  const [feedback, setFeedback] = useState<{ word: string; signals: number[] }[]>([]);
  const [analysis, setAnalysis] = useState<Analyze | null>(null);
  const [analyzeLoading, setAnalyzeLoading] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  useEffect(() => {
    if (!catalog || configName) return;
    const preferred = findConfig(catalog, "en_5_normal") ? "en_5_normal" : firstConfigName(catalog);
    setConfigName(preferred);
  }, [catalog, configName]);

  const config: Config | null = catalog && configName ? findConfig(catalog, configName) : null;

  useEffect(() => {
    if (!config) return;
    setSignals(Array.from({ length: config.word_length }, () => 0));
    setWord("");
    setFeedback([]);
    setAnalysis(null);
    setAnalyzeError(null);
  }, [config]);

  const runAnalysis = async (nextFeedback: { word: string; signals: number[] }[]) => {
    if (!config) return;
    setAnalyzeLoading(true);
    setAnalyzeError(null);
    try {
      const value = await api.analyze(config.name, nextFeedback, true);
      setAnalysis(value);
    } catch (caught) {
      setAnalyzeError(errorMessage(caught, t));
    } finally {
      setAnalyzeLoading(false);
    }
  };

  const addFeedback = () => {
    if (!config) return;
    const entry = { word: word.trim().toLocaleLowerCase(), signals: [...signals] };
    const next = [...feedback, entry];
    setFeedback(next);
    setWord("");
    setSignals(Array.from({ length: config.word_length }, () => 0));
    void runAnalysis(next);
  };

  const undo = () => {
    const next = feedback.slice(0, -1);
    setFeedback(next);
    if (next.length === 0) {
      setAnalysis(null);
      setAnalyzeError(null);
    } else {
      void runAnalysis(next);
    }
  };

  const reset = () => {
    if (!config) return;
    setFeedback([]);
    setAnalysis(null);
    setAnalyzeError(null);
    setWord("");
    setSignals(Array.from({ length: config.word_length }, () => 0));
  };

  if (!catalog) {
    return (
      <div className="screen lab-screen assistant-screen">
        <section className="lab-hero">
          <div className="lab-hero-copy">
            <h1>{t("assistant.heroTitle")}</h1>
            <p className="lab-hero-body">{t("assistant.heroBody")}</p>
          </div>
        </section>
        {catalogError ? (
          <ErrorBox message={catalogError} actionLabel={t("common.retry")} onAction={reloadCatalog} />
        ) : (
          <Loading label={t("common.loading")} />
        )}
      </div>
    );
  }

  return (
    <div className="screen lab-screen assistant-screen">
      <section className="lab-hero">
        <div className="lab-hero-copy">
          <h1>{t("assistant.heroTitle")}</h1>
          <p className="lab-hero-body">{t("assistant.heroBody")}</p>
        </div>
      </section>

      {bcError ? (
        <ErrorBox message={bcError} actionLabel={t("common.retry")} onAction={reloadBC} />
      ) : null}

      <section className="card lab-section" id="assistant-tools">
        <div className="section-heading">
          <div>
            <h2>{t("assistant.assistantTitle")}</h2>
          </div>
          <p className="muted small">{t("assistant.assistantBody")}</p>
        </div>

        <ConfigPicker
          catalog={catalog}
          value={configName}
          onChange={setConfigName}
          idPrefix="assistant"
        />

        {config ? (
          <div className="lab-tool-body">
            <div className="lab-assistant-grid">
              <div className="assistant-input card card-inset">
                <label className="field">
                  <span>{t("assistant.word")}</span>
                  <input
                    type="text"
                    value={word}
                    maxLength={config.word_length}
                    placeholder={t("assistant.guessExample")}
                    onChange={(event) => setWord(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        if (word.trim().length === config.word_length) addFeedback();
                      }
                    }}
                  />
                </label>
                <div className="signal-preview" aria-label={t("assistant.signals")}>
                  {signals.map((signal, index) => (
                    <button
                      key={index}
                      type="button"
                      className={`mini-tile signal-tile tile-${signalClass(signal)}`}
                      onClick={() =>
                        setSignals((current) =>
                          current.map((value, position) =>
                            position === index ? (value + 1) % 3 : value,
                          ),
                        )
                      }
                      aria-label={`${t("assistant.signals")} ${index + 1}: ${signalClass(signal)}`}
                    >
                      {word[index] ?? "·"}
                    </button>
                  ))}
                </div>
                <p className="muted small">{t("assistant.signalHint")}</p>
                <div className="button-row">
                  <button
                    type="button"
                    className="button button-primary"
                    onClick={addFeedback}
                    disabled={word.trim().length !== config.word_length || analyzeLoading}
                  >
                    {t("assistant.addResult")}
                  </button>
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={undo}
                    disabled={feedback.length === 0}
                  >
                    {t("common.undo")}
                  </button>
                  <button type="button" className="button button-ghost" onClick={reset}>
                    {t("common.reset")}
                  </button>
                </div>
              </div>

              <div className="assistant-output">
                {analyzeError ? <ErrorBox message={analyzeError} /> : null}
                {analyzeLoading ? <Loading label={t("common.loading")} /> : null}

                {analysis ? (
                  <div className="analysis">
                    <div className="stat-grid">
                      <div className="stat-card">
                        <span className="stat-value">{analysis.candidates_total}</span>
                        <span className="stat-label">{t("assistant.candidates")}</span>
                      </div>
                      <div className="stat-card">
                        <span className="stat-value">{analysis.legal_guesses}</span>
                        <span className="stat-label">{t("assistant.legalGuesses")}</span>
                      </div>
                    </div>
                    <p className="muted small">
                      {t("assistant.candidatesTotal", { n: analysis.candidates_total })}
                    </p>

                    {analysis.hint ? (
                      <div className="hint-card">
                        <div>
                          <p className="eyebrow">{t("assistant.hint")}</p>
                          <p className="hint-word">{analysis.hint.word}</p>
                          <p className="muted small">
                            {analysis.hint.candidates !== undefined
                              ? t("game.hintCandidates", { n: analysis.hint.candidates })
                              : null}
                          </p>
                        </div>
                      </div>
                    ) : analysis.hint_unavailable_reason ? (
                      <div className="notice notice-warning">
                        <strong>{t("assistant.hintUnavailable")}</strong>
                        <p className="muted small">{analysis.hint_unavailable_reason}</p>
                      </div>
                    ) : null}

                    <h3>{t("assistant.analysis")}</h3>
                    <ul className="analysis-records">
                      {analysis.records.map((record, index) => (
                        <li key={`${record.word}-${index}`}>
                          <span className="mono">{record.word}</span>
                          <span className="mono">{record.pattern}</span>
                          <span className="muted small">
                            {record.candidates_before} → {record.candidates_after}
                          </span>
                        </li>
                      ))}
                    </ul>

                    <h3>{t("assistant.candidateList")}</h3>
                    {analysis.candidates.length === 0 ? (
                      <p className="muted">{t("assistant.emptyCandidates")}</p>
                    ) : (
                      <div className="candidate-list">
                        {analysis.candidates.map((candidate) => (
                          <span key={candidate} className="candidate">
                            {candidate}
                          </span>
                        ))}
                        {analysis.candidates_total > analysis.candidates.length ? (
                          <span className="candidate muted">
                            +{analysis.candidates_total - analysis.candidates.length}
                          </span>
                        ) : null}
                      </div>
                    )}
                  </div>
                ) : !analyzeLoading ? (
                  <div className="lab-placeholder">
                    <span aria-hidden="true">
                      <Icon name="spark" size={22} />
                    </span>
                    <p className="muted small">{t("assistant.assistantBody")}</p>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}

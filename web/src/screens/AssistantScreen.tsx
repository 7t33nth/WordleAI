import { useEffect, useState } from "react";
import { useApp } from "../context/AppContext";
import { api, findConfig } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { firstConfigName } from "../lib/format";
import type { Analyze, Config } from "../types";
import { ErrorBox, Loading } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { ConfigPicker } from "../components/ConfigPicker";

type Tab = "assistant" | "solvers";

function signalClass(signal: number): string {
  return signal === 2 ? "green" : signal === 1 ? "yellow" : "grey";
}

export function AssistantScreen() {
  const {
    t,
    locale,
    catalog,
    catalogError,
    reloadCatalog,
    bcStatus,
    bcError,
    reloadBC,
    navigate,
  } = useApp();
  
  const [configName, setConfigName] = useState("");
  const [solvers, setSolvers] = useState<{key: string; label: string; role: string; available: boolean; reason?: string}[]>([]);
  const [solverError, setSolverError] = useState<string | null>(null);

  const [word, setWord] = useState("");
  const [signals, setSignals] = useState<number[]>([]);
  const [feedback, setFeedback] = useState<{ word: string; signals: number[] }[]>([]);
  const [analysis, setAnalysis] = useState<Analyze | null>(null);
  const [analyzeLoading, setAnalyzeLoading] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  const [tab, setTab] = useState<Tab>("assistant");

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

  useEffect(() => {
    if (!configName) return;
    let cancelled = false;
    setSolverError(null);
    api
      .solvers(configName)
      .then((value) => {
        if (!cancelled) setSolvers(value);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setSolverError(errorMessage(caught, t));
      });
    return () => {
      cancelled = true;
    };
  }, [configName, t]);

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

  const msUnit = t("common.ms");
  const agentOnline = bcStatus?.models.some((model) => model.available) ?? false;

  if (!catalog) {
    return (
      <div className="screen assistant-screen">
        <section className="assistant-hero">
          <div className="assistant-hero-copy">
            <h1>{t("assistant.heroTitle")}</h1>
            <p className="assistant-hero-body">{t("assistant.heroBody")}</p>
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
    <div className="screen assistant-screen">
      <section className="assistant-hero">
        <div className="assistant-hero-copy">
          <h1>{t("assistant.heroTitle")}</h1>
          <p className="assistant-hero-body">{t("assistant.heroBody")}</p>
        </div>
      </section>

      {bcError ? (
        <ErrorBox message={bcError} actionLabel={t("common.retry")} onAction={reloadBC} />
      ) : null}

      <div className="assistant-tools" id="assistant-tools">
        <div className="section-heading">
          <div>
            <h2>{t("assistant.toolsTitle")}</h2>
          </div>
          <p className="muted small">{t("assistant.toolsBody")}</p>
        </div>

        <div className="tabs" role="tablist" aria-label={t("assistant.toolsTitle")}>
          {(["assistant", "solvers"] as const).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={tab === item}
              className={`tab ${tab === item ? "selected" : ""}`}
              onClick={() => setTab(item)}
            >
              <Icon name={item === "assistant" ? "spark" : "layers"} size={15} />
              {t(`assistant.tab.${item}`)}
            </button>
          ))}
        </div>

        <ConfigPicker
          catalog={catalog}
          value={configName}
          onChange={setConfigName}
          idPrefix="assistant"
        />

        {solverError ? <ErrorBox message={solverError} /> : null}

        {tab === "assistant" && config ? (
          <div className="assistant-tool-body">
            <div className="assistant-intro">
              <h3>{t("assistant.assistantTitle")}</h3>
              <p className="muted">{t("assistant.assistantBody")}</p>
            </div>

            <div className="assistant-grid">
              <div className="assistant-input card card-inset">
                <label className="field">
                  <span>{t("lab.word")}</span>
                  <input
                    type="text"
                    value={word}
                    maxLength={config.word_length}
                    placeholder={t("lab.guessExample")}
                    onChange={(event) => setWord(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        if (word.trim().length === config.word_length) addFeedback();
                      }
                    }}
                  />
                </label>
                <div className="signal-preview" aria-label={t("lab.signals")}>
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
                      aria-label={`${t("lab.signals")} ${index + 1}: ${signalClass(signal)}`}
                    >
                      {word[index] ?? "·"}
                    </button>
                  ))}
                </div>
                <p className="muted small">{t("lab.signalHint")}</p>
                <div className="button-row">
                  <button
                    type="button"
                    className="button button-primary"
                    onClick={addFeedback}
                    disabled={word.trim().length !== config.word_length || analyzeLoading}
                  >
                    {t("lab.addFeedback")}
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
                        <span className="stat-label">{t("lab.candidates")}</span>
                      </div>
                      <div className="stat-card">
                        <span className="stat-value">{analysis.legal_guesses}</span>
                        <span className="stat-label">{t("lab.legalGuesses")}</span>
                      </div>
                    </div>
                    <p className="muted small">
                      {t("lab.candidatesTotal", { n: analysis.candidates_total })}
                    </p>

                    {analysis.hint ? (
                      <div className="hint-card">
                        <div>
                          <p className="eyebrow">{analysis.hint.model_label || t("lab.hint")}</p>
                          <p className="hint-word">{analysis.hint.word}</p>
                          <p className="muted small">
                            {analysis.hint.entropy !== null
                              ? `${t("game.hintEntropy", { value: analysis.hint.entropy.toFixed(2) })} · `
                              : null}
                            {t("game.hintCandidates", { n: analysis.hint.candidates })}
                          </p>
                        </div>
                      </div>
                    ) : analysis.hint_unavailable_reason ? (
                      <div className="notice notice-warning">
                        <strong>{t("lab.hintUnavailable")}</strong>
                        <p className="muted small">{analysis.hint_unavailable_reason}</p>
                      </div>
                    ) : null}

                    <h3>{t("lab.analysis")}</h3>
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

                    <h3>{t("lab.candidateList")}</h3>
                    {analysis.candidates.length === 0 ? (
                      <p className="muted">{t("lab.emptyCandidates")}</p>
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
                  <div className="assistant-placeholder">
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

        {tab === "solvers" ? (
          <div className="assistant-tool-body">
            <div className="assistant-intro">
              <h3>{t("assistant.solversTitle")}</h3>
              <p className="muted">{t("assistant.solversBody")}</p>
            </div>
            <ul className="solver-list">
              {solvers.map((solver) => (
                <li key={solver.key} className="solver-item">
                  <div>
                    <strong>{solver.label}</strong>
                    <p className="muted small">
                      {solver.role === "primary"
                        ? t("lab.primaryRole")
                        : solver.available
                          ? "Behavioral cloning"
                          : t("lab.experimental")}
                    </p>
                    {!solver.available && solver.reason ? (
                      <p className="muted small">{solver.reason}</p>
                    ) : null}
                  </div>
                  <span
                    className={`badge ${
                      solver.role === "primary"
                        ? "badge-primary"
                        : solver.available
                          ? "badge-success"
                          : "badge-neutral"
                    }`}
                  >
                    {solver.available ? t("lab.available") : t("lab.unavailable")}
                  </span>
                </li>
              ))}
            </ul>
            <div className="notes">
              <h3>{t("lab.notes")}</h3>
              <ul>
                <li>{t("lab.ppoNote")}</li>
                <li>{t("lab.separateDemo")}</li>
                <li>{t("lab.dictionaryNote")}</li>
              </ul>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
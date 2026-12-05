import { useEffect, useMemo, useState } from "react";
import { useApp } from "../context/AppContext";
import { api, findConfig } from "../lib/api";
import { errorMessage } from "../lib/errors";
import {
  firstConfigName,
  formatAverage,
  formatPercent,
  languageName,
  modeLabel,
} from "../lib/format";
import type { Analyze, Benchmark, Config, SolverInfo } from "../types";
import { ConfigPicker } from "../components/ConfigPicker";
import { EmptyState, ErrorBox, Loading } from "../components/Feedback";

type Tab = "benchmark" | "assistant" | "solvers";

function signalClass(signal: number): string {
  return signal === 2 ? "green" : signal === 1 ? "yellow" : "grey";
}

function solverLabel(key: string, solvers: SolverInfo[]): string {
  return solvers.find((solver) => solver.key === key)?.label ?? key;
}

export function LabScreen() {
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
  const [tab, setTab] = useState<Tab>("benchmark");
  const [configName, setConfigName] = useState("");
  const [solvers, setSolvers] = useState<SolverInfo[]>([]);
  const [solverError, setSolverError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>(["bc", "b4", "b3"]);
  const [episodes, setEpisodes] = useState(10);
  const [benchmark, setBenchmark] = useState<Benchmark | null>(null);
  const [benchLoading, setBenchLoading] = useState(false);
  const [benchError, setBenchError] = useState<string | null>(null);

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
    setBenchmark(null);
  }, [config]);

  useEffect(() => {
    if (!configName) return;
    let cancelled = false;
    setSolverError(null);
    api
      .solvers(configName)
      .then((value) => {
        if (cancelled) return;
        setSolvers(value);
        const available = value.filter((solver) => solver.available).map((solver) => solver.key);
        setSelected((current) => {
          const kept = current.filter((key) => available.includes(key));
          if (kept.length > 0) return kept;
          const primary = available.filter((key) => key === "bc");
          return [...primary, ...available.filter((key) => key !== "bc").slice(0, 2)];
        });
      })
      .catch((caught: unknown) => {
        if (!cancelled) setSolverError(errorMessage(caught, t));
      });
    return () => {
      cancelled = true;
    };
  }, [configName, t]);

  const runBenchmark = async () => {
    if (!config || selected.length === 0) return;
    setBenchLoading(true);
    setBenchError(null);
    try {
      const value = await api.benchmark(config.name, selected, episodes);
      setBenchmark(value);
    } catch (caught) {
      setBenchError(errorMessage(caught, t));
    } finally {
      setBenchLoading(false);
    }
  };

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

  const toggleSolver = (key: string) => {
    setSelected((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
    );
  };

  const availableSolvers = useMemo(
    () => solvers.filter((solver) => solver.available && solver.key !== "ppo"),
    [solvers],
  );

  if (!catalog) {
    return (
      <div className="screen lab-screen">
        {catalogError ? (
          <ErrorBox message={catalogError} actionLabel={t("common.retry")} onAction={reloadCatalog} />
        ) : (
          <Loading label={t("common.loading")} />
        )}
      </div>
    );
  }

  return (
    <div className="screen lab-screen">
      <header className="page-header">
        <div>
          <p className="eyebrow">WordleAI · BC</p>
          <h1>{t("lab.title")}</h1>
          <p className="muted">{t("lab.subtitle")}</p>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className="button button-primary button-small"
            onClick={() => navigate("demo")}
          >
            {t("demo.launch")}
          </button>
        </div>
      </header>

      <section className="card agent-strip">
        <div>
          <p className="eyebrow">{t("lab.primaryTitle")}</p>
          <p className="muted small">{t("lab.primaryBody")}</p>
        </div>
        {bcError ? (
          <ErrorBox message={bcError} actionLabel={t("common.retry")} onAction={reloadBC} />
        ) : bcStatus ? (
          <div className="agent-strip-stats">
            <span className="badge badge-success">
              {t("lab.primaryCoverage", {
                ready: bcStatus.models.filter((model) => model.available).length,
                total: bcStatus.models.length,
              })}
            </span>
            <span className={`badge ${bcStatus.torch_available ? "badge-neutral" : "badge-danger"}`}>
              {bcStatus.torch_available ? "PyTorch CPU" : "PyTorch missing"}
            </span>
          </div>
        ) : (
          <Loading label={t("home.agentChecking")} />
        )}
      </section>

      <div className="tabs" role="tablist">
        {(["benchmark", "assistant", "solvers"] as const).map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={tab === item}
            className={`tab ${tab === item ? "selected" : ""}`}
            onClick={() => setTab(item)}
          >
            {t(`lab.tab.${item}`)}
          </button>
        ))}
      </div>

      <section className="card">
        <ConfigPicker
          catalog={catalog}
          value={configName}
          onChange={setConfigName}
          idPrefix="lab"
        />
      </section>

      {solverError ? <ErrorBox message={solverError} /> : null}

      {tab === "benchmark" ? (
        <section className="card">
          <h2>{t("lab.runBenchmark")}</h2>
          <p className="muted small">{t("lab.benchmarkHint")}</p>
          <div className="field-row">
            <label className="field">
              <span>{t("lab.episodes")}</span>
              <input
                type="number"
                min={1}
                max={20}
                value={episodes}
                onChange={(event) =>
                  setEpisodes(Math.max(1, Math.min(20, Number(event.target.value) || 1)))
                }
              />
            </label>
          </div>
          <fieldset className="solver-fieldset">
            <legend>{t("lab.solvers")}</legend>
            <div className="solver-options">
              {availableSolvers.map((solver) => (
                <label key={solver.key} className="check-option">
                  <input
                    type="checkbox"
                    checked={selected.includes(solver.key)}
                    onChange={() => toggleSolver(solver.key)}
                  />
                  <span>{solver.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <button
            type="button"
            className="button button-primary"
            onClick={() => void runBenchmark()}
            disabled={benchLoading || selected.length === 0}
          >
            {benchLoading ? t("lab.running") : t("lab.runBenchmark")}
          </button>

          {benchError ? <ErrorBox message={benchError} /> : null}
          {benchLoading ? <Loading label={t("lab.running")} /> : null}

          {benchmark ? (
            <div className="benchmark-results">
              <p className="muted small">
                {languageName(benchmark.config.language, locale)} ·{" "}
                {t("common.letters", { n: benchmark.config.word_length })} ·{" "}
                {modeLabel(benchmark.config.mode, t)} · {benchmark.episodes} {t("lab.episodes")}
              </p>
              <div className="benchmark-table" role="table">
                <div className="benchmark-row benchmark-head" role="row">
                  <span>{t("lab.solver")}</span>
                  <span>{t("lab.winRate")}</span>
                  <span>{t("lab.avgAttempts")}</span>
                  <span>{t("lab.distribution")}</span>
                </div>
                {benchmark.results.map((result) => (
                  <div className="benchmark-row" role="row" key={result.solver}>
                    <span className="benchmark-solver">{solverLabel(result.solver, solvers)}</span>
                    <span>{formatPercent(result.win_rate * 100)}</span>
                    <span>{formatAverage(result.avg_attempts)}</span>
                    <span className="mini-distribution">
                      {result.distribution.map((count, index) => (
                        <i
                          key={index}
                          title={`${index + 1}: ${count}`}
                          style={{
                            height: `${Math.max(2, count * 10)}px`,
                          }}
                        />
                      ))}
                    </span>
                    {result.error ? (
                      <span className="benchmark-error">{result.error}</span>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : !benchLoading && !benchError ? (
            <EmptyState title={t("lab.noResults")} />
          ) : null}
        </section>
      ) : null}

      {tab === "assistant" && config ? (
        <section className="card">
          <h2>{t("lab.assistantTitle")}</h2>
          <p className="muted">{t("lab.assistantBody")}</p>

          <div className="assistant-input">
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
                    <span className="candidate muted">+{analysis.candidates_total - analysis.candidates.length}</span>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === "solvers" ? (
        <section className="card">
          <h2>{t("lab.solversTitle")}</h2>
          <p className="muted">{t("lab.solversBody")}</p>
          <ul className="solver-list">
            {solvers.map((solver) => (
              <li key={solver.key} className="solver-item">
                <div>
                  <strong>{solver.label}</strong>
                  <p className="muted small">
                    {solver.role === "primary"
                      ? t("lab.primaryRole")
                      : solver.kind === "learned"
                        ? "Behavioral cloning"
                        : solver.kind === "experimental"
                          ? t("lab.experimental")
                          : t("lab.baselineRole")}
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
        </section>
      ) : null}
    </div>
  );
}

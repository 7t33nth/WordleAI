import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ConfigPicker } from "../components/ConfigPicker";
import { ErrorBox, Loading } from "../components/Feedback";
import { useApp } from "../context/AppContext";
import { api, findConfig } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { firstConfigName, normalizeInput } from "../lib/format";
import type { Analyze, Config } from "../types";

function signalClass(signal: number): string {
  return signal === 2 ? "green" : signal === 1 ? "yellow" : "grey";
}

export function AssistantScreen() {
  const { t, catalog, catalogError, reloadCatalog, bcError, reloadBC } = useApp();
  const [configName, setConfigName] = useState("");
  const [word, setWord] = useState("");
  const [signals, setSignals] = useState<number[]>([]);
  const [selectedTile, setSelectedTile] = useState(0);
  const [feedback, setFeedback] = useState<{ word: string; signals: number[] }[]>([]);
  const [analysis, setAnalysis] = useState<Analyze | null>(null);
  const [analyzeLoading, setAnalyzeLoading] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const hiddenInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!catalog || configName) return;
    setConfigName(
      findConfig(catalog, "en_5_normal") ? "en_5_normal" : firstConfigName(catalog),
    );
  }, [catalog, configName]);

  const config: Config | null = catalog && configName ? findConfig(catalog, configName) : null;

  useEffect(() => {
    if (!config) return;
    setSignals(Array.from({ length: config.word_length }, () => 0));
    setSelectedTile(0);
    setWord("");
    setFeedback([]);
    setAnalysis(null);
    setAnalyzeError(null);
  }, [config]);

  const runAnalysis = async (next: { word: string; signals: number[] }[]) => {
    if (!config) return;
    setAnalyzeLoading(true);
    setAnalyzeError(null);
    try {
      setAnalysis(await api.analyze(config.name, next, true));
    } catch (caught) {
      setAnalyzeError(errorMessage(caught, t));
    } finally {
      setAnalyzeLoading(false);
    }
  };

  const addFeedback = () => {
    if (!config) return;
    const normalized = normalizeInput(word, config.alphabet, config.letter_variants);
    if ([...normalized].length !== config.word_length) return;

    const next = [...feedback, { word: normalized, signals: [...signals] }];
    setFeedback(next);
    setWord("");
    setSignals(Array.from({ length: config.word_length }, () => 0));
    setSelectedTile(0);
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
    setSelectedTile(0);
  };

  const cycleSignal = (index: number) => {
    setSignals((current) =>
      current.map((value, position) =>
        position === index ? (value + 1) % 3 : value,
      ),
    );
  };

  const onHiddenKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!config) return;

    if (event.key === " " || event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      if ([...word][selectedTile]) cycleSignal(selectedTile);
      return;
    }

    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      setSelectedTile((current) =>
        Math.max(
          0,
          Math.min(config.word_length - 1, current + (event.key === "ArrowRight" ? 1 : -1)),
        ),
      );
      return;
    }

    if (event.key === "Backspace") {
      event.preventDefault();
      setWord((current) => [...current].slice(0, -1).join(""));
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      addFeedback();
      return;
    }

    if (event.key.length === 1) {
      const next = normalizeInput(word + event.key, config.alphabet, config.letter_variants);
      if ([...next].length <= config.word_length) setWord(next);
    }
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

      <section className="card lab-section assistant-workspace" id="assistant-tools">
        <ConfigPicker
          catalog={catalog}
          value={configName}
          onChange={setConfigName}
          idPrefix="assistant"
        />

        {config ? (
          <div className="assistant-editor">
            <div
              className="assistant-tiles"
              role="group"
              aria-label={t("assistant.signals")}
              onClick={() => hiddenInput.current?.focus()}
            >
              {Array.from({ length: config.word_length }, (_, index) => {
                const letter = [...word][index] ?? "";
                const state = signalClass(signals[index] ?? 0);
                const tileSize = `min(64px, calc((100vw - 88px - ${(config.word_length - 1) * 5}px) / ${config.word_length}))`;

                return (
                  <button
                    key={index}
                    type="button"
                    className={`assistant-tile tile-${state} ${letter ? "filled" : ""} ${selectedTile === index ? "active" : ""}`}
                    style={{ width: tileSize, height: tileSize }}
                    aria-label={`${letter || "empty"}, ${state}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setSelectedTile(index);
                      if (letter) cycleSignal(index);
                      hiddenInput.current?.focus();
                    }}
                    onFocus={() => setSelectedTile(index)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        if (letter) cycleSignal(index);
                      }
                    }}
                  >
                    {letter || "·"}
                  </button>
                );
              })}
              <input
                type="text"
                ref={hiddenInput}
                className="assistant-hidden-input"
                value=""
                onChange={() => undefined}
                onKeyDown={onHiddenKey}
                aria-label={t("assistant.word")}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>

            <div className="assistant-controls">
              <button
                type="button"
                className="button button-primary"
                onClick={addFeedback}
                disabled={
                  [...normalizeInput(word, config.alphabet, config.letter_variants)].length !==
                    config.word_length || analyzeLoading
                }
              >
                {t("assistant.addResult")}
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={undo}
                disabled={!feedback.length}
              >
                {t("common.undo")}
              </button>
              <button type="button" className="button button-ghost" onClick={reset}>
                {t("common.reset")}
              </button>
            </div>
            <p className="muted small assistant-keyboard-note">{t("assistant.signalHint")}</p>
          </div>
        ) : null}

        {feedback.length ? (
          <ol className="assistant-feedback">
            {feedback.map((entry, index) => (
              <li key={`${entry.word}-${index}`}>
                <strong>{entry.word.toLocaleUpperCase()}</strong>
                <span className="assistant-feedback-tiles">
                  {entry.signals.map((signal, letterIndex) => (
                    <i key={letterIndex} className={`mini-tile tile-${signalClass(signal)}`}>
                      {[...entry.word][letterIndex]}
                    </i>
                  ))}
                </span>
              </li>
            ))}
          </ol>
        ) : null}

        {analyzeError ? <ErrorBox message={analyzeError} /> : null}
        {analyzeLoading ? <Loading label={t("common.loading")} /> : null}

        {analysis ? (
          <div className="analysis assistant-analysis">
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
                  {analysis.hint.candidates !== undefined ? (
                    <p className="muted small">
                      {t("game.hintCandidates", { n: analysis.hint.candidates })}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : analysis.hint_unavailable_reason ? (
              <div className="notice notice-warning">
                <strong>{t("assistant.hintUnavailable")}</strong>
                <p className="muted small">{analysis.hint_unavailable_reason}</p>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}

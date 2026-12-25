import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import { ConfigPicker } from "../components/ConfigPicker";
import { ErrorBox, Loading } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { Modal } from "../components/Modal";
import { useApp } from "../context/AppContext";
import { api, findConfig } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { configSummary, firstConfigName, normalizeInput } from "../lib/format";
import type { Analyze, Config } from "../types";

const SENTINEL = "\u200b";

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
    bcError,
    reloadBC,
    active,
    toast,
  } = useApp();
  const [configName, setConfigName] = useState("");
  const [word, setWord] = useState("");
  const [signals, setSignals] = useState<number[]>([]);
  const [selectedTile, setSelectedTile] = useState(0);
  const [feedback, setFeedback] = useState<
    { word: string; signals: number[] }[]
  >([]);
  const [analysis, setAnalysis] = useState<Analyze | null>(null);
  const [analyzeLoading, setAnalyzeLoading] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const hiddenInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!catalog || configName) return;
    setConfigName(
      findConfig(catalog, "en_5_normal")
        ? "en_5_normal"
        : firstConfigName(catalog),
    );
  }, [catalog, configName]);

  const config: Config | null =
    catalog && configName ? findConfig(catalog, configName) : null;

  const hasConfig = Boolean(config);
  // Only with a mouse and keyboard: on a phone, focusing the field would open
  // the on-screen keyboard after every button press.
  const focusField = () => {
    if (window.matchMedia?.("(pointer: fine)").matches) {
      hiddenInput.current?.focus();
    }
  };
  useEffect(() => {
    // With a mouse and keyboard the word field is ready as soon as the tab
    // opens. On a phone it stays closed until a tile is tapped.
    if (hasConfig) focusField();
  }, [hasConfig]);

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
      const unfinished =
        active && !active.finished && active.config === config.name
          ? active
          : undefined;
      const result = await api.analyze(config.name, next, true, unfinished);
      setAnalysis(result);
      if (result.marked_game_assisted) toast(t("assistant.gameMarked"));
    } catch (caught) {
      setAnalyzeError(errorMessage(caught, t));
    } finally {
      setAnalyzeLoading(false);
    }
  };

  const addFeedback = () => {
    if (!config) return;
    const normalized = normalizeInput(
      word,
      config.alphabet,
      config.letter_variants,
    );
    if ([...normalized].length !== config.word_length) return;

    const next = [...feedback, { word: normalized, signals: [...signals] }];
    setFeedback(next);
    setWord("");
    setSignals(Array.from({ length: config.word_length }, () => 0));
    setSelectedTile(0);
    void runAnalysis(next);
    focusField();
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
    focusField();
  };

  const reset = () => {
    if (!config) return;
    setFeedback([]);
    setAnalysis(null);
    setAnalyzeError(null);
    setWord("");
    setSignals(Array.from({ length: config.word_length }, () => 0));
    setSelectedTile(0);
    focusField();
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

    if (
      event.key === " " ||
      event.key === "ArrowUp" ||
      event.key === "ArrowDown"
    ) {
      event.preventDefault();
      if ([...word][selectedTile]) cycleSignal(selectedTile);
      return;
    }

    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      setSelectedTile((current) =>
        Math.max(
          0,
          Math.min(
            config.word_length - 1,
            current + (event.key === "ArrowRight" ? 1 : -1),
          ),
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
  };

  // Phone keyboards report keydown as "Unidentified", so letters and
  // Backspace are read from the input event. The field always holds one
  // invisible sentinel character: if it disappears, that was a Backspace.
  const onHiddenChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (!config) return;
    const raw = event.target.value;
    if (!raw.includes(SENTINEL)) {
      setWord((current) => [...current].slice(0, -1).join(""));
      return;
    }
    const typed = raw.split(SENTINEL).join("");
    if (!typed.trim()) return;
    setWord((current) => {
      const next = normalizeInput(
        current + typed,
        config.alphabet,
        config.letter_variants,
      );
      return [...next].slice(0, config.word_length).join("");
    });
  };

  useEffect(() => {
    const onWindowKey = (event: globalThis.KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector(".modal-backdrop")) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.closest("input, textarea, select, [contenteditable]") ||
          target.closest("button, a[href]"))
      )
        return;
      if (event.key.length === 1 || event.key === "Backspace") {
        hiddenInput.current?.focus();
      }
    };
    window.addEventListener("keydown", onWindowKey);
    return () => window.removeEventListener("keydown", onWindowKey);
  }, []);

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
          <ErrorBox
            message={catalogError}
            actionLabel={t("common.retry")}
            onAction={reloadCatalog}
          />
        ) : (
          <Loading label={t("common.loading")} />
        )}
      </div>
    );
  }

  const filledWord = config
    ? [...normalizeInput(word, config.alphabet, config.letter_variants)]
    : [];
  const canAdd = config
    ? filledWord.length === config.word_length && !analyzeLoading
    : false;
  const hintLetters = analysis?.hint ? [...analysis.hint.word] : [];

  return (
    <div className="screen assistant-screen">
      <header className="assistant-head">
        <div>
          <h1>{t("assistant.heroTitle")}</h1>
          <p className="muted">{t("assistant.heroBody")}</p>
          {active && !active.finished ? (
            <p className="muted small">{t("assistant.gameNote")}</p>
          ) : null}
        </div>
        {config ? (
          <button
            type="button"
            className="assistant-config-chip"
            aria-haspopup="dialog"
            aria-controls="assistant-config-panel"
            onClick={() => setConfigOpen(true)}
          >
            <Icon name="sliders" size={15} />
            <span>{configSummary(config, locale, t)}</span>
          </button>
        ) : null}
      </header>

      {bcError ? (
        <ErrorBox
          message={bcError}
          actionLabel={t("common.retry")}
          onAction={reloadBC}
        />
      ) : null}

      {configOpen ? (
        <Modal
          title={t("home.configureTitle")}
          onClose={() => setConfigOpen(false)}
          closeLabel={t("common.close")}
          footer={
            <button
              type="button"
              className="button button-primary"
              onClick={() => setConfigOpen(false)}
            >
              {t("common.done")}
            </button>
          }
        >
          <div id="assistant-config-panel">
            <ConfigPicker
              catalog={catalog}
              value={configName}
              onChange={setConfigName}
              idPrefix="assistant"
            />
          </div>
        </Modal>
      ) : null}

      <div className="assistant-layout" id="assistant-tools">
        {config ? (
          <section
            className="card assistant-card assistant-editor"
            aria-labelledby="assistant-guess-title"
          >
            <div className="assistant-card-head">
              <h2 id="assistant-guess-title">{t("assistant.guessTitle")}</h2>
              <p className="muted small">{t("assistant.guessBody")}</p>
            </div>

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
                value={SENTINEL}
                onChange={onHiddenChange}
                enterKeyHint="done"
                onKeyDown={onHiddenKey}
                aria-label={t("assistant.word")}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>

            <ul
              className="assistant-legend"
              aria-label={t("assistant.signalHint")}
            >
              <li>
                <i className="legend-swatch tile-grey" aria-hidden="true" />
                {t("assistant.legendGrey")}
              </li>
              <li>
                <i className="legend-swatch tile-yellow" aria-hidden="true" />
                {t("assistant.legendYellow")}
              </li>
              <li>
                <i className="legend-swatch tile-green" aria-hidden="true" />
                {t("assistant.legendGreen")}
              </li>
            </ul>

            <div className="assistant-controls">
              <button
                type="button"
                className="button button-primary assistant-add"
                onClick={addFeedback}
                disabled={!canAdd}
              >
                {t("assistant.addResult")}
                <Icon name="arrow-right" size={17} />
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={undo}
                disabled={!feedback.length}
              >
                {t("common.undo")}
              </button>
              <button
                type="button"
                className="button button-ghost"
                onClick={reset}
              >
                {t("common.reset")}
              </button>
            </div>
            <p className="muted small assistant-keyboard-note">
              {t("assistant.signalHint")}
            </p>
          </section>
        ) : null}

        <div className="assistant-side">
          {feedback.length ? (
            <section
              className="card assistant-card"
              aria-labelledby="assistant-moves-title"
            >
              <h2 id="assistant-moves-title">{t("assistant.movesTitle")}</h2>
              <ol className="assistant-feedback">
                {feedback.map((entry, index) => (
                  <li key={`${entry.word}-${index}`}>
                    <span className="assistant-feedback-index">
                      {index + 1}
                    </span>
                    <strong>{entry.word.toLocaleUpperCase()}</strong>
                    <span className="assistant-feedback-tiles">
                      {entry.signals.map((signal, letterIndex) => (
                        <i
                          key={letterIndex}
                          className={`mini-tile tile-${signalClass(signal)}`}
                        >
                          {[...entry.word][letterIndex]}
                        </i>
                      ))}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}

          {analyzeError ? <ErrorBox message={analyzeError} /> : null}
          {analyzeLoading ? <Loading label={t("common.loading")} /> : null}

          {analysis ? (
            <section className="card assistant-card analysis assistant-analysis">
              <h2>{t("assistant.resultTitle")}</h2>
              <div className="assistant-result-numbers">
                <div>
                  <span className="assistant-big">
                    {analysis.candidates_total}
                  </span>
                  <span className="muted small">
                    {t("assistant.candidates")}
                  </span>
                </div>
                <div>
                  <span className="assistant-big assistant-big-soft">
                    {analysis.legal_guesses}
                  </span>
                  <span className="muted small">
                    {t("assistant.legalGuesses")}
                  </span>
                </div>
              </div>
              <p className="muted small">
                {t("assistant.candidatesTotal", {
                  n: analysis.candidates_total,
                })}
              </p>
              {analysis.extended_dictionary ? (
                <p className="small hint-fallback" role="note">
                  {t("assistant.extendedNotice")}
                </p>
              ) : null}
              {analysis.hint ? (
                <div className="hint-card">
                  <p className="eyebrow">{t("assistant.hint")}</p>
                  {analysis.hint.fallback_reason ? (
                    <p className="small hint-fallback">
                      {t("assistant.hintFallback")}
                    </p>
                  ) : null}
                  <p className="hint-word" aria-label={analysis.hint.word}>
                    {hintLetters.map((letter, index) => (
                      <span
                        key={index}
                        className="hint-letter"
                        aria-hidden="true"
                      >
                        {letter}
                      </span>
                    ))}
                  </p>
                  {analysis.hint.candidates !== undefined ? (
                    <p className="muted small">
                      {t("game.hintCandidates", {
                        n: analysis.hint.candidates,
                      })}
                    </p>
                  ) : null}
                </div>
              ) : analysis.hint_unavailable_reason ? (
                <div className="notice notice-warning">
                  <strong>{t("assistant.hintUnavailable")}</strong>
                  <p className="muted small">
                    {analysis.hint_unavailable_reason}
                  </p>
                </div>
              ) : null}
            </section>
          ) : !feedback.length && !analyzeLoading ? (
            <section className="card assistant-card assistant-empty">
              <h2>{t("assistant.emptyTitle")}</h2>
              <p className="muted small">{t("assistant.emptyBody")}</p>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

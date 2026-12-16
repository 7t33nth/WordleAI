import { useCallback, useEffect, useRef, useState } from "react";
import { Board } from "../components/Board";
import { ErrorBox, Loading } from "../components/Feedback";
import { GameResult } from "../components/GameResult";
import { Keyboard } from "../components/Keyboard";
import { Icon } from "../components/Icon";
import { useApp } from "../context/AppContext";
import { api, ApiError } from "../lib/api";
import { copyText } from "../lib/clipboard";
import { errorMessage } from "../lib/errors";
import { configSummary, languageName, modeLabel, normalizeInput } from "../lib/format";
import { recordFromState } from "../lib/records";
import { formatDecimal, pluralKey } from "../lib/plural";
import type { GameState } from "../types";

export function GameScreen() {
  const {
    t,
    locale,
    active,
    setActiveGame,
    navigate,
    addGame,
    recordActivity,
    toast,
    online,
  } = useApp();
  const [state, setState] = useState<GameState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [current, setCurrent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const [animateIndex, setAnimateIndex] = useState<number | null>(null);
  const [hintLoading, setHintLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const autoRun = useRef(0);
  const aiRunning = useRef(false);
  const activeRequest = useRef<AbortController | null>(null);
  const saved = useRef<Set<string>>(new Set());

  const persist = useCallback(
    (value: GameState) => {
      const record = recordFromState(value);
      if (!record || saved.current.has(record.id)) return;
      saved.current.add(record.id);
      void addGame(record);
    },
    [addGame],
  );

  useEffect(() => {
    if (!active) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    api
      .getSession(active.sessionId, active.sessionToken)
      .then((value) => {
        if (cancelled) return;
        setState(value);
        setLoading(false);
        persist(value);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setLoading(false);
        if (caught instanceof ApiError && caught.code === "unknown_session") {
          setActiveGame(null);
          setLoadError(t("game.restoreFailed"));
        } else {
          setLoadError(errorMessage(caught, t));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active, persist, setActiveGame, t]);

  // Persist whether the active session is finished so the floating "Continue"
  // button only appears for genuinely unfinished games.
  useEffect(() => {
    if (!active || !state) return;
    const finished = state.status !== "in_progress";
    if (active.finished === finished) return;
    setActiveGame({ ...active, finished });
  }, [active, state, setActiveGame]);

  const triggerShake = () => {
    setShake(true);
    window.setTimeout(() => setShake(false), 450);
  };

  const submitGuess = useCallback(
    async (raw: string) => {
      if (!state || state.status !== "in_progress" || submitting || isAutoPlaying || hintLoading) return;
      const normalized = normalizeInput(
        raw,
        state.config.alphabet,
        state.config.letter_variants,
      );
      if ([...normalized].length !== state.config.word_length) {
        setMessage(t("error.invalid_word"));
        triggerShake();
        return;
      }
      setSubmitting(true);
      setMessage(null);
      try {
        const next = await api.submitGuess(
          state.session_id,
          normalized,
          active?.sessionToken ?? "",
        );
        setState(next);
        setCurrent("");
        setAnimateIndex(next.guesses.length - 1);
        persist(next);
        // The server accepted this guess, so the local calendar day counts
        // toward the game streak regardless of the final result.
        await recordActivity();
        if (next.status !== "in_progress") toast(t("toast.gameSaved"));
        

      } catch (caught) {
        if (caught instanceof ApiError && caught.code === "stale_state" && active) {
          try {
            const latest = await api.getSession(state.session_id, active.sessionToken);
            setState(latest);
            setCurrent("");
            persist(latest);
            setMessage(t("error.stale_state"));
          } catch (refreshError) {
            setMessage(errorMessage(refreshError, t));
          }
        } else {
          setMessage(errorMessage(caught, t));
        }
        triggerShake();
      } finally {
        setSubmitting(false);
      }
    },
    [state, submitting, active, t, persist, recordActivity, toast, isAutoPlaying, hintLoading],
  );

  const onKey = useCallback(
    (key: string) => {
      if (!state || state.status !== "in_progress" || isAutoPlaying || hintLoading) return;
      setMessage(null);
      if (key === "enter") {
        void submitGuess(current);
        return;
      }
      if (key === "backspace") {
        setCurrent((value) => [...value].slice(0, -1).join(""));
        return;
      }
      const normalized = normalizeInput(
        key,
        state.config.alphabet,
        state.config.letter_variants,
      );
      if (!normalized) return;
      setCurrent((value) =>
        [...value].length < state.config.word_length ? `${value}${normalized}` : value,
      );
    },
    [state, current, submitGuess, isAutoPlaying, hintLoading],
  );

  useEffect(() => {
    if (!state || state.status !== "in_progress" || isAutoPlaying || hintLoading) return;
    const handler = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (event.key === "Enter") {
        event.preventDefault();
        onKey("enter");
      } else if (event.key === "Backspace") {
        event.preventDefault();
        onKey("backspace");
      } else if ([...event.key].length === 1) {
        onKey(event.key);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [state, isAutoPlaying, hintLoading, onKey]);

  const requestHint = async () => {
    if (!state || state.status !== "in_progress" || hintLoading || isAutoPlaying) return;
    const requestId = ++autoRun.current;
    const controller = new AbortController();
    activeRequest.current = controller;
    setHintLoading(true);
    setMessage(null);
    try {
      const response = await api.hint(state.session_id, active?.sessionToken ?? "", controller.signal);
      if (autoRun.current !== requestId) return;
      if (response.state.attempts_used !== state.attempts_used) {
        setMessage(t("error.stale_hint"));
        return;
      }
      setState({ ...response.state, assisted: true });
      const word = response.hint.word;
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      if (reduced) setCurrent(word);
      else {
        setCurrent("");
        for (let i = 0; i < [...word].length; i += 1) {
          if (autoRun.current !== requestId) return;
          setCurrent([...word].slice(0, i + 1).join(""));
          await new Promise((resolve) => window.setTimeout(resolve, 65));
        }
      }
      toast(t("toast.hintUsed"));
    } catch (caught) {
      if (autoRun.current === requestId) setMessage(errorMessage(caught, t));
    } finally {
      if (autoRun.current === requestId) { setHintLoading(false); activeRequest.current = null; }
    }
  };

  const nextGame = async () => {
    if (!state) return;
    autoRun.current += 1;
    activeRequest.current?.abort();
    activeRequest.current = null;
    aiRunning.current = false;
    setHintLoading(false);
    setIsAutoPlaying(false);
    setStarting(true);
    try {
      const next = await api.createGame(state.config.name);
      setActiveGame({
        sessionId: next.session_id,
        sessionToken: next.session_token ?? "",
        config: next.config.name,
        language: next.config.language,
      });
      setState(next);
      setCurrent("");
      setAnimateIndex(null);
      setMessage(null);
      saved.current.delete(next.session_id);
    } catch (caught) {
      setMessage(errorMessage(caught, t));
    } finally {
      setStarting(false);
    }
  };

  const copy = async (text: string) => {
    const ok = await copyText(text);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const continueAsAI = useCallback(async () => {
    if (!state || state.status !== "in_progress" || aiRunning.current || activeRequest.current) return;
    aiRunning.current = true;
    const runId = ++autoRun.current;
    const controller = new AbortController();
    activeRequest.current = controller;
    const isCurrentRun = () => autoRun.current === runId;
    const pause = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    setIsAutoPlaying(true);
    setMessage(null);
    let currentGameState: GameState = { ...state, assisted: true };
    setState(currentGameState);
    try {
      while (isCurrentRun() && currentGameState.status === "in_progress" && currentGameState.remaining_attempts > 0) {
        setMessage(t("game.aiThinking"));
        const hintResponse = await api.hint(currentGameState.session_id, currentGameState.session_token ?? active?.sessionToken ?? "", controller.signal);
        if (!isCurrentRun()) return;
        currentGameState = { ...hintResponse.state, assisted: true };
        setState(currentGameState);
        const guess = hintResponse.hint?.word;
        if (!guess) throw new Error("no_hint");
        setMessage(null);
        if (reduced) setCurrent(guess);
        else {
          setCurrent("");
          for (let i = 0; i < [...guess].length; i += 1) {
            if (!isCurrentRun()) return;
            setCurrent([...guess].slice(0, i + 1).join(""));
            await pause(75);
          }
        }
        if (!isCurrentRun()) return;
        setMessage(t("game.aiThinking"));
        const next = await api.submitGuess(currentGameState.session_id, guess, currentGameState.session_token ?? active?.sessionToken ?? "", controller.signal);
        if (!isCurrentRun()) return;
        currentGameState = { ...next, assisted: true };
        setMessage(null);
        setState(currentGameState);
        setCurrent("");
        persist(currentGameState);
        await recordActivity();
        if (currentGameState.status === "in_progress") await pause(reduced ? 0 : 850);
      }
      if (!isCurrentRun()) return;
      aiRunning.current = false;
      activeRequest.current = null;
      setIsAutoPlaying(false);
      setMessage(null);
      if (currentGameState.status !== "in_progress") toast(t("game.aiContinueComplete"));
    } catch (caught) {
      if (!isCurrentRun()) return;
      aiRunning.current = false;
      activeRequest.current = null;
      setIsAutoPlaying(false);
      setMessage(caught instanceof Error && caught.message === "no_hint" ? t("error.noHintAvailable") : errorMessage(caught, t));
    }
  }, [state, isAutoPlaying, active?.sessionToken, t, recordActivity, toast, persist]);

  const stopAI = () => {
    autoRun.current += 1;
    activeRequest.current?.abort();
    activeRequest.current = null;
    aiRunning.current = false;
    setIsAutoPlaying(false);
    setCurrent("");
    setMessage(null);
  };

  useEffect(() => () => { autoRun.current += 1; activeRequest.current?.abort(); activeRequest.current = null; aiRunning.current = false; }, []);

  if (!active) {
    return (
      <div className="screen game-screen">
        <ErrorBox
          message={t("game.restoreFailed")}
          actionLabel={t("game.backHome")}
          onAction={() => navigate("home")}
        />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="screen game-screen">
        <Loading label={t("common.loading")} />
      </div>
    );
  }

  if (loadError || !state) {
    return (
      <div className="screen game-screen">
        <ErrorBox
          message={loadError ?? t("error.generic")}
          actionLabel={t("game.backHome")}
          onAction={() => navigate("home")}
        />
      </div>
    );
  }

  const over = state.status !== "in_progress";
  const remaining = Math.max(0, state.remaining_attempts);

  return (
    <div className="screen game-screen">
      <header className="game-header">
        <button
          type="button"
          className="icon-button game-back"
          onClick={() => navigate("home")}
          aria-label={t("common.back")}
        >
          <Icon name="arrow-left" size={20} />
        </button>
        <div className="game-title">
          <h1>{configSummary(state.config, locale, t)}</h1>
          <div className="badges-row">
            {state.assisted ? (
              <span className="badge badge-assisted">{t("game.assistedBadge")}</span>
            ) : null}
            <span className="badge badge-neutral">
              {t("game.attemptsLeft", { n: remaining })}
            </span>
          </div>
        </div>
        <div className="game-actions">
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => void requestHint()}
            disabled={over || submitting || hintLoading || isAutoPlaying}
          >
            <Icon name="spark" size={15} />
            <span>{t("game.hint")}</span>
          </button>
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={isAutoPlaying ? stopAI : () => void continueAsAI()}
            disabled={over || submitting || hintLoading}
          >
            <Icon name="brain" size={15} />
            <span>{isAutoPlaying ? t("game.stop") : t("game.continueAsAI")}</span>
          </button>
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => navigate("demo")}
          >
            <Icon name="play" size={14} />
            <span>{t("demo.short")}</span>
          </button>
        </div>
      </header>
      <p className="muted small game-ai-note">{t("game.aiAssistedNote")}</p>

      {!online ? (
        <div className="offline-note" role="status">
          <Icon name="info" size={16} />
          <strong>{t("pwa.offlineTitle")}</strong>
          <span>{t("pwa.offlineBody")}</span>
        </div>
      ) : null}

      <div className="game-layout">
        <section className="game-stage card" aria-label={t("game.title")}>
          <div className="game-stage-head">
            <div className="attempt-progress">
              <div className="attempt-dots" aria-hidden="true">
                {Array.from({ length: state.max_attempts }, (_, index) => (
                  <span
                    key={index}
                    className={`attempt-dot ${index < state.attempts_used ? "used" : ""} ${
                      index === state.attempts_used && !over ? "current" : ""
                    }`}
                  />
                ))}
              </div>
              <span className="muted small">
                {t("game.attemptsLeft", { n: remaining })}
              </span>
            </div>
            <span className={`badge ${over ? (state.status === "won" ? "badge-success" : "badge-danger") : "badge-primary"}`}>
              {over
                ? state.status === "won"
                  ? t("common.won")
                  : t("common.lost")
                : t("common.inProgress")}
            </span>
          </div>

          <div className="game-board-wrap">
            <Board
              config={state.config}
              guesses={state.guesses}
              current={current}
              status={state.status}
              animateIndex={animateIndex}
              shake={shake}
            />
          </div>

          {message ? (
            <p className="form-error" role="alert">
              {message}
            </p>
          ) : null}

          {!over ? (
            <div className="game-input">
              <Keyboard
                config={state.config}
                guesses={state.guesses}
                onKey={onKey}
                disabled={submitting || !online || isAutoPlaying || hintLoading}
              />
              {state.attempts_used === 0 && (
                <div className="keyboard-meta">
                  <p className="muted small">{t("game.keyboardHint")}</p>
                  <div className="legend" aria-label={t("game.usedLetters")}>
                    <span className="legend-item">
                      <i className="legend-swatch tile-green" /> {t("lab.meaningCorrect")}
                    </span>
                    <span className="legend-item">
                      <i className="legend-swatch tile-yellow" /> {t("lab.meaningPresent")}
                    </span>
                    <span className="legend-item">
                      <i className="legend-swatch tile-grey" /> {t("lab.meaningAbsent")}
                    </span>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </section>

        <aside className="game-rail">
          <section className="card game-info">
            <div className="section-heading">
              <div>
                <p className="eyebrow">{t("game.details")}</p>
                <h2>{t("game.attemptsLeft", { n: remaining })}</h2>
              </div>
              <span className="game-info-icon" aria-hidden="true">
                <Icon name="target" size={20} />
              </span>
            </div>
            <dl className="game-facts">
              <div>
                <dt>{t("common.language")}</dt>
                <dd>{languageName(state.config.language, locale)}</dd>
              </div>
              <div>
                <dt>{t("common.length")}</dt>
                <dd>
                  {t(
                    pluralKey(locale, state.config.word_length, {
                      one: "common.lettersOne",
                      few: "common.lettersFew",
                      many: "common.lettersMany",
                    }),
                    { n: state.config.word_length },
                  )}
                </dd>
              </div>
              <div>
                <dt>{t("common.mode")}</dt>
                <dd>{modeLabel(state.config.mode, t)}</dd>
              </div>
              <div>
                <dt>{t("common.attempts")}</dt>
                <dd>
                  {state.attempts_used} / {state.max_attempts}
                </dd>
              </div>
            </dl>
          </section>



          {over ? (
            <GameResult
              state={state}
              onNext={() => void nextGame()}
              onHome={() => navigate("home")}
              onCopy={(text) => void copy(text)}
              copied={copied}
            />
          ) : (
            <section className="card game-tip">
              <span className="feature-icon" aria-hidden="true">
                <Icon name="info" size={18} />
              </span>
              <div>
                <strong>{t("game.tip")}</strong>
                <p className="muted small">{t("game.revealNote")}</p>
              </div>
            </section>
          )}

          {starting ? <Loading label={t("common.loading")} /> : null}
        </aside>
      </div>

      {/* Note: Removed AISolverPanel since we're implementing direct auto-play */}
    </div>
  );
}
import { useCallback, useEffect, useRef, useState } from "react";
import { Board } from "../components/Board";
import { ErrorBox, Loading } from "../components/Feedback";
import { GameResult } from "../components/GameResult";
import { Keyboard } from "../components/Keyboard";
import { Modal } from "../components/Modal";
import { Icon } from "../components/Icon";
import { useApp } from "../context/AppContext";
import { api, ApiError } from "../lib/api";
import { copyText } from "../lib/clipboard";
import { errorMessage } from "../lib/errors";
import { configSummary, languageName, modeLabel, normalizeInput } from "../lib/format";
import { recordFromState } from "../lib/records";
import { formatDecimal, pluralKey } from "../lib/plural";
import type { GameState, Hint } from "../types";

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
  const [modal, setModal] = useState<"hint" | "ai" | null>(null);
  const [hint, setHint] = useState<Hint | null>(null);
  const [hintLoading, setHintLoading] = useState(false);
  const [hintKey, setHintKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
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
      if (!state || state.status !== "in_progress" || submitting) return;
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
        
        // Clear hint for this specific move after a successful guess submission
        if (hintKey) {
          sessionStorage.removeItem(`hint_${hintKey}`);
          setHint(null);
          setHintKey(null);
        }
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
    [state, submitting, active, t, persist, recordActivity, toast],
  );

  const onKey = useCallback(
    (key: string) => {
      if (!state || state.status !== "in_progress") return;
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
    [state, current, submitGuess],
  );

  useEffect(() => {
    if (!state || state.status !== "in_progress" || modal) return;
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
  }, [state, modal, onKey]);

  // Load hint from sessionStorage when component mounts or state changes
  useEffect(() => {
    if (!state || !hintKey) return;
    
    // Check if we have a stored hint for this exact session and move
    const storedHint = sessionStorage.getItem(`hint_${hintKey}`);
    if (storedHint) {
      setHint(JSON.parse(storedHint));
    } else {
      // If no stored hint, clear the current hint to avoid stale data
      setHint(null);
    }
  }, [state, hintKey]);

  // Clear hint when game changes or state is reset
  useEffect(() => {
    if (!state) {
      setHint(null);
      setHintKey(null);
      return;
    }
    
    // If we have a stored hint for this session and move number, use it
    if (hintKey) {
      const storedHint = sessionStorage.getItem(`hint_${hintKey}`);
      if (storedHint) {
        setHint(JSON.parse(storedHint));
      } else {
        setHint(null);
      }
    }
  }, [state?.session_id, state?.attempts_used]);

  const confirmHint = async () => {
    if (!state) return;
    setHintLoading(true);
    try {
      const response = await api.hint(state.session_id, active?.sessionToken ?? "");
      
      // Validate that this hint is still for the current game state
      // If the server has a different state (e.g., another move was made), 
      // we shouldn't apply this hint
      if (response.state.attempts_used !== state.attempts_used) {
        // Hint is stale, don't set it
        setMessage(t("error.stale_hint"));
        setModal(null);
        setHintLoading(false);
        return;
      }
      
      // Create a key to identify this hint (session ID + current move number)
      const newHintKey = `${state.session_id}:${response.state.attempts_used}`;
      
      // Check if we already have a hint for this exact state
      const existingHint = sessionStorage.getItem(`hint_${newHintKey}`);
      if (existingHint) {
        // If the same hint is already stored, use it directly
        setHint(JSON.parse(existingHint));
      } else {
        // Store the new hint in session storage
        sessionStorage.setItem(`hint_${newHintKey}`, JSON.stringify(response.hint));
        setHint(response.hint);
      }
      
      setState(response.state);
      setHintKey(newHintKey);
      setModal(null);
      toast(t("toast.hintUsed"));
    } catch (caught) {
      setMessage(errorMessage(caught, t));
      setModal(null);
    } finally {
      setHintLoading(false);
    }
  };

  const nextGame = async () => {
    if (!state) return;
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
      setHint(null);
      setHintKey(null);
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

  // Function to continue game as AI
  const continueAsAI = useCallback(async () => {
    if (!state || state.status !== "in_progress") return;
    
    setIsAutoPlaying(true);
    setMessage(null);
    
    try {
      let currentGameState = state;
      
      // Mark the game as assisted since we're using AI
      const updatedState = { ...currentGameState, assisted: true };
      setState(updatedState);
      
      // Play until game over or no attempts left
      while (
        currentGameState.status === "in_progress" && 
        currentGameState.remaining_attempts > 0
      ) {
        let guessWord = "";
        
        try {
          // Get a hint for the current move
          const response = await api.hint(currentGameState.session_id, currentGameState.session_token ?? "");
          
          if (response.hint && response.hint.word) {
            guessWord = response.hint.word;
          } else {
            setMessage(t("error.noHintAvailable"));
            break;
          }
          
          // Submit the guess
          const submitResponse = await api.submitGuess(
            currentGameState.session_id,
            guessWord,
            currentGameState.session_token ?? ""
          );
          
          // Update state with new game state
          currentGameState = submitResponse;
          setState(currentGameState);
          
          // Record activity for this move (but not for every auto-move as per requirements)
          if (currentGameState.status !== "in_progress") {
            // Only record at the end of the game
            await recordActivity();
          }
          
          // Add delay between moves to make it visible
          await new Promise(resolve => setTimeout(resolve, 1000));
          
          // Get fresh game state after submission (in case it changed)
          try {
            const freshState = await api.getSession(currentGameState.session_id, currentGameState.session_token ?? "");
            currentGameState = freshState;
            setState(freshState);
          } catch (refreshError) {
            console.warn("Could not refresh game state:", refreshError);
          }
        } catch (error) {
          if (error instanceof ApiError && error.code === "stale_state") {
            // Refresh the game state and continue
            try {
              const freshState = await api.getSession(currentGameState.session_id, currentGameState.session_token ?? "");
              currentGameState = freshState;
              setState(freshState);
            } catch (refreshError) {
              console.warn("Could not refresh game state:", refreshError);
              break; // Stop if we can't refresh
            }
          } else if (error instanceof ApiError && error.code === "rate_limit") {
            setMessage(t("error.rateLimit"));
            break;
          } else if (error instanceof ApiError && error.code === "bc_unavailable") {
            setMessage(t("error.bcUnavailable"));
            break;
          } else {
            setMessage(errorMessage(error, t));
            break;
          }
        }
      }
      
      setIsAutoPlaying(false);
      toast(t("game.aiContinueComplete"));
    } catch (error) {
      console.error("Error during AI continue:", error);
      setIsAutoPlaying(false);
      setMessage(t("error.generic"));
    }
  }, [state, t, recordActivity, toast]);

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
            onClick={() => setModal("hint")}
            disabled={over || submitting}
          >
            <Icon name="spark" size={15} />
            <span>{t("game.hint")}</span>
          </button>
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={continueAsAI}
            disabled={over || submitting || state.assisted}
          >
            <Icon name="brain" size={15} />
            <span>{t("game.continueAsAI")}</span>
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
                disabled={submitting || !online}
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

          {hint ? (
            <section className="hint-card">
              <div>
                <p className="eyebrow">{t("game.hintSuggestion")}</p>
                <p className="hint-word">{hint.word}</p>
                <p className="muted small">
                  {hint.entropy !== null
                    ? `${t("game.hintEntropy", { value: formatDecimal(hint.entropy, locale) })} · `
                    : null}
                  {t("game.hintCandidates", { n: hint.candidates })}
                  {" · "}
                  {t("game.hintLegal", { n: hint.legal_guesses })}
                </p>
              </div>
              <div className="hint-actions">
                <button
                  type="button"
                  className="button button-secondary button-small"
                  onClick={() => {
                    setCurrent(hint.word);
                    setHint(null);
                  }}
                  disabled={over}
                >
                  {t("game.hintUse")}
                </button>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setHint(null)}
                  aria-label={t("common.close")}
                >
                  <Icon name="close" size={16} />
                </button>
              </div>
            </section>
          ) : null}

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

      {modal === "hint" ? (
        <Modal
          title={t("game.hintConfirmTitle")}
          onClose={() => setModal(null)}
          closeLabel={t("common.close")}
          footer={
            <>
              <button
                type="button"
                className="button button-ghost"
                onClick={() => setModal(null)}
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className="button button-primary"
                onClick={() => void confirmHint()}
                disabled={hintLoading}
              >
                {hintLoading ? t("common.loading") : t("game.hintConfirmAction")}
              </button>
            </>
          }
        >
          <p>{t("game.hintConfirmBody")}</p>
        </Modal>
      ) : null}

      {isAutoPlaying ? (
        <div className="modal-overlay">
          <div className="modal-content">
            <h2>{t("game.aiContinueTitle")}</h2>
            <p>{t("game.aiContinueIntro")}</p>
            <p>{t("game.aiContinueNote")}</p>
            {message ? (
              <p className="form-error" role="alert">{message}</p>
            ) : null}
            <div className="modal-actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setIsAutoPlaying(false)}
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className="button button-primary"
                onClick={continueAsAI}
              >
                {t("game.start")}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Note: Removed AISolverPanel since we're implementing direct auto-play */}
    </div>
  );
}
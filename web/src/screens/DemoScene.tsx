import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../context/AppContext";
import { api, findConfig } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { configSummary, firstConfigName, modeLabel } from "../lib/format";
import { formatDecimal } from "../lib/plural";
import type { AISolve, GameStatus, Guess } from "../types";
import { Board } from "../components/Board";
import { ConfigPicker } from "../components/ConfigPicker";
import { ErrorBox, Loading } from "../components/Feedback";
import { Icon } from "../components/Icon";

type Episode = {
  promise: Promise<AISolve>;
  controller: AbortController;
  id: number;
};
type Phase =
  | "idle"
  | "loading"
  | "typing"
  | "revealing"
  | "between"
  | "done"
  | "error";

const TYPE_MS = 135;
const REVEAL_MS = 420;
const BETWEEN_MS = 900;
const DWELL_MS = 5000;
const MAX_CONSECUTIVE_ERRORS = 3;

export function DemoScene() {
  const {
    t,
    locale,
    catalog,
    catalogError,
    reloadCatalog,
    bcStatus,
    bcError,
    reloadBC,
    active,
    navigate,
  } = useApp();
  const [configName, setConfigName] = useState("");
  const [showPicker, setShowPicker] = useState(false);
  const drawerRef = useRef<HTMLElement | null>(null);

  // Move focus into the settings drawer once, when it opens. Doing it in a ref
  // callback re-ran on every render and trapped keyboard users on the first
  // control while the demo kept updating.
  useEffect(() => {
    if (!showPicker) return;
    const first = drawerRef.current?.querySelector<HTMLElement>(
      "button, input, select, textarea",
    );
    first?.focus();
  }, [showPicker]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [paused, setPaused] = useState(false);
  const [trajectory, setTrajectory] = useState<AISolve | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [typed, setTyped] = useState<string[]>([]);
  const [revealed, setRevealed] = useState(0);
  const [games, setGames] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestId = useRef(0);
  const consecutiveErrors = useRef(0);
  // True only while the tab itself is hidden; a pause the user chose stays.
  const hiddenPause = useRef(false);
  // The next episode is requested while the finished one is still on screen.
  const nextEpisode = useRef<Episode | null>(null);
  const countedFor = useRef<AISolve | null>(null);
  const dwellLeft = useRef(DWELL_MS);
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  const bcNames = useMemo(
    () =>
      new Set(
        (bcStatus?.models ?? [])
          .filter((model) => model.available)
          .map((model) => model.config),
      ),
    [bcStatus],
  );
  const bcModel =
    bcStatus?.models.find((model) => model.config === configName) ?? null;

  useEffect(() => {
    if (configName || !catalog) return;
    if (active?.config && (bcStatus === null || bcNames.has(active.config))) {
      setConfigName(active.config);
      return;
    }
    if (bcStatus && bcNames.size > 0) {
      setConfigName([...bcNames][0]);
      return;
    }
    setConfigName(firstConfigName(catalog));
  }, [active, bcNames, bcStatus, catalog, configName]);

  // Changing the configuration always stops the current run; a new run only
  // starts from the explicit Start button, so two simulations can never overlap.
  useEffect(() => {
    abortRef.current?.abort();
    nextEpisode.current = null;
    dwellLeft.current = DWELL_MS;
    requestId.current += 1;
    setTrajectory(null);
    setPhase("idle");
    setPaused(false);
    setTyped([]);
    setRevealed(0);
    setStepIndex(0);
    setError(null);
    consecutiveErrors.current = 0;
  }, [configName]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      requestId.current += 1;
    },
    [],
  );

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        // Pause animation when tab is hidden, unless the user already paused.
        hiddenPause.current = !pausedRef.current;
        setPaused(true);
      } else if (hiddenPause.current) {
        // Resume only a pause that the hidden tab caused.
        hiddenPause.current = false;
        setPaused(false);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [paused]);

  useEffect(() => {
    if (!showPicker) return;

    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowPicker(false);
        // Return focus to the button that opened the drawer
        const openButton = document.querySelector(".demo-setup-button");
        if (openButton instanceof HTMLElement) {
          openButton.focus();
        }
      }

      // Handle tab key for focus trapping
      if (event.key === "Tab") {
        const drawer = document.getElementById("demo-settings");
        if (!drawer) return;

        const focusableElements = drawer.querySelectorAll(
          "button, input, select, textarea",
        ) as NodeListOf<HTMLElement>;

        if (focusableElements.length === 0) return;

        const firstElement = focusableElements[0];
        const lastElement = focusableElements[focusableElements.length - 1];

        if (event.shiftKey && document.activeElement === firstElement) {
          // Shift+Tab from first element - move to last
          event.preventDefault();
          lastElement.focus();
        } else if (!event.shiftKey && document.activeElement === lastElement) {
          // Tab from last element - move to first
          event.preventDefault();
          firstElement.focus();
        }
      }
    };

    document.addEventListener("keydown", onKey);

    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [showPicker]);

  const requestEpisode = useCallback((): Episode | null => {
    if (!configName) return null;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const id = requestId.current + 1;
    requestId.current = id;
    const promise = api.solve(configName, "bc", undefined, controller.signal);
    promise.catch(() => undefined);
    return { promise, controller, id };
  }, [configName]);

  const showFailure = useCallback(
    (caught: unknown) => {
      consecutiveErrors.current += 1;
      setError(
        consecutiveErrors.current >= MAX_CONSECUTIVE_ERRORS
          ? t("demo.retryLimitReached")
          : errorMessage(caught, t),
      );
      setPhase("error");
    },
    [t],
  );

  const playEpisode = useCallback(
    async (episode: Episode | null, fresh: boolean) => {
      if (!episode) return;
      if (fresh) {
        setError(null);
        setTrajectory(null);
        setTyped([]);
        setRevealed(0);
        setStepIndex(0);
      }
      setPhase("loading");
      try {
        const value = await episode.promise;
        if (
          episode.controller.signal.aborted ||
          episode.id !== requestId.current
        )
          return;
        setError(null);
        setTrajectory(value);
        setTyped([]);
        setRevealed(0);
        setStepIndex(0);
        setPhase("typing");
        consecutiveErrors.current = 0;
      } catch (caught) {
        if (episode.controller.signal.aborted) return;
        if (caught instanceof DOMException && caught.name === "AbortError")
          return;
        showFailure(caught);
      }
    },
    [showFailure],
  );

  const startGame = useCallback(async () => {
    nextEpisode.current = null;
    dwellLeft.current = DWELL_MS;
    setPaused(false);
    await playEpisode(requestEpisode(), true);
  }, [playEpisode, requestEpisode]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    nextEpisode.current = null;
    dwellLeft.current = DWELL_MS;
    requestId.current += 1;
    setPaused(false);
    setTrajectory(null);
    setTyped([]);
    setRevealed(0);
    setStepIndex(0);
    setError(null);
    setPhase("idle");
    consecutiveErrors.current = 0;
  }, []);

  // A single effect drives the animation. It schedules exactly one timeout for
  // the next transition and clears it on pause/stop/config change.
  useEffect(() => {
    if (paused || !trajectory) return;
    const step = trajectory.steps[stepIndex];

    if (phase === "typing" && step) {
      const letters = [...step.guess];
      if (typed.length < letters.length) {
        const timer = window.setTimeout(() => {
          setTyped(letters.slice(0, typed.length + 1));
        }, TYPE_MS);
        return () => window.clearTimeout(timer);
      }
      const timer = window.setTimeout(() => setPhase("revealing"), 240);
      return () => window.clearTimeout(timer);
    }

    if (phase === "revealing" && step) {
      const timer = window.setTimeout(() => {
        setRevealed(stepIndex + 1);
        setTyped([]);
        setPhase("between");
      }, REVEAL_MS);
      return () => window.clearTimeout(timer);
    }

    if (phase === "between" && step) {
      const last = stepIndex >= trajectory.steps.length - 1;
      const timer = window.setTimeout(
        () => {
          if (last) {
            setPhase("done");
          } else {
            setStepIndex((index) => index + 1);
            setTyped([]);
            setPhase("typing");
          }
        },
        last ? REVEAL_MS : BETWEEN_MS,
      );
      return () => window.clearTimeout(timer);
    }

    if (phase === "done") {
      // Count the finished episode once and ask for the next one right away, so
      // it is ready when the pause ends.
      if (countedFor.current !== trajectory) {
        countedFor.current = trajectory;
        dwellLeft.current = DWELL_MS;
        setGames((count) => count + 1);
      }
      if (!nextEpisode.current) nextEpisode.current = requestEpisode();

      const startedAt = Date.now();
      const timer = window.setTimeout(() => {
        const episode = nextEpisode.current;
        nextEpisode.current = null;
        dwellLeft.current = DWELL_MS;
        void playEpisode(episode, false);
      }, dwellLeft.current);
      return () => {
        window.clearTimeout(timer);
        dwellLeft.current = Math.max(
          0,
          dwellLeft.current - (Date.now() - startedAt),
        );
      };
    }

    return undefined;
  }, [
    paused,
    phase,
    playEpisode,
    requestEpisode,
    stepIndex,
    trajectory,
    typed.length,
  ]);

  const selectedConfig =
    catalog && configName ? findConfig(catalog, configName) : null;
  const revealedGuesses: Guess[] = (trajectory?.steps ?? [])
    .slice(0, revealed)
    .map((step) => ({
      word: step.guess,
      pattern: step.pattern,
      signals: step.signals,
      candidates_before: step.candidates_before,
      candidates_after: step.candidates_after,
    }));
  const boardStatus: GameStatus =
    phase === "done" && trajectory
      ? trajectory.solved
        ? "won"
        : "lost"
      : "in_progress";
  const currentStep = trajectory?.steps[stepIndex] ?? null;

  // Show placeholder when no letters typed yet, otherwise show actual typed letters
  const displayTyped =
    typed.length > 0 ? typed.join("") : currentStep?.guess || "";

  const canStart = Boolean(configName) && Boolean(bcModel?.available);
  const running = phase !== "idle" && phase !== "error";

  const statusLabel: Record<Phase, string> = {
    idle: t("demo.statusIdle"),
    loading: t("demo.statusLoading"),
    typing: t("demo.statusTyping"),
    revealing: t("demo.statusReveal"),
    between: t("demo.statusThinking"),
    done: trajectory?.solved ? t("demo.statusWon") : t("demo.statusLost"),
    error: t("demo.statusError"),
  };

  const progress = trajectory
    ? Math.round(
        (Math.min(
          revealed + (phase === "done" ? 0 : 1),
          trajectory.steps.length,
        ) /
          Math.max(1, trajectory.steps.length)) *
          100,
      )
    : 0;

  if (!catalog) {
    return (
      <div className="demo-scene">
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

  return (
    <div className="demo-scene">
      <header className="demo-header">
        <button
          type="button"
          className="icon-button demo-back"
          onClick={() => navigate("home")}
          aria-label={t("common.back")}
        >
          <Icon name="arrow-left" size={20} />
        </button>
        <div className="demo-title">
          <p className="eyebrow">
            <span className="demo-live-dot" aria-hidden="true" />
            {t("demo.eyebrow")}
          </p>
          <h1>{t("demo.title")}</h1>
          <p className="muted small">
            {selectedConfig
              ? configSummary(selectedConfig, locale, t)
              : configName}
          </p>
        </div>
        <div className="demo-controls">
          <button
            type="button"
            className={`button button-secondary button-small demo-setup-button ${showPicker ? "active" : ""}`}
            onClick={() => setShowPicker((value) => !value)}
            aria-expanded={showPicker}
            aria-controls="demo-settings"
            aria-label={t("demo.changeConfig")}
          >
            <Icon name="sliders" size={15} />
            <span>{t("demo.changeConfig")}</span>
          </button>
          {phase === "idle" || phase === "error" ? (
            <button
              type="button"
              className="button button-primary button-small"
              onClick={() => void startGame()}
              disabled={!canStart}
            >
              <Icon name="play" size={15} />
              <span>{t("demo.start")}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                className="button button-small demo-pause-button button-primary"
                onClick={() => {
                  hiddenPause.current = false;
                  setPaused((value) => !value);
                }}
              >
                <Icon name={paused ? "play" : "pause"} size={15} />
                <span>{paused ? t("demo.resume") : t("demo.pause")}</span>
              </button>
              <button
                type="button"
                className="button button-danger button-small"
                onClick={stop}
              >
                <Icon name="stop" size={14} />
                <span>{t("demo.stop")}</span>
              </button>
            </>
          )}
        </div>
      </header>

      {bcError ? (
        <ErrorBox
          message={bcError}
          actionLabel={t("common.retry")}
          onAction={reloadBC}
        />
      ) : null}

      {bcStatus && bcNames.size === 0 ? (
        <div className="notice notice-warning">
          <strong>{t("demo.noAgentTitle")}</strong>
          <p className="muted small">
            Агент недоступен для демонстрационного режима. Пожалуйста, выберите
            конфигурацию с доступным агентом.
          </p>
        </div>
      ) : null}

      <div className="demo-stage">
        <section className="demo-board-panel">
          <div className="demo-panel-head">
            <div className="demo-status">
              <span
                className={`demo-pulse ${
                  phase === "loading" ||
                  phase === "typing" ||
                  phase === "revealing" ||
                  phase === "between"
                    ? "active"
                    : ""
                }`}
                aria-hidden="true"
              />
              <span>{statusLabel[phase]}</span>
              {paused ? (
                <span className="badge badge-neutral">{t("demo.paused")}</span>
              ) : null}
            </div>
            {trajectory ? (
              <span className="demo-step-chip">
                {t("demo.attemptProgress", {
                  n: Math.min(
                    revealed + (phase === "done" ? 0 : 1),
                    trajectory.steps.length,
                  ),
                  total: trajectory.steps.length,
                })}
              </span>
            ) : null}
          </div>

          <div className="demo-progress" aria-hidden="true">
            <span style={{ width: `${progress}%` }} />
          </div>

          <div className="demo-answer" aria-live="polite">
            <span className="demo-answer-label">{t("demo.secretWord")}</span>
            <span className="demo-answer-word">
              {trajectory ? trajectory.answer : "· · · · ·"}
            </span>
          </div>

          <div className="demo-board-wrap">
            {selectedConfig ? (
              <Board
                config={selectedConfig}
                guesses={revealedGuesses}
                current={typed.join("")}
                status={boardStatus}
                animateIndex={revealed > 0 ? revealed - 1 : null}
                shake={false}
              />
            ) : null}
          </div>

          <div className="demo-underboard">
            <div className="demo-underboard-item">
              <span>{t("demo.candidatesLeft")}</span>
              <strong>
                {currentStep?.candidates_after ??
                  trajectory?.candidates_initial ??
                  "—"}
              </strong>
            </div>
            <div className="demo-underboard-item">
              <span>{t("demo.legalMoves")}</span>
              <strong>{currentStep?.legal_actions_before ?? "—"}</strong>
            </div>
            <div className="demo-underboard-item">
              <span>{t("demo.currentMove")}</span>
              <strong className="mono">
                {currentStep
                  ? phase === "done"
                    ? currentStep.guess
                    : displayTyped
                  : "—"}
              </strong>
            </div>
          </div>

          <div className="demo-result-slot">
            {!error && phase !== "done" ? (
              <div className="demo-live-note" aria-live="polite">
                <Icon name="spark" size={20} />
                <div>
                  <strong>
                    {phase === "idle"
                      ? t("demo.idleTitle")
                      : currentStep
                        ? t("demo.liveTitle", {
                            n: Math.min(
                              stepIndex + 1,
                              trajectory?.steps.length ?? 1,
                            ),
                          })
                        : t("demo.requesting")}
                  </strong>
                  <p className="muted small">
                    {phase === "idle"
                      ? t("demo.idleBody")
                      : currentStep
                        ? t("demo.liveBody", {
                            n: currentStep.candidates_before,
                          })
                        : t("demo.liveWaiting")}
                  </p>
                </div>
              </div>
            ) : null}
            {error ? (
              <ErrorBox
                message={error}
                actionLabel={t("common.retry")}
                onAction={() => void startGame()}
              />
            ) : null}
            {phase === "done" && trajectory ? (
              <div
                className={`demo-summary ${trajectory.solved ? "result-won" : "result-lost"}`}
              >
                <div className="demo-summary-head">
                  <span className="result-icon" aria-hidden="true">
                    <Icon
                      name={trajectory.solved ? "trophy" : "target"}
                      size={20}
                    />
                  </span>
                  <div>
                    <h2>
                      {trajectory.solved
                        ? t("demo.wonTitle")
                        : t("demo.lostTitle")}
                    </h2>
                    <p className="muted small">
                      {t("common.answer")}: <strong>{trajectory.answer}</strong>
                    </p>
                  </div>
                </div>
                <p className="muted small">
                  {t("demo.modelLine", {
                    model: t("home.heroAgent"),
                    duration: formatDecimal(trajectory.duration_s, locale),
                  })}
                </p>
                <p className="demo-loop-note">{t("demo.autoLoop")}</p>
                <div
                  className={`demo-countdown ${paused ? "is-paused" : ""}`}
                  aria-hidden="true"
                >
                  <span
                    style={{ ["--demo-dwell" as string]: `${DWELL_MS}ms` }}
                  />
                </div>
              </div>
            ) : null}
          </div>
        </section>

        <aside className="demo-side">
          <section className="card demo-agent-card">
            <div className="agent-card-head">
              <div>
                <p className="eyebrow">{t("demo.agentTitle")}</p>
                <h2>
                  {bcModel?.available
                    ? t("demo.agentLive")
                    : t("demo.agentOffline")}
                </h2>
              </div>
              <span className="agent-orb" aria-hidden="true">
                <Icon name="brain" size={23} />
              </span>
            </div>
            {bcStatus === null ? (
              <Loading label={t("home.agentChecking")} />
            ) : (
              <>
                <div className="agent-status">
                  <span
                    className={`agent-dot ${bcModel?.available ? "online" : "offline"}`}
                    aria-hidden="true"
                  />
                  <div>
                    <strong>
                      {selectedConfig
                        ? modeLabel(selectedConfig.mode, t)
                        : configName}
                    </strong>
                    <p className="muted small">
                      {bcModel?.reason ??
                        t("demo.agentParams", { n: bcModel?.parameters ?? 0 })}
                    </p>
                  </div>
                </div>
                <dl className="agent-facts">
                  <div>
                    <dt>{t("demo.gamesPlayed")}</dt>
                    <dd>{games}</dd>
                  </div>
                  <div>
                    <dt>{t("demo.candidatesLeft")}</dt>
                    <dd>{currentStep?.candidates_after ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>{t("demo.legalMoves")}</dt>
                    <dd>{currentStep?.legal_actions_before ?? "—"}</dd>
                  </div>
                </dl>
                <div className="demo-model-line">
                  <span className="badge badge-primary">
                    {t("home.heroAgent")}
                  </span>
                  <code>
                    {bcModel?.checkpoint?.split("/").slice(-2).join("/") ??
                      t("demo.agentOffline")}
                  </code>
                </div>
              </>
            )}
          </section>

          <section className="card demo-trace">
            <div className="section-heading">
              <p className="eyebrow">{t("demo.trace")}</p>
              {trajectory ? (
                <span className="badge badge-neutral">
                  {revealed} / {trajectory.steps.length}
                </span>
              ) : null}
            </div>
            {trajectory ? (
              <ol
                className="trace-list"
                style={
                  {
                    "--rows": selectedConfig?.max_attempts ?? 6,
                  } as React.CSSProperties
                }
              >
                {trajectory.steps.map((step, index) => {
                  const shown = index < revealed;
                  const active = index === stepIndex && phase !== "done";
                  return (
                    <li
                      key={`${step.guess}-${index}`}
                      className={shown ? "shown" : active ? "active" : ""}
                    >
                      <span className="trace-index">{index + 1}</span>
                      <span className="trace-word">
                        {shown
                          ? step.guess
                          : active
                            ? typed.join("") || "…"
                            : "· · ·"}
                      </span>
                      <span className="muted small">
                        {shown
                          ? `${step.candidates_before} → ${step.candidates_after}`
                          : ""}
                      </span>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="muted small">{t("demo.traceEmpty")}</p>
            )}
          </section>

          <section className={`demo-phase-card ${running ? "is-running" : ""}`}>
            <p className="eyebrow">{t("demo.episode")}</p>
            <div className="demo-phase-value">
              <strong>{games.toString().padStart(2, "0")}</strong>
              <span>{t("demo.gamesPlayed")}</span>
            </div>
            <div className="demo-progress" aria-hidden="true">
              <span style={{ width: `${progress}%` }} />
            </div>
          </section>
        </aside>
      </div>

      {showPicker ? (
        <div
          className="demo-drawer-layer"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowPicker(false);
          }}
        >
          <aside
            className="demo-drawer"
            id="demo-settings"
            role="dialog"
            aria-modal="true"
            aria-label={t("demo.runSettings")}
            ref={drawerRef}
          >
            <header className="demo-drawer-head">
              <div>
                <p className="eyebrow">{t("demo.pickConfig")}</p>
                <h2>{t("demo.runSettings")}</h2>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setShowPicker(false)}
                aria-label={t("common.close")}
              >
                <Icon name="close" size={18} />
              </button>
            </header>
            <div className="demo-drawer-body">
              <p className="muted small">{t("demo.runSettingsBody")}</p>
              <ConfigPicker
                catalog={catalog}
                value={configName}
                onChange={setConfigName}
                idPrefix="demo"
                bcOnly
              />
            </div>
            <footer className="demo-drawer-foot">
              <button
                type="button"
                className="button button-primary button-wide"
                onClick={() => setShowPicker(false)}
              >
                {t("common.done")}
              </button>
            </footer>
          </aside>
        </div>
      ) : null}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../context/AppContext";
import { api, findConfig } from "../lib/api";
import { errorMessage } from "../lib/errors";
import { configSummary, firstConfigName } from "../lib/format";
import type { AISolve, GameStatus, Guess } from "../types";
import { Board } from "../components/Board";
import { ConfigPicker } from "../components/ConfigPicker";
import { ErrorBox, Loading } from "../components/Feedback";

type Phase = "idle" | "loading" | "typing" | "revealing" | "between" | "done" | "error";

const TYPE_MS = 135;
const REVEAL_MS = 420;
const BETWEEN_MS = 900;
const LOOP_MS = 2100;

export function DemoScene() {
  const { t, locale, catalog, catalogError, reloadCatalog, bcStatus, bcError, reloadBC, active, navigate } =
    useApp();
  const [configName, setConfigName] = useState("");
  const [showPicker, setShowPicker] = useState(false);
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

  const bcNames = useMemo(
    () =>
      new Set(
        (bcStatus?.models ?? [])
          .filter((model) => model.available)
          .map((model) => model.config),
      ),
    [bcStatus],
  );
  const bcModel = bcStatus?.models.find((model) => model.config === configName) ?? null;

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
    requestId.current += 1;
    setTrajectory(null);
    setPhase("idle");
    setPaused(false);
    setTyped([]);
    setRevealed(0);
    setStepIndex(0);
    setError(null);
  }, [configName]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      requestId.current += 1;
    },
    [],
  );

  const startGame = useCallback(async () => {
    if (!configName) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const id = requestId.current + 1;
    requestId.current = id;
    setPaused(false);
    setError(null);
    setTrajectory(null);
    setTyped([]);
    setRevealed(0);
    setStepIndex(0);
    setPhase("loading");
    try {
      const value = await api.solve(configName, "bc", undefined, controller.signal);
      if (controller.signal.aborted || id !== requestId.current) return;
      setTrajectory(value);
      setGames((count) => count + 1);
      setPhase("typing");
    } catch (caught) {
      if (controller.signal.aborted) return;
      if (caught instanceof DOMException && caught.name === "AbortError") return;
      setError(errorMessage(caught, t));
      setPhase("error");
    }
  }, [configName, t]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    requestId.current += 1;
    setPaused(false);
    setTrajectory(null);
    setTyped([]);
    setRevealed(0);
    setStepIndex(0);
    setError(null);
    setPhase("idle");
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
      const timer = window.setTimeout(() => {
        if (last) {
          setPhase("done");
        } else {
          setStepIndex((index) => index + 1);
          setTyped([]);
          setPhase("typing");
        }
      }, last ? REVEAL_MS : BETWEEN_MS);
      return () => window.clearTimeout(timer);
    }

    if (phase === "done") {
      const timer = window.setTimeout(() => void startGame(), LOOP_MS);
      return () => window.clearTimeout(timer);
    }

    return undefined;
  }, [paused, phase, startGame, stepIndex, trajectory, typed.length]);

  const selectedConfig =
    catalog && configName ? findConfig(catalog, configName) : null;
  const revealedGuesses: Guess[] = (trajectory?.steps ?? [])
    .slice(0, revealed)
    .map((step) => ({ word: step.guess, pattern: step.pattern, signals: step.signals }));
  const boardStatus: GameStatus =
    phase === "done" && trajectory ? (trajectory.solved ? "won" : "lost") : "in_progress";
  const currentStep = trajectory?.steps[stepIndex] ?? null;
  const canStart = Boolean(configName) && Boolean(bcModel?.available);

  const statusLabel: Record<Phase, string> = {
    idle: t("demo.statusIdle"),
    loading: t("demo.statusLoading"),
    typing: t("demo.statusTyping"),
    revealing: t("demo.statusReveal"),
    between: t("demo.statusThinking"),
    done: trajectory?.solved ? t("demo.statusWon") : t("demo.statusLost"),
    error: t("demo.statusError"),
  };

  if (!catalog) {
    return (
      <div className="demo-scene">
        {catalogError ? (
          <ErrorBox message={catalogError} actionLabel={t("common.retry")} onAction={reloadCatalog} />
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
          ←
        </button>
        <div className="demo-title">
          <p className="eyebrow">{t("demo.eyebrow")}</p>
          <h1>{t("demo.title")}</h1>
          <p className="muted small">
            {selectedConfig ? configSummary(selectedConfig, locale, t) : configName}
          </p>
        </div>
        <div className="demo-controls">
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => setShowPicker((value) => !value)}
          >
            {t("demo.changeConfig")}
          </button>
          {phase === "idle" || phase === "error" ? (
            <button
              type="button"
              className="button button-primary button-small"
              onClick={() => void startGame()}
              disabled={!canStart}
            >
              {t("demo.start")}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="button button-secondary button-small"
                onClick={() => setPaused((value) => !value)}
              >
                {paused ? t("demo.resume") : t("demo.pause")}
              </button>
              <button
                type="button"
                className="button button-danger button-small"
                onClick={stop}
              >
                {t("demo.stop")}
              </button>
            </>
          )}
        </div>
      </header>

      {showPicker ? (
        <section className="card demo-picker">
          <p className="eyebrow">{t("demo.pickConfig")}</p>
          <p className="muted small">{t("demo.pickConfigBody")}</p>
          <ConfigPicker
            catalog={catalog}
            value={configName}
            onChange={setConfigName}
            idPrefix="demo"
            bcOnly
          />
        </section>
      ) : null}

      {bcError ? (
        <ErrorBox message={bcError} actionLabel={t("common.retry")} onAction={reloadBC} />
      ) : null}

      {bcStatus && bcNames.size === 0 ? (
        <div className="notice notice-warning">
          <strong>{t("demo.noAgentTitle")}</strong>
          <p className="muted small">{t("demo.noAgentBody")}</p>
        </div>
      ) : null}

      <div className="demo-stage">
        <section className="demo-board-panel">
          <div className="demo-status">
            <span
              className={`demo-pulse ${phase === "loading" || phase === "typing" || phase === "revealing" ? "active" : ""}`}
              aria-hidden="true"
            />
            <span>{statusLabel[phase]}</span>
            {paused ? <span className="badge badge-neutral">{t("demo.paused")}</span> : null}
            {trajectory ? (
              <span className="muted small">
                {t("demo.attemptProgress", {
                  n: Math.min(revealed + (phase === "done" ? 0 : 1), trajectory.steps.length),
                  total: trajectory.steps.length,
                })}
              </span>
            ) : null}
          </div>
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
          {phase === "loading" ? <Loading label={t("demo.requesting")} /> : null}
          {error ? (
            <ErrorBox
              message={error}
              actionLabel={t("common.retry")}
              onAction={() => void startGame()}
            />
          ) : null}
          {phase === "done" && trajectory ? (
            <div className={`demo-summary ${trajectory.solved ? "result-won" : "result-lost"}`}>
              <h2>{trajectory.solved ? t("demo.wonTitle") : t("demo.lostTitle")}</h2>
              <p>
                {t("common.answer")}: <strong>{trajectory.answer}</strong>
              </p>
              <p className="muted small">
                {t("demo.modelLine", {
                  model: trajectory.model_label,
                  duration: trajectory.duration_s.toFixed(2),
                })}
              </p>
              <p className="muted small">{t("demo.autoLoop")}</p>
            </div>
          ) : null}
        </section>

        <aside className="demo-side">
          <section className="card demo-agent-card">
            <p className="eyebrow">{t("demo.agentTitle")}</p>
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
                      {bcModel?.available ? t("demo.agentLive") : t("demo.agentOffline")}
                    </strong>
                    <p className="muted small">
                      {bcModel?.reason ?? t("demo.agentParams", { n: bcModel?.parameters ?? 0 })}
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
              </>
            )}
          </section>

          <section className="card demo-trace">
            <p className="eyebrow">{t("demo.trace")}</p>
            {trajectory ? (
              <ol className="trace-list">
                {trajectory.steps.map((step, index) => {
                  const shown = index < revealed;
                  const active = index === stepIndex && phase !== "done";
                  return (
                    <li key={`${step.guess}-${index}`} className={shown ? "shown" : active ? "active" : ""}>
                      <span className="trace-index">{index + 1}</span>
                      <span className="trace-word">
                        {shown ? step.guess : active ? typed.join("") || "…" : "· · ·"}
                      </span>
                      <span className="muted small">
                        {shown ? `${step.candidates_before} → ${step.candidates_after}` : ""}
                      </span>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="muted small">{t("demo.traceEmpty")}</p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";
import { useApp } from "../context/AppContext";
import { api, ApiError, findConfig } from "../lib/api";
import { configSummary, firstConfigName } from "../lib/format";
import { errorMessage } from "../lib/errors";
import type { Config, GameState } from "../types";
import { ConfigPicker } from "../components/ConfigPicker";
import { ErrorBox, Loading } from "../components/Feedback";

function defaultConfigName(catalogNames: string[]): string {
  return catalogNames.includes("en_5_normal") ? "en_5_normal" : (catalogNames[0] ?? "");
}

export function HomeScreen() {
  const {
    t,
    locale,
    catalog,
    catalogError,
    reloadCatalog,
    navigate,
    active,
    setActiveGame,
    streak,
    activityReady,
  } = useApp();
  const [configName, setConfigName] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeState, setActiveState] = useState<GameState | null>(null);

  useEffect(() => {
    if (!catalog || configName) return;
    const names: string[] = [];
    for (const language of catalog.languages) {
      for (const configs of Object.values(language.lengths)) {
        for (const config of configs) names.push(config.name);
      }
    }
    setConfigName(defaultConfigName(names) || firstConfigName(catalog));
  }, [catalog, configName]);

  useEffect(() => {
    if (!active) {
      setActiveState(null);
      return;
    }
    let cancelled = false;
    api
      .getSession(active.sessionId, active.sessionToken)
      .then((state) => {
        if (!cancelled) setActiveState(state);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        if (caught instanceof ApiError && caught.code === "unknown_session") {
          setActiveGame(null);
          setActiveState(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active, setActiveGame]);

  const startInfinite = async () => {
    if (!configName) return;
    setStarting(true);
    setError(null);
    try {
      const state = await api.createGame(configName);
      setActiveGame({
        sessionId: state.session_id,
        sessionToken: state.session_token ?? "",
        config: state.config.name,
        language: state.config.language,
      });
      navigate("game");
    } catch (caught) {
      setError(errorMessage(caught, t));
    } finally {
      setStarting(false);
    }
  };

  const selectedConfig: Config | null =
    catalog && configName ? findConfig(catalog, configName) : null;
  const activeConfig = activeState?.config ?? null;
  const activeFinished = activeState ? activeState.status !== "in_progress" : false;

  return (
    <div className="screen home-screen">
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">WordleAI</p>
          <h1>{t("home.heroTitle")}</h1>
          <p>{t("home.heroBody")}</p>
        </div>
        <div className="hero-tiles" aria-hidden="true">
          {["W", "O", "R", "D", "L"].map((letter, index) => (
            <span
              key={letter}
              className={`hero-tile ${
                index === 0 ? "tile-green" : index === 2 ? "tile-yellow" : "tile-grey"
              }`}
            >
              {letter}
            </span>
          ))}
        </div>
      </section>

      {active && activeState ? (
        <section className="card continue-card">
          <div>
            <p className="eyebrow">{t("home.continueTitle")}</p>
            <h2>{t("game.title")}</h2>
            <p className="muted">
              {configSummary(activeConfig ?? activeState.config, locale, t)} ·{" "}
              {t("common.attemptsShort", { n: activeState.attempts_used })}
            </p>
          </div>
          <div className="continue-actions">
            <span
              className={`badge ${
                activeFinished
                  ? activeState.status === "won"
                    ? "badge-success"
                    : "badge-danger"
                  : "badge-neutral"
              }`}
            >
              {activeFinished
                ? activeState.status === "won"
                  ? t("common.won")
                  : t("common.lost")
                : t("common.inProgress")}
            </span>
            <button type="button" className="button button-primary" onClick={() => navigate("game")}>
              {t("home.continue")}
            </button>
          </div>
        </section>
      ) : null}

      <div className="home-grid">
        <section className="card">
          <p className="eyebrow">{t("home.newGame")}</p>
          <h2>{t("home.infiniteBody")}</h2>
          {catalog ? (
            <>
              <ConfigPicker
                catalog={catalog}
                value={configName}
                onChange={setConfigName}
                idPrefix="home"
              />
              <button
                type="button"
                className="button button-primary button-wide"
                onClick={() => void startInfinite()}
                disabled={starting || !selectedConfig}
              >
                {starting ? t("common.loading") : t("home.startGame")}
              </button>
              <p className="muted small">{t("home.assistedNote")}</p>
            </>
          ) : catalogError ? (
            <ErrorBox message={catalogError} actionLabel={t("common.retry")} onAction={reloadCatalog} />
          ) : (
            <Loading label={t("common.loading")} />
          )}
          {error ? <ErrorBox message={error} /> : null}
        </section>

        <section className="card streak-card">
          <div>
            <p className="eyebrow">{t("home.streakTitle")}</p>
            <h2>{t("home.streakBody")}</h2>
          </div>
          <div className="streak-values">
            <div className="stat-card">
              <span className="stat-value">{activityReady ? streak.current : "—"}</span>
              <span className="stat-label">{t("home.streakCurrent")}</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{activityReady ? streak.max : "—"}</span>
              <span className="stat-label">{t("home.streakMax")}</span>
            </div>
          </div>
          <p className="muted small">{t("home.streakNote")}</p>
        </section>
      </div>

      <section className="feature-grid">
        <article className="feature-card">
          <span className="feature-icon" aria-hidden="true">
            ◈
          </span>
          <h3>{t("home.features.ai")}</h3>
          <p>{t("home.features.aiBody")}</p>
        </article>
        <article className="feature-card">
          <span className="feature-icon" aria-hidden="true">
            ▥
          </span>
          <h3>{t("home.features.stats")}</h3>
          <p>{t("home.features.statsBody")}</p>
        </article>
        <article className="feature-card">
          <span className="feature-icon" aria-hidden="true">
            ⌁
          </span>
          <h3>{t("home.features.offline")}</h3>
          <p>{t("home.features.offlineBody")}</p>
        </article>
      </section>
    </div>
  );
}

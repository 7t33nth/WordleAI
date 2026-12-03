import { useEffect, useState } from "react";
import { useApp } from "../context/AppContext";
import { api, ApiError, findConfig } from "../lib/api";
import { configSummary, firstConfigName, languageName } from "../lib/format";
import { errorMessage } from "../lib/errors";
import { formatDailyDate } from "../lib/stats";
import type { Config, DailyHistoryEntry, GameState } from "../types";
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
    dailyLanguage,
    setDailyLanguage,
  } = useApp();
  const [configName, setConfigName] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeState, setActiveState] = useState<GameState | null>(null);
  const [dailyToday, setDailyToday] = useState<DailyHistoryEntry | null>(null);
  const [dailyLoading, setDailyLoading] = useState(false);
  const [dailyError, setDailyError] = useState<string | null>(null);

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

  useEffect(() => {
    let cancelled = false;
    setDailyLoading(true);
    api
      .dailyHistory(dailyLanguage, 5)
      .then((history) => {
        if (cancelled) return;
        const today = new Date().toISOString().slice(0, 10);
        setDailyToday(history.entries.find((entry) => entry.daily_date === today) ?? null);
        setDailyError(null);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setDailyError(errorMessage(caught, t));
      })
      .finally(() => {
        if (!cancelled) setDailyLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dailyLanguage, t]);

  const startInfinite = async () => {
    if (!configName) return;
    setStarting(true);
    setError(null);
    try {
      const state = await api.createGame(configName);
      setActiveGame({
        sessionId: state.session_id,
        sessionToken: state.session_token ?? "",
        kind: "infinite",
        config: state.config.name,
        language: state.config.language,
        dailyDate: null,
      });
      navigate("game");
    } catch (caught) {
      setError(errorMessage(caught, t));
    } finally {
      setStarting(false);
    }
  };

  const startDaily = async (language: string) => {
    setStarting(true);
    setError(null);
    setDailyError(null);
    try {
      const state = await api.startDaily(language);
      setDailyLanguage(language);
      setActiveGame({
        sessionId: state.session_id,
        sessionToken: state.session_token ?? "",
        kind: "daily",
        config: state.config.name,
        language: state.config.language,
        dailyDate: state.daily_date,
      });
      navigate("game");
    } catch (caught) {
      setDailyError(errorMessage(caught, t));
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
            <h2>{activeState.kind === "daily" ? t("game.dailyTitle") : t("game.title")}</h2>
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
          <p className="eyebrow">{t("home.infiniteTitle")}</p>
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

        <section className="card daily-card">
          <p className="eyebrow">{t("home.dailyTitle")}</p>
          <h2>{t("home.dailyBody")}</h2>

          {catalog ? (
            <div className="daily-language-row">
              {catalog.daily_languages.map((language) => (
                <button
                  key={language}
                  type="button"
                  className={`pill ${dailyLanguage === language ? "selected" : ""}`}
                  onClick={() => setDailyLanguage(language)}
                  aria-pressed={dailyLanguage === language}
                >
                  {languageName(language, locale)}
                </button>
              ))}
            </div>
          ) : null}

          {dailyLoading ? <Loading label={t("common.loading")} /> : null}

          {dailyToday ? (
            <div className="daily-status">
              <span
                className={`badge ${
                  dailyToday.status === "won"
                    ? "badge-success"
                    : dailyToday.status === "lost"
                      ? "badge-danger"
                      : "badge-neutral"
                }`}
              >
                {dailyToday.status === "won"
                  ? t("common.won")
                  : dailyToday.status === "lost"
                    ? t("common.lost")
                    : t("common.inProgress")}
              </span>
              {dailyToday.assisted ? (
                <span className="badge badge-assisted">{t("common.assisted")}</span>
              ) : null}
              <span className="muted small">
                {formatDailyDate(dailyToday.daily_date, locale)} ·{" "}
                {t("common.attemptsShort", { n: dailyToday.attempts_used })}
              </span>
            </div>
          ) : null}

          {dailyToday && dailyToday.status !== "in_progress" ? (
            <>
              <p className="muted small">{t("home.dailyDone")}</p>
              <button
                type="button"
                className="button button-secondary button-wide"
                onClick={() => navigate("daily")}
              >
                {t("home.dailyHistory")}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="button button-primary button-wide"
              onClick={() => void startDaily(dailyLanguage)}
              disabled={starting}
            >
              {dailyToday ? t("daily.resume") : t("home.startDaily")}
            </button>
          )}
          {dailyError ? <ErrorBox message={dailyError} /> : null}
          <p className="muted small">{t("home.assistedNote")}</p>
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

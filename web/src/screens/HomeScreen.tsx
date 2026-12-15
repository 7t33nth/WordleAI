import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../context/AppContext";
import { api, findConfig } from "../lib/api";
import { configSummary, firstConfigName } from "../lib/format";
import { errorMessage } from "../lib/errors";
import { addDays, localDateKey, parseDateKey } from "../lib/localDate";
import { metricDecimal, metricInt, researchMetrics } from "../lib/researchMetrics";
import type { Config } from "../types";
import { ConfigPicker } from "../components/ConfigPicker";
import { ErrorBox, Loading } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { RecordedBoard } from "../components/RecordedBoard";
import { homeRecordedGame } from "../lib/recordedGames";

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
    setActiveGame,
    bcStatus,
    bcError,
    reloadBC,
    activityDays,
    activityReady,
    streak,
  } = useApp();
  const [configName, setConfigName] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setupRef = useRef<HTMLElement | null>(null);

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
        finished: false,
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
  const bcModel = bcStatus?.models.find((model) => model.config === configName) ?? null;
  const readyModels = bcStatus?.models.filter((model) => model.available).length ?? 0;
  const totalModels = bcStatus?.models.length ?? 0;

  const todayKey = localDateKey();
  const activity = useMemo(() => new Set(activityDays), [activityDays]);
  const week = useMemo(() => {
    const labels = new Intl.DateTimeFormat(locale === "ru" ? "ru" : "en", {
      weekday: "short",
    });
    return Array.from({ length: 7 }, (_, index) => {
      const key = addDays(todayKey, index - 6);
      if (!key) return null;
      const parts = parseDateKey(key);
      const date = parts ? new Date(parts.year, parts.month - 1, parts.day) : new Date();
      return {
        key,
        label: labels.format(date).replace(".", ""),
        active: activity.has(key),
        today: key === todayKey,
      };
    }).filter((day): day is NonNullable<typeof day> => day !== null);
  }, [activity, locale, todayKey]);

  const scrollToSetup = () => {
    setupRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => {
      setupRef.current?.querySelector<HTMLElement>('[role="option"]')?.focus({ preventScroll: true });
    }, 420);
  };

  const englishMetrics = researchMetrics.englishNormal;
  const trainingMetrics = researchMetrics.training;

  return (
    <div className="screen home-screen">
      <section className="hero">
        <div className="hero-copy">
          <h1>{t("home.heroTitle")}</h1>
          <p className="hero-body">{t("home.heroBody")}</p>
          <div className="hero-actions">
            <button type="button" className="button button-primary button-hero" onClick={() => navigate("demo")}>
              <Icon name="play" size={17} />
              {t("demo.launch")}
            </button>
            <button type="button" className="button button-secondary button-hero" onClick={scrollToSetup}>
              {t("home.startPlaying")}
              <Icon name="arrow-right" size={17} />
            </button>
          </div>
          <div className="hero-proof">
            <div className="hero-proof-item">
              <strong>{metricInt(trainingMetrics.parameters, locale)}</strong>
              <span>{t("lab.heroStatParams")}</span>
            </div>
            <div className="hero-proof-item">
              <strong>{metricDecimal(englishMetrics.latencyRatio, locale, 1)}×</strong>
              <span>{t("home.metricLatencyContext")}</span>
            </div>
            <div className="hero-proof-item">
              <strong>
                {metricInt(englishMetrics.bc.wins, locale)} /{" "}
                {metricInt(englishMetrics.bc.n, locale)}
              </strong>
              <span>{t("home.metricWinContext", { wins: metricInt(englishMetrics.bc.wins, locale), total: metricInt(englishMetrics.bc.n, locale) })}</span>
            </div>
          </div>
          <button type="button" className="hero-lab-link" onClick={() => navigate("lab")}>
            {t("home.metricMethodology")}
            <Icon name="arrow-up-right" size={15} />
          </button>
        </div>

        <div className="hero-stage">
          <RecordedBoard
            game={homeRecordedGame}
            label={t("home.recordedLabel")}
            className="hero-recorded-board"
          />
        </div>
      </section>

      <div className="home-layout">
        <section className="card setup-card" ref={setupRef} id="new-game" aria-labelledby="new-game-title">
          <div className="section-heading setup-heading">
            <div>
              <p className="eyebrow">{t("home.newGame")}</p>
              <h2 id="new-game-title">{t("home.infiniteBody")}</h2>
            </div>
            {bcModel?.available ? (
              <span className="badge badge-success">
                <Icon name="check" size={13} />
                {t("home.agentReady")}
              </span>
            ) : (
              <span className="badge badge-neutral">{t("mode.normal")}</span>
            )}
          </div>

          {catalog ? (
            <>
              <ConfigPicker
                catalog={catalog}
                value={configName}
                onChange={setConfigName}
                idPrefix="home"
              />
              <div className="setup-actions">
                <button
                  type="button"
                  className="button button-primary button-hero setup-start"
                  onClick={() => void startInfinite()}
                  disabled={starting || !selectedConfig}
                >
                  {starting ? t("common.loading") : t("home.startGame")}
                  {!starting ? <Icon name="arrow-right" size={17} /> : null}
                </button>
                <p className="muted small">{t("home.assistedNote")}</p>
              </div>
            </>
          ) : catalogError ? (
            <ErrorBox message={catalogError} actionLabel={t("common.retry")} onAction={reloadCatalog} />
          ) : (
            <Loading label={t("common.loading")} />
          )}
          {error ? <ErrorBox message={error} /> : null}
        </section>

        <aside className="home-rail">
          <section className="card streak-panel" aria-labelledby="home-streak-title">
            <div className="streak-panel-head">
              <span className="streak-flame" aria-hidden="true">
                <Icon name="flame" size={21} />
              </span>
              <div>
                <p className="eyebrow" id="home-streak-title">{t("home.streakTitle")}</p>
                <p className="muted small">{t("home.streakBody")}</p>
              </div>
            </div>
            <div className="streak-main">
              <div>
                <strong>{streak.current}</strong>
                <span>{t("home.streakCurrent")}</span>
              </div>
              <div className="streak-best">
                <Icon name="trophy" size={16} />
                <span>{t("home.streakMax")}</span>
                <strong>{streak.max}</strong>
              </div>
            </div>
            <div className="streak-week">
              <div className="streak-week-head">
                <span>{t("home.last7Days")}</span>
                <span className={activity.has(todayKey) ? "streak-today on" : "streak-today"}>
                  {activity.has(todayKey) ? t("home.todayPlayed") : t("home.todayIdle")}
                </span>
              </div>
              <div className="week-days">
                {activityReady
                  ? week.map((day) => (
                      <div className="week-day" key={day.key}>
                        <span className={`week-dot ${day.active ? "on" : ""} ${day.today ? "today" : ""}`} />
                        <small>{day.label}</small>
                      </div>
                    ))
                  : null}
              </div>
            </div>
          </section>

          <section className="card agent-card" aria-labelledby="home-agent-title">
            <div className="agent-card-head">
              <div>
                <p className="eyebrow" id="home-agent-title">{t("home.agentTitle")}</p>
                <h2>{t("home.agentBody")}</h2>
              </div>
              <span className="agent-orb" aria-hidden="true">
                <Icon name="brain" size={24} />
              </span>
            </div>
            {bcError ? (
              <ErrorBox message={bcError} actionLabel={t("common.retry")} onAction={reloadBC} />
            ) : !bcStatus ? (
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
                      {bcModel?.available ? t("home.agentReady") : t("home.agentUnavailable")}
                    </strong>
                    <p className="muted small">
                      {bcModel?.available
                        ? t("home.agentSelected", {
                            config: selectedConfig
                              ? configSummary(selectedConfig, locale, t)
                              : configName,
                          })
                        : bcModel?.reason ?? t("home.agentNoCheckpoint")}
                    </p>
                  </div>
                </div>
                <dl className="agent-facts">
                  <div>
                    <dt>{t("home.agentParameters")}</dt>
                    <dd>
                      {bcModel?.parameters
                        ? metricInt(bcModel.parameters, locale)
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("home.agentCoverage")}</dt>
                    <dd>
                      {readyModels} / {totalModels}
                    </dd>
                  </div>
                </dl>
                <div className="agent-coverage">
                  <div className="agent-coverage-track">
                    <span
                      style={{
                        width: `${totalModels === 0 ? 0 : Math.round((readyModels / totalModels) * 100)}%`,
                      }}
                    />
                  </div>
                  <small className="muted">
                    {t("home.agentCoverageSummary", { ready: readyModels, total: totalModels })}
                  </small>
                </div>
                <button
                  type="button"
                  className="button button-secondary button-wide"
                  onClick={() => navigate("demo")}
                >
                  <Icon name="play" size={15} />
                  {t("demo.launch")}
                </button>
              </>
            )}
          </section>
        </aside>
      </div>

      <section className="feature-grid" aria-label={t("home.newGame")}>
        <article className="feature-card">
          <span className="feature-icon" aria-hidden="true">
            <Icon name="spark" size={19} />
          </span>
          <div>
            <h3>{t("home.features.ai")}</h3>
            <p>{t("home.features.aiBody")}</p>
          </div>
        </article>
        <article className="feature-card">
          <span className="feature-icon" aria-hidden="true">
            <Icon name="chart" size={19} />
          </span>
          <div>
            <h3>{t("home.features.stats")}</h3>
            <p>{t("home.features.statsBody")}</p>
          </div>
        </article>
        <article className="feature-card">
          <span className="feature-icon" aria-hidden="true">
            <Icon name="install" size={19} />
          </span>
          <div>
            <h3>{t("home.features.offline")}</h3>
            <p>{t("home.features.offlineBody")}</p>
          </div>
        </article>
      </section>
    </div>
  );
}

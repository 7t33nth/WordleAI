import { useEffect, useMemo, useState } from "react";
import { useApp } from "../context/AppContext";
import { api, findConfig } from "../lib/api";
import { configSummary, firstConfigName, languageName, modeLabel } from "../lib/format";
import { errorMessage } from "../lib/errors";
import { addDays, localDateKey, parseDateKey } from "../lib/localDate";
import { pluralKey } from "../lib/plural";
import { metricDecimal, metricInt, researchMetrics } from "../lib/researchMetrics";
import { formatDate } from "../lib/stats";
import { loadLastConfig, saveLastConfig } from "../lib/storage";
import type { Config, GameRecord } from "../types";
import { ConfigPicker } from "../components/ConfigPicker";
import { ErrorBox, Loading } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { Modal } from "../components/Modal";
import { RecordedBoard } from "../components/RecordedBoard";
import { homeRecordedGame } from "../lib/recordedGames";

function defaultConfigName(catalogNames: string[]): string {
  return catalogNames.includes("en_5_normal") ? "en_5_normal" : (catalogNames[0] ?? "");
}

function recordLabel(
  record: GameRecord,
  locale: "en" | "ru",
  t: ReturnType<typeof useApp>["t"],
): string {
  return `${languageName(record.language, locale)} · ${t(
    pluralKey(locale, record.length, {
      one: "common.lettersOne",
      few: "common.lettersFew",
      many: "common.lettersMany",
    }),
    { n: record.length },
  )} · ${modeLabel(record.mode, t)}`;
}

export function HomeScreen() {
  const {
    t,
    locale,
    catalog,
    catalogError,
    reloadCatalog,
    navigate,
    active = null,
    setActiveGame,
    bcStatus,
    bcError,
    reloadBC,
    games = [],
    activityDays = [],
    activityReady,
    streak,
  } = useApp();

  const [initialSavedConfig] = useState<string | null>(loadLastConfig);
  const [configName, setConfigName] = useState("");
  const [configOpen, setConfigOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasActiveGame = Boolean(active && !active.finished);
  const isReturning =
    hasActiveGame || Boolean(initialSavedConfig) || games.length > 0 || activityDays.length > 0;

  useEffect(() => {
    if (!catalog || configName) return;
    if (initialSavedConfig && findConfig(catalog, initialSavedConfig)) {
      setConfigName(initialSavedConfig);
      return;
    }
    const names: string[] = [];
    for (const language of catalog.languages) {
      for (const configs of Object.values(language.lengths)) {
        for (const config of configs) names.push(config.name);
      }
    }
    setConfigName(defaultConfigName(names) || firstConfigName(catalog));
  }, [catalog, configName, initialSavedConfig]);

  const handleConfigChange = (next: string) => {
    setConfigName(next);
    saveLastConfig(next);
  };

  const startInfinite = async () => {
    if (!configName) return;
    setStarting(true);
    setError(null);
    saveLastConfig(configName);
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
  const activeConfig: Config | null =
    catalog && active ? findConfig(catalog, active.config) : null;
  const bcModel = bcStatus?.models.find((model) => model.config === configName) ?? null;

  const retryAll = () => {
    reloadCatalog();
    reloadBC();
  };

  const todayKey = localDateKey();
  const activity = useMemo(() => new Set(activityDays), [activityDays]);
  const recentGames = useMemo(
    () => [...games].sort((a, b) => b.finishedAt.localeCompare(a.finishedAt)).slice(0, 5),
    [games],
  );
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

  const englishMetrics = researchMetrics.englishNormal;
  const trainingMetrics = researchMetrics.training;

  const agentStatusLine = bcError ? (
    <div className="home-agent-status">
      <ErrorBox message={bcError} actionLabel={t("common.retry")} onAction={retryAll} />
    </div>
  ) : !bcStatus ? (
    <p className="home-agent-status muted small">{t("home.agentChecking")}</p>
  ) : (
    <p className="home-agent-status small">
      <span
        className={`agent-dot ${bcModel?.available ? "online" : "offline"}`}
        aria-hidden="true"
      />
      <span>{bcModel?.available ? t("home.agentReady") : t("home.agentUnavailable")}</span>
    </p>
  );

  const configDialog = configOpen ? (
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
      <div id="home-config-panel">
        {catalog ? (
          <ConfigPicker
            catalog={catalog}
            value={configName}
            onChange={handleConfigChange}
            idPrefix="home"
          />
        ) : catalogError ? (
          <ErrorBox message={catalogError} actionLabel={t("common.retry")} onAction={retryAll} />
        ) : (
          <Loading label={t("common.loading")} />
        )}
      </div>
    </Modal>
  ) : null;

  if (isReturning) {
    return (
      <div className="screen home-screen home-returning">
        <div className="home-layout">
          <section className="card setup-card" id="new-game" aria-labelledby="returning-game-title">
            <div className="section-heading setup-heading">
              <div>
                <p className="eyebrow">{hasActiveGame ? t("home.continueTitle") : t("home.newGame")}</p>
                <h1 className="returning-title" id="returning-game-title">
                  {hasActiveGame
                    ? activeConfig
                      ? configSummary(activeConfig, locale, t)
                      : t("home.continueTitle")
                    : selectedConfig
                      ? configSummary(selectedConfig, locale, t)
                      : t("home.returningTitle")}
                </h1>
              </div>
            </div>

            <div className="returning-actions">
              {hasActiveGame ? (
                <>
                  <button
                    type="button"
                    className="button button-primary button-hero"
                    onClick={() => navigate("game")}
                  >
                    {t("home.continueGame")}
                    <Icon name="arrow-right" size={17} />
                  </button>
                  <button
                    type="button"
                    className="button button-secondary button-hero"
                    onClick={() => void startInfinite()}
                    disabled={starting || !selectedConfig}
                  >
                    {starting ? t("common.loading") : t("home.newGame")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="button button-primary button-hero"
                  onClick={() => void startInfinite()}
                  disabled={starting || !selectedConfig}
                >
                  {starting ? t("common.loading") : t("home.newGame")}
                  {!starting ? <Icon name="arrow-right" size={17} /> : null}
                </button>
              )}

              <button
                type="button"
                className="button button-secondary"
                aria-expanded={configOpen}
                aria-haspopup="dialog"
                aria-controls="home-config-panel"
                onClick={() => setConfigOpen(true)}
              >
                <Icon name="sliders" size={15} />
                {t("home.configure")}
              </button>

              <button
                type="button"
                className="button button-ghost"
                onClick={() => navigate("demo")}
              >
                <Icon name="play" size={15} />
                {t("home.howAiPlays")}
              </button>
            </div>

            {catalogError && !configOpen ? (
              <ErrorBox message={catalogError} actionLabel={t("common.retry")} onAction={retryAll} />
            ) : null}
            {error ? <ErrorBox message={error} /> : null}

            {configDialog}

            <div className="home-start-meta">
              {agentStatusLine}
              <p className="muted small">{t("home.assistedNote")}</p>
            </div>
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

            <section className="card home-recent" aria-labelledby="home-recent-title">
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">{t("home.recentEyebrow")}</p>
                    <h2 id="home-recent-title">{t("home.recentTitle")}</h2>
                  </div>
                  <button type="button" className="settings-link" onClick={() => navigate("stats")}>
                    {t("home.recentAll")}
                    <Icon name="arrow-right" size={14} />
                  </button>
                </div>
                <ul className="home-recent-list">
                  {recentGames.map((record) => (
                    <li key={record.id} className="home-recent-item">
                      <span className="history-date">{formatDate(record.finishedAt, locale)}</span>
                      <span className="history-config">{recordLabel(record, locale, t)}</span>
                      <span className="history-badges">
                        <span className={`badge ${record.won ? "badge-success" : "badge-danger"}`}>
                          {record.won
                            ? t(
                                pluralKey(locale, record.attempts, {
                                  one: "common.tryOne",
                                  few: "common.tryFew",
                                  many: "common.tryMany",
                                }),
                                { n: record.attempts },
                              )
                            : t("common.lost")}
                        </span>
                        {record.assisted ? (
                          <span className="badge badge-assisted">{t("common.assisted")}</span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
                {recentGames.length === 0 ? <p className="muted small">{t("stats.noGames")}</p> : null}
              </section>

            <section className="card home-recorded" aria-labelledby="home-recorded-title">
              <div className="section-heading">
                <div>
                  <h2 id="home-recorded-title">{t("home.recordedTitle")}</h2>
                </div>
                <button type="button" className="settings-link" onClick={() => navigate("demo")}>
                  {t("home.recordedAction")}
                  <Icon name="play" size={14} />
                </button>
              </div>
              <RecordedBoard game={homeRecordedGame} label={t("home.recordedLabel")} hideLabel />
            </section>
          </aside>
        </div>
      </div>
    );
  }

  return (
    <div className="screen home-screen">
      <section className="hero">
        <div className="hero-copy">
          <h1>{t("home.heroTitle")}</h1>
          <p className="hero-body">{t("home.heroBody")}</p>
          <div className="hero-actions">
            <button
              type="button"
              className="button button-primary button-hero"
              onClick={() => void startInfinite()}
              disabled={starting || !selectedConfig}
            >
              {starting ? t("common.loading") : t("home.play")}
              {!starting ? <Icon name="arrow-right" size={17} /> : null}
            </button>
            <button
              type="button"
              className="button button-secondary button-hero"
              onClick={() => navigate("demo")}
            >
              <Icon name="play" size={17} />
              {t("home.howAiPlays")}
            </button>
            <button
              type="button"
              className="button button-ghost"
              aria-expanded={configOpen}
              aria-haspopup="dialog"
              aria-controls="home-config-panel"
              onClick={() => setConfigOpen(true)}
            >
              <Icon name="sliders" size={15} />
              {t("home.configure")}
            </button>
          </div>

          <div className="home-start-meta">
            {agentStatusLine}
            <p className="muted small">{t("home.assistedNote")}</p>
          </div>

          {catalogError && !configOpen ? (
            <ErrorBox message={catalogError} actionLabel={t("common.retry")} onAction={retryAll} />
          ) : null}
          {error ? <ErrorBox message={error} /> : null}

          {configDialog}

          <div className="hero-proof">
            <div className="hero-proof-item">
              <strong>
                {t("home.factTeacherValue", {
                  episodes: metricInt(trainingMetrics.episodes, locale),
                })}
              </strong>
              <span>{t("home.factTeacherLabel")}</span>
            </div>
            <div className="hero-proof-item">
              <strong>
                {t("home.factLatencyValue", {
                  ratio: metricDecimal(englishMetrics.latencyRatio, locale, 1),
                })}
              </strong>
              <span>{t("home.factLatencyLabel")}</span>
            </div>
            <div className="hero-proof-item">
              <strong>
                {t("home.factTestValue", {
                  mean: metricDecimal(englishMetrics.bc.meanAttemptsPenalty, locale, 2),
                  wins: metricInt(englishMetrics.bc.wins, locale),
                  total: metricInt(englishMetrics.bc.n, locale),
                })}
              </strong>
              <span>{t("home.factTestLabel")}</span>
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
    </div>
  );
}

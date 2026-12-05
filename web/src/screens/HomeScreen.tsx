import { useEffect, useState } from "react";
import { useApp } from "../context/AppContext";
import { api, findConfig } from "../lib/api";
import { configSummary, firstConfigName } from "../lib/format";
import { errorMessage } from "../lib/errors";
import type { Config } from "../types";
import { ConfigPicker } from "../components/ConfigPicker";
import { ErrorBox, Loading } from "../components/Feedback";

function defaultConfigName(catalogNames: string[]): string {
  return catalogNames.includes("en_5_normal") ? "en_5_normal" : (catalogNames[0] ?? "");
}

function formatParameters(value: number | null): string {
  if (!value) return "—";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(0)}k`;
  return String(value);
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
  } = useApp();
  const [configName, setConfigName] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <div className="screen home-screen">
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">WordleAI · BC agent</p>
          <h1>{t("home.heroTitle")}</h1>
          <p>{t("home.heroBody")}</p>
          <div className="hero-actions">
            <button type="button" className="button button-primary" onClick={() => navigate("demo")}>
              {t("demo.launch")}
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => navigate("lab")}
            >
              {t("nav.lab")}
            </button>
          </div>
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

      <div className="home-grid home-grid-wide">
        <section className="card new-game-card">
          <div className="section-heading">
            <div>
              <p className="eyebrow">{t("home.newGame")}</p>
              <h2>{t("home.infiniteBody")}</h2>
            </div>
            <span className="badge badge-neutral">{t("home.wheelHint")}</span>
          </div>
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
                className="button button-primary button-wide button-hero"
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

        <section className="card agent-card">
          <p className="eyebrow">{t("home.agentTitle")}</p>
          <h2>{t("home.agentBody")}</h2>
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
                  <dd>{formatParameters(bcModel?.parameters ?? null)}</dd>
                </div>
                <div>
                  <dt>{t("home.agentModel")}</dt>
                  <dd>{bcModel?.checkpoint?.split("/").slice(-2).join("/") ?? "—"}</dd>
                </div>
                <div>
                  <dt>{t("home.agentCoverage")}</dt>
                  <dd>
                    {bcStatus.models.filter((model) => model.available).length} /{" "}
                    {bcStatus.models.length}
                  </dd>
                </div>
              </dl>
              <button
                type="button"
                className="button button-secondary button-wide"
                onClick={() => navigate("demo")}
              >
                {t("demo.launch")}
              </button>
            </>
          )}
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

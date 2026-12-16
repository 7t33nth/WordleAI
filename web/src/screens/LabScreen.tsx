import { useApp } from "../context/AppContext";
import { RESEARCH_SITE_URL, SOURCE_REPO_URL } from "../lib/links";
import { ErrorBox, Loading } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { RecordedBoard } from "../components/RecordedBoard";
import { labRecordedGame } from "../lib/recordedGames";
import {
  metricDecimal,
  metricInt,
  metricPercent,
  researchMetrics,
} from "../lib/researchMetrics";

function ExternalHint() {
  const { t } = useApp();
  return <span className="sr-only"> ({t("common.opensInNewTab")})</span>;
}

export function LabScreen() {
  const {
    t,
    locale,
    catalog,
    catalogError,
    reloadCatalog,
    bcStatus,
    bcError,
    reloadBC,
    navigate,
  } = useApp();
  const msUnit = t("common.ms");
  const english = researchMetrics.englishNormal;
  const hard = researchMetrics.hardMode;
  const russian = researchMetrics.russian;
  const transfer = researchMetrics.transfer;
  const training = researchMetrics.training;
  const paired = english.pairedBcMinusB4;
  const sourceLengths = transfer.sourceTrainingLengths.join(locale === "ru" ? " и " : " and ");
  const signed = (value: number, digits = 4) =>
    `${value > 0 ? "+" : ""}${metricDecimal(value, locale, digits, digits)}`;
  const heroBody = t("lab.heroBody", {
    parameters: metricInt(training.parameters, locale),
  });
  const heroStatWinValue = `${metricInt(english.bc.wins, locale)} / ${metricInt(english.bc.n, locale)}`;
  const heroStatLatencyValue = `${metricDecimal(english.bc.p95Ms, locale, 1)} / ${metricDecimal(
    english.b4.p95Ms,
    locale,
    1,
  )} ${msUnit}`;
  const latencyRatioValue = `${metricDecimal(english.latencyRatio, locale, 1)}×`;
  const bcDecisionMs = `${metricDecimal(english.bc.p95Ms, locale, 1)} ${msUnit}`;
  const b4DecisionMs = `${metricDecimal(english.b4.p95Ms, locale, 1)} ${msUnit}`;

  if (!catalog) {
    return (
      <div className="screen lab-screen">
        <section className="lab-hero">
          <div className="lab-hero-copy">
            <h1>{t("lab.heroTitle")}</h1>
            <p className="lab-hero-body">{heroBody}</p>
          </div>
          <div className="lab-hero-visual">
            <RecordedBoard
              game={labRecordedGame}
              label={t("lab.recordedLabel")}
              className="lab-recorded-board"
            />
          </div>
        </section>
        {catalogError ? (
          <ErrorBox message={catalogError} actionLabel={t("common.retry")} onAction={reloadCatalog} />
        ) : (
          <Loading label={t("common.loading")} />
        )}
      </div>
    );
  }

  const readyModels = bcStatus?.models.filter((model) => model.available).length ?? 0;
  const totalModels = bcStatus?.models.length ?? 0;
  const agentOnline = readyModels > 0;

  const steps = [
    { title: t("lab.meetStep1Title"), body: t("lab.meetStep1Body") },
    {
      title: t("lab.meetStep2Title"),
      body: t("lab.meetStep2Body", {
        observationDim: metricInt(training.observationDim, locale),
        relationDim: metricInt(training.relationDim, locale),
      }),
    },
    {
      title: t("lab.meetStep3Title"),
      body: t("lab.meetStep3Body", {
        parameters: metricInt(training.parameters, locale),
      }),
    },
    { title: t("lab.meetStep4Title"), body: t("lab.meetStep4Body") },
  ];

  const highlights = [
    {
      metric: `${metricInt(english.bc.wins, locale)} / ${metricInt(english.bc.n, locale)}`,
      title: t("lab.highlight1Title"),
      body: t("lab.highlight1Body", {
        n: metricInt(english.n, locale),
        bcMean: metricDecimal(english.bc.meanAttemptsPenalty, locale, 3),
        b4Mean: metricDecimal(english.b4.meanAttemptsPenalty, locale, 3),
        pairedDiff: signed(paired.mean),
        ciLow: signed(paired.ci95[0]),
        ciHigh: signed(paired.ci95[1]),
        sameShare: metricPercent(english.sameFullTrajectoryShare, locale, 1),
      }),
      context: t("lab.highlight1Context", {
        config: english.config,
        mode: t("mode.normal"),
        split: english.split,
        n: metricInt(english.n, locale),
      }),
      source: researchMetrics.sources.stage4.path,
    },
    {
      metric: latencyRatioValue,
      title: t("lab.highlight2Title"),
      body: t("lab.highlight2Body", {
        bcP95: bcDecisionMs,
        b4P95: b4DecisionMs,
        ratio: latencyRatioValue,
      }),
      context: t("lab.highlight2Context", {
        config: english.config,
        split: english.split,
        bcDecisions: metricInt(english.bc.nDecisions, locale),
        b4Decisions: metricInt(english.b4.nDecisions, locale),
      }),
      source: researchMetrics.sources.stage4.path,
    },
    {
      metric: `${metricInt(transfer.zeroShot.wins, locale)} / ${metricInt(transfer.zeroShot.n, locale)}`,
      title: t("lab.highlight3Title"),
      body: t("lab.highlight3Body", {
        sourceLengths,
        n: metricInt(transfer.zeroShot.n, locale),
        config: transfer.config,
        zeroMean: metricDecimal(transfer.zeroShot.meanAttemptsPenalty, locale, 3),
        length: metricInt(transfer.length, locale),
        fewMean: metricDecimal(transfer.fewShot5.meanAttemptsPenalty, locale, 3),
        directEpisodes: metricInt(transfer.direct50.trainingEpisodes, locale),
        directWinRate: metricPercent(transfer.direct50.winRate, locale, 1),
      }),
      context: t("lab.highlight3Context", {
        config: transfer.config,
        mode: t("mode.normal"),
        split: transfer.split,
        n: metricInt(transfer.n, locale),
        b4Mean: metricDecimal(transfer.b4.meanAttemptsPenalty, locale, 3),
      }),
      source: researchMetrics.sources.transfer.path,
    },
    {
      metric: metricPercent(hard.bc.winRate, locale, 1),
      title: t("lab.highlight4Title"),
      body: t("lab.highlight4Body", {
        hardRate: metricPercent(hard.bc.winRate, locale, 1),
        hardWins: metricInt(hard.bc.wins, locale),
        hardN: metricInt(hard.bc.n, locale),
        hardB4Rate: metricPercent(hard.b4.winRate, locale, 1),
        ruRate: metricPercent(russian.bc.winRate, locale, 1),
        ruWins: metricInt(russian.bc.wins, locale),
        ruN: metricInt(russian.bc.n, locale),
        ruB4Rate: metricPercent(russian.b4.winRate, locale, 1),
        ppoWins: metricInt(english.ppo.wins, locale),
        ppoN: metricInt(english.ppo.n, locale),
      }),
      context: t("lab.highlight4Context", {
        hardConfig: hard.config,
        hardN: metricInt(hard.bc.n, locale),
        ruConfig: russian.config,
        ruN: metricInt(russian.bc.n, locale),
        enConfig: english.config,
        ppoN: metricInt(english.ppo.n, locale),
      }),
      source: `${researchMetrics.sources.hardMode.path} + ${researchMetrics.sources.russian.path}`,
    },
  ];

  return (
    <div className="screen lab-screen">
      <section className="lab-hero">
        <div className="lab-hero-copy">
          <h1>{t("lab.heroTitle")}</h1>
          <p className="lab-hero-body">{heroBody}</p>
          <div className="lab-hero-actions">
            <button
              type="button"
              className="button button-primary button-hero"
              onClick={() => navigate("demo")}
            >
              <Icon name="play" size={17} />
              {t("lab.heroPrimary")}
            </button>
            <a
              className="button button-secondary button-hero"
              href={RESEARCH_SITE_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("lab.heroSecondary")}
              <Icon name="arrow-up-right" size={16} />
              <ExternalHint />
            </a>
          </div>
          <p className="lab-hero-note">
            <span className={`agent-dot ${agentOnline ? "online" : "offline"}`} aria-hidden="true" />
            {t("lab.heroNote")}
          </p>
        </div>

        <div className="lab-hero-visual">
          <RecordedBoard
            game={labRecordedGame}
            label={t("lab.recordedLabel")}
            className="lab-recorded-board"
          />
        </div>
      </section>

      <section className="lab-stat-strip" aria-label={t("lab.heroEyebrow")}>
        <div className="lab-stat">
          <span className="lab-stat-icon" aria-hidden="true">
            <Icon name="layers" size={17} />
          </span>
          <span className="lab-stat-value">
            {metricInt(training.parameters, locale)}
          </span>
          <span className="lab-stat-label">{t("lab.heroStatParams")}</span>
        </div>
        <div className="lab-stat">
          <span className="lab-stat-icon" aria-hidden="true">
            <Icon name="trophy" size={17} />
          </span>
          <span className="lab-stat-value">{heroStatWinValue}</span>
          <span className="lab-stat-label">{t("lab.heroStatWin")}</span>
        </div>
        <div className="lab-stat">
          <span className="lab-stat-icon" aria-hidden="true">
            <Icon name="clock" size={17} />
          </span>
          <span className="lab-stat-value">{heroStatLatencyValue}</span>
          <span className="lab-stat-label">{t("lab.heroStatLatency")}</span>
        </div>
        {totalModels > 0 ? (
          <div className="lab-stat">
            <span className="lab-stat-icon" aria-hidden="true">
              <Icon name="check" size={17} />
            </span>
            <span className="lab-stat-value">
              {t("lab.heroCoverage", { ready: readyModels, total: totalModels })}
            </span>
            <span className="lab-stat-label">{t("lab.heroStatCoverage")}</span>
          </div>
        ) : null}
      </section>

      {bcError ? (
        <ErrorBox message={bcError} actionLabel={t("common.retry")} onAction={reloadBC} />
      ) : null}

      <div className="lab-story-grid">
        <section className="card lab-section" id="meet-the-agent">
          <div className="section-heading">
            <div>
              <h2>{t("lab.meetTitle")}</h2>
            </div>
            <span className="badge badge-primary">
              <Icon name="spark" size={13} />
              {t("lab.primaryTitle")}
            </span>
          </div>
          <p className="lab-prose">
            {t("lab.meetBody", {
              decisions: metricInt(training.decisions, locale),
              episodes: metricInt(training.episodes, locale),
            })}
          </p>

          <ol className="lab-flow">
            {steps.map((step, index) => (
              <li className="lab-flow-step" key={step.title}>
                <span className="lab-flow-index">{index + 1}</span>
                <strong>{step.title}</strong>
                <p>{step.body}</p>
              </li>
            ))}
          </ol>

          <div className="lab-facts">
            <div>
              <span className="lab-fact-value">{metricInt(training.decisions, locale)}</span>
              <span className="lab-fact-label">{t("lab.meetFactDataset")}</span>
            </div>
            <div>
              <span className="lab-fact-value">
                {metricPercent(training.validationTop1, locale, 1)}
              </span>
              <span className="lab-fact-label">{t("lab.meetFactValidation")}</span>
            </div>
            <div>
              <span className="lab-fact-value">
                {metricInt(training.bestEpoch, locale)} / {metricInt(training.epochs, locale)}
              </span>
              <span className="lab-fact-label">{t("lab.meetFactEpoch")}</span>
            </div>
            <div>
              <span className="lab-fact-value">
                {metricDecimal(english.bc.p95Ms, locale, 1)} {msUnit}
              </span>
              <span className="lab-fact-label">{t("lab.meetFactLatency")}</span>
            </div>
          </div>
        </section>

        <aside className="card lab-agent-aside">
          <div className="agent-card-head">
            <div>
              <h2>{t("home.heroAgent")}</h2>
            </div>
            <span className="agent-orb" aria-hidden="true">
              <Icon name="brain" size={24} />
            </span>
          </div>
          <div className="agent-status">
            <span className={`agent-dot ${agentOnline ? "online" : "offline"}`} aria-hidden="true" />
            <div>
              <strong>{agentOnline ? t("demo.agentLive") : t("demo.agentOffline")}</strong>
              <p className="muted small">{t("lab.primaryBody")}</p>
            </div>
          </div>
          <div className="lab-coverage">
            <div className="lab-coverage-head">
              <span>{t("lab.primaryCoverage", { ready: readyModels, total: totalModels })}</span>
              <strong>{totalModels === 0 ? 0 : Math.round((readyModels / totalModels) * 100)}%</strong>
            </div>
            <div className="agent-coverage-track">
              <span
                style={{
                  width: `${totalModels === 0 ? 0 : Math.round((readyModels / totalModels) * 100)}%`,
                }}
              />
            </div>
          </div>
          <div className="lab-aside-actions">
            <button type="button" className="button button-primary" onClick={() => navigate("demo")}>
              <Icon name="play" size={15} />
              {t("demo.launch")}
            </button>
            <a
              className="button button-secondary"
              href={RESEARCH_SITE_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("lab.asideResearch")}
              <Icon name="arrow-up-right" size={15} />
              <ExternalHint />
            </a>
          </div>
          <p className="lab-aside-note">{t("lab.heroNote")}</p>
        </aside>
      </div>

      <section className="lab-section lab-highlights-section" aria-labelledby="research-highlights">
        <div className="section-heading">
          <div>
            <h2 id="research-highlights">{t("lab.highlightsTitle")}</h2>
          </div>
          <p className="muted small lab-highlights-body">{t("lab.highlightsBody")}</p>
        </div>

        <div className="lab-highlights">
          {highlights.map((highlight, index) => (
            <article
              className={`card lab-highlight-card ${index === 0 ? "lab-highlight-featured" : ""}`}
              key={highlight.title}
            >
              <div className="lab-highlight-top">
                <span className="lab-highlight-metric">{highlight.metric}</span>
              </div>
              <h3>{highlight.title}</h3>
              <p className="lab-prose">{highlight.body}</p>
              <p className="lab-context">{highlight.context}</p>
              <p className="lab-source">
                <span aria-hidden="true">↳</span> <code>{highlight.source}</code>
              </p>
            </article>
          ))}
        </div>
      </section>

      <section className="lab-research-cta">
        <div>
          <h2>{t("lab.researchCtaTitle")}</h2>
          <p className="lab-prose">{t("lab.researchCtaBody")}</p>
        </div>
        <div className="lab-research-actions">
          <a
            className="button button-primary button-hero"
            href={RESEARCH_SITE_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("lab.researchCtaAction")}
            <Icon name="arrow-up-right" size={16} />
            <ExternalHint />
          </a>
          <a
            className="button button-secondary"
            href={SOURCE_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("lab.researchCtaSecondary")}
            <Icon name="arrow-up-right" size={15} />
            <ExternalHint />
          </a>
          <p className="muted small">{t("lab.researchCtaNote")}</p>
        </div>
      </section>


    </div>
  );
}

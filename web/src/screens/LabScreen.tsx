import { useApp } from "../context/AppContext";
import { RESEARCH_SITE_URL, SOURCE_REPO_URL } from "../lib/links";
import { ErrorBox, Loading } from "../components/Feedback";
import { Icon } from "../components/Icon";
import { RecordedBoard } from "../components/RecordedBoard";
import { ResearchCharts } from "../components/ResearchCharts";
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
  const ppo = researchMetrics.ppo;
  const paired = english.pairedBcMinusB4;
  const sourceLengths = transfer.sourceTrainingLengths.join(
    locale === "ru" ? " и " : " and ",
  );
  const signed = (value: number, digits = 4) =>
    `${value > 0 ? "+" : ""}${metricDecimal(value, locale, digits, digits)}`;

  const heroBody = t("lab.heroBody", {
    parameters: metricInt(training.parameters, locale),
  });
  const winsOf = (wins: number, n: number) =>
    `${metricInt(wins, locale)} / ${metricInt(n, locale)}`;
  const heroStatWinValue = winsOf(english.bc.wins, english.bc.n);
  const heroStatLatencyValue = `${metricDecimal(english.bc.p95Ms, locale, 1)} / ${metricDecimal(
    english.b4.p95Ms,
    locale,
    1,
  )} ${msUnit}`;
  const latencyRatioValue = `${metricDecimal(english.latencyRatio, locale, 1)}×`;
  const bcDecisionMs = `${metricDecimal(english.bc.p95Ms, locale, 1)} ${msUnit}`;
  const b4DecisionMs = `${metricDecimal(english.b4.p95Ms, locale, 1)} ${msUnit}`;

  const hero = (
    <section
      className="lab-hero"
      id="research-question"
      aria-labelledby="lab-question-heading"
    >
      <div className="lab-hero-copy">
        <span className="eyebrow">{t("lab.heroEyebrow")}</span>
        <h1 id="lab-question-heading">{t("lab.heroTitle")}</h1>
        <p className="lab-hero-body">{heroBody}</p>
        <p className="lab-hero-note">{t("lab.heroReplayNote")}</p>
      </div>

      <div className="lab-hero-visual">
        <RecordedBoard
          game={labRecordedGame}
          label={t("lab.recordedLabel")}
          className="lab-recorded-board"
        />
      </div>
    </section>
  );

  if (!catalog) {
    return (
      <div className="screen lab-screen">
        {hero}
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

  const readyModels =
    bcStatus?.models.filter((model) => model.available).length ?? 0;
  const totalModels = bcStatus?.models.length ?? 0;
  const agentOnline = readyModels > 0;

  const steps = [
    {
      title: t("lab.meetStep1Title"),
      body: t("lab.meetStep1Body", {
        episodes: metricInt(training.episodes, locale),
        config: training.config,
        seed: metricInt(english.splitSeed, locale),
      }),
    },
    {
      title: t("lab.meetStep2Title"),
      body: t("lab.meetStep2Body", {
        decisions: metricInt(training.decisions, locale),
      }),
    },
    {
      title: t("lab.meetStep3Title"),
      body: t("lab.meetStep3Body", {
        observationDim: metricInt(training.observationDim, locale),
        relationDim: metricInt(training.relationDim, locale),
        parameters: metricInt(training.parameters, locale),
        bestEpoch: metricInt(training.bestEpoch, locale),
        epochs: metricInt(training.epochs, locale),
        valTop1: metricPercent(training.validationTop1, locale, 1),
      }),
    },
    {
      title: t("lab.meetStep4Title"),
      body: t("lab.meetStep4Body", {
        testN: metricInt(english.n, locale),
      }),
    },
    {
      title: t("lab.meetStep5Title"),
      body: t("lab.meetStep5Body", {
        testN: metricInt(english.n, locale),
      }),
    },
  ];

  const verifiedFindings = [
    {
      metric: winsOf(english.bc.wins, english.bc.n),
      title: t("lab.highlight1Title"),
      body: t("lab.highlight1Body", {
        n: metricInt(english.n, locale),
        bcWins: metricInt(english.bc.wins, locale),
        b4Wins: metricInt(english.b4.wins, locale),
        bcMean: metricDecimal(english.bc.meanAttemptsPenalty, locale, 3),
        b4Mean: metricDecimal(english.b4.meanAttemptsPenalty, locale, 3),
        pairedDiff: signed(paired.mean),
        ciLow: signed(paired.ci95[0]),
        ciHigh: signed(paired.ci95[1]),
        sameCount: metricInt(english.sameFullTrajectoryCount, locale),
        sameShare: metricPercent(english.sameFullTrajectoryShare, locale, 1),
      }),
      context: t("lab.highlight1Context", {
        config: english.config,
        mode: t("mode.normal"),
        split: english.split,
        seed: metricInt(english.splitSeed, locale),
        n: metricInt(english.n, locale),
      }),
      source: researchMetrics.sources.stage4.path,
    },
    {
      metric: latencyRatioValue,
      title: t("lab.highlight2Title"),
      body: t("lab.highlight2Body", {
        config: english.config,
        bcP95: bcDecisionMs,
        b4P95: b4DecisionMs,
        bcDecisions: metricInt(english.bc.nDecisions, locale),
        b4Decisions: metricInt(english.b4.nDecisions, locale),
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
      metric: winsOf(transfer.zeroShot.wins, transfer.zeroShot.n),
      title: t("lab.highlight3Title"),
      body: t("lab.highlight3Body", {
        sourceLengths,
        n: metricInt(transfer.zeroShot.n, locale),
        zeroWins: metricInt(transfer.zeroShot.wins, locale),
        config: transfer.config,
        zeroMean: metricDecimal(
          transfer.zeroShot.meanAttemptsPenalty,
          locale,
          3,
        ),
        b4Mean: metricDecimal(transfer.b4.meanAttemptsPenalty, locale, 3),
        length: metricInt(transfer.length, locale),
        fewMean: metricDecimal(
          transfer.fewShot5.meanAttemptsPenalty,
          locale,
          3,
        ),
        directEpisodes: metricInt(transfer.direct50.trainingEpisodes, locale),
        directWins: metricInt(transfer.direct50.wins, locale),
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
  ];

  const limitations = [
    {
      key: "hard-mode",
      title: t("lab.limitHardTitle", { config: hard.config }),
      metric: t("lab.limitHardMetric", {
        bcWins: metricInt(hard.bc.wins, locale),
        n: metricInt(hard.bc.n, locale),
        bcRate: metricPercent(hard.bc.winRate, locale, 1),
        b4Wins: metricInt(hard.b4.wins, locale),
        b4Rate: metricPercent(hard.b4.winRate, locale, 1),
      }),
      body: t("lab.limitHardBody", {
        bcWins: metricInt(hard.bc.wins, locale),
        n: metricInt(hard.bc.n, locale),
        bcRate: metricPercent(hard.bc.winRate, locale, 1),
        bcMean: metricDecimal(hard.bc.meanAttemptsPenalty, locale, 3),
        bcP95: `${metricDecimal(hard.bc.p95Ms, locale, 1)} ${msUnit}`,
        b4Wins: metricInt(hard.b4.wins, locale),
        b4Rate: metricPercent(hard.b4.winRate, locale, 1),
        b4Mean: metricDecimal(hard.b4.meanAttemptsPenalty, locale, 3),
        b4P95: `${metricDecimal(hard.b4.p95Ms, locale, 1)} ${msUnit}`,
      }),
      note: null as string | null,
      source: researchMetrics.sources.hardMode.path,
    },
    {
      key: "russian",
      title: t("lab.limitRussianTitle", { config: russian.config }),
      metric: t("lab.limitRussianMetric", {
        bcWins: metricInt(russian.bc.wins, locale),
        n: metricInt(russian.bc.n, locale),
        bcRate: metricPercent(russian.bc.winRate, locale, 1),
        b4Wins: metricInt(russian.b4.wins, locale),
        b4Rate: metricPercent(russian.b4.winRate, locale, 1),
      }),
      body: t("lab.limitRussianBody", {
        dataset: russian.dataset,
        n: metricInt(russian.bc.n, locale),
        seed: metricInt(russian.splitSeed, locale),
        bcWins: metricInt(russian.bc.wins, locale),
        bcRate: metricPercent(russian.bc.winRate, locale, 1),
        bcMean: metricDecimal(russian.bc.meanAttemptsPenalty, locale, 3),
        bcP95: `${metricDecimal(russian.bc.p95Ms, locale, 1)} ${msUnit}`,
        b4Wins: metricInt(russian.b4.wins, locale),
        b4Rate: metricPercent(russian.b4.winRate, locale, 1),
        b4Mean: metricDecimal(russian.b4.meanAttemptsPenalty, locale, 3),
        b4P95: `${metricDecimal(russian.b4.p95Ms, locale, 1)} ${msUnit}`,
      }),
      note: null as string | null,
      source: researchMetrics.sources.russian.path,
    },
    {
      key: "ppo",
      title: t("lab.limitPpoTitle", { config: ppo.config }),
      metric: t("lab.limitPpoMetric", {
        wins: metricInt(ppo.wins, locale),
        n: metricInt(ppo.n, locale),
        winRate: metricPercent(ppo.winRate, locale, 1),
      }),
      body: t("lab.limitPpoBody", {
        wins: metricInt(ppo.wins, locale),
        n: metricInt(ppo.n, locale),
        winRate: metricPercent(ppo.winRate, locale, 1),
        meanPenalty: metricDecimal(ppo.meanAttemptsPenalty, locale, 3),
        steps: metricInt(ppo.observedSteps, locale),
        oneCandLosses: metricInt(ppo.lossesWithOneFinalCandidate, locale),
        losses: metricInt(ppo.losses, locale),
      }),
      note: t("lab.limitPpoHypotheses"),
      source: `${researchMetrics.sources.stage4.path} + configs/experiments/ppo_en5.yaml`,
    },
  ];

  return (
    <div className="screen lab-screen">
      {/* 1. Research question & context + Saved replay */}
      {hero}

      {/* 2. Verified results */}
      <section
        className="lab-section lab-highlights-section"
        id="verified-results"
        aria-labelledby="verified-results-heading"
      >
        <div className="section-heading">
          <div>
            <span className="eyebrow">{t("lab.highlightsEyebrow")}</span>
            <h2 id="verified-results-heading">{t("lab.resultsTitle")}</h2>
          </div>
          <p className="muted small lab-highlights-body">
            {t("lab.resultsBody")}
          </p>
        </div>

        <div className="lab-stat-strip" aria-label={t("lab.resultsTitle")}>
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
            <span className="lab-stat-label">
              {t("lab.heroStatWin", { n: metricInt(english.n, locale) })}
            </span>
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
                {t("lab.heroCoverage", {
                  ready: readyModels,
                  total: totalModels,
                })}
              </span>
              <span className="lab-stat-label">
                {t("lab.heroStatCoverage")}
              </span>
            </div>
          ) : null}
        </div>

        <div className="lab-highlights">
          {verifiedFindings.map((finding) => (
            <article className="card lab-highlight-card" key={finding.title}>
              <div className="lab-highlight-top">
                <span className="lab-highlight-metric">{finding.metric}</span>
              </div>
              <h3>{finding.title}</h3>
              <p className="lab-prose">{finding.body}</p>
              <p className="lab-context">{finding.context}</p>
              <p className="lab-source">
                <span aria-hidden="true">↳</span> <code>{finding.source}</code>
              </p>
            </article>
          ))}
        </div>
      </section>

      {/* 3. Method: Behavioral Cloning (5 stages) */}
      <section
        className="card lab-section"
        id="method"
        aria-labelledby="method-heading"
      >
        <div className="lab-method-left">
          <div className="lab-method-intro">
            <div className="section-heading">
              <div>
                <span className="eyebrow">{t("lab.meetEyebrow")}</span>
                <h2 id="method-heading">{t("lab.meetTitle")}</h2>
              </div>
            </div>
            <p className="lab-prose">
              {t("lab.meetBody", {
                decisions: metricInt(training.decisions, locale),
                episodes: metricInt(training.episodes, locale),
              })}
            </p>
          </div>
          <div className="lab-facts">
            <div>
              <span className="lab-fact-value">
                {metricInt(training.decisions, locale)}
              </span>
              <span className="lab-fact-label">{t("lab.meetFactDataset")}</span>
            </div>
            <div>
              <span className="lab-fact-value">
                {metricPercent(training.validationTop1, locale, 1)}
              </span>
              <span className="lab-fact-label">
                {t("lab.meetFactValidation")}
              </span>
            </div>
            <div>
              <span className="lab-fact-value">
                {metricInt(training.bestEpoch, locale)} /{" "}
                {metricInt(training.epochs, locale)}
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
        </div>

        <ol className="lab-flow">
          {steps.map((step, index) => (
            <li className="lab-flow-step" key={step.title}>
              <span className="lab-flow-index">{index + 1}</span>
              <strong>{step.title}</strong>
              <p>{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* 4. Separate Live Demo section */}
      <section
        className="card lab-demo-cta"
        id="live-demo"
        aria-labelledby="live-demo-heading"
      >
        <div className="lab-demo-cta-copy">
          <span className="eyebrow">{t("lab.demoSectionEyebrow")}</span>
          <h2 id="live-demo-heading">{t("lab.demoSectionTitle")}</h2>
          <p className="lab-prose">{t("lab.demoSectionBody")}</p>
          <div className="agent-status">
            <span
              className={`agent-dot ${agentOnline ? "online" : "offline"}`}
              aria-hidden="true"
            />
            <span className="muted small">
              {agentOnline
                ? t("lab.demoStatusReady", {
                    ready: readyModels,
                    total: totalModels,
                  })
                : t("lab.demoStatusOffline")}
            </span>
          </div>
          {bcError ? (
            <ErrorBox
              message={bcError}
              actionLabel={t("common.retry")}
              onAction={reloadBC}
            />
          ) : null}
        </div>
        <div className="lab-demo-cta-actions">
          <button
            type="button"
            className="button button-primary button-hero"
            onClick={() => navigate("demo")}
          >
            <Icon name="play" size={17} />
            {t("lab.demoSectionAction")}
          </button>
        </div>
      </section>

      {/* 5. Experiment results (charts anchor/container for TZ 16) */}
      <section
        className="lab-section"
        id="experiment-results"
        aria-labelledby="experiment-results-heading"
      >
        <div className="section-heading">
          <div>
            <span className="eyebrow">{t("lab.chartsEyebrow")}</span>
            <h2 id="experiment-results-heading">{t("lab.chartsTitle")}</h2>
          </div>
        </div>
        <p className="lab-prose">{t("lab.chartsBody")}</p>
        <ResearchCharts />
      </section>

      {/* 6. Limitations and negative experiments */}
      <section
        className="lab-section lab-highlights-section"
        id="limitations"
        aria-labelledby="limitations-heading"
      >
        <div className="section-heading">
          <div>
            <span className="eyebrow">{t("lab.limitsEyebrow")}</span>
            <h2 id="limitations-heading">{t("lab.limitsTitle")}</h2>
          </div>
        </div>
        <p className="lab-prose">{t("lab.limitsBody")}</p>

        <div className="lab-limits-grid">
          {limitations.map((item) => (
            <article className="card lab-highlight-card" key={item.key}>
              <div className="lab-highlight-top">
                <span className="lab-highlight-metric lab-highlight-metric-sm">
                  {item.metric}
                </span>
              </div>
              <h3>{item.title}</h3>
              <p className="lab-prose">{item.body}</p>
              {item.note ? <p className="lab-context">{item.note}</p> : null}
              <p className="lab-source">
                <span aria-hidden="true">↳</span> <code>{item.source}</code>
              </p>
            </article>
          ))}
        </div>
      </section>

      {/* 7. Detailed research and materials */}
      <section
        className="lab-research-cta"
        id="research-materials"
        aria-labelledby="research-materials-heading"
      >
        <div>
          <h2 id="research-materials-heading">{t("lab.researchCtaTitle")}</h2>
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

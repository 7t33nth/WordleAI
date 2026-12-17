import { useApp } from "../context/AppContext";
import { metricDecimal, metricInt, researchMetrics } from "../lib/researchMetrics";
import type { Locale } from "../types";

const charts = researchMetrics.charts;
const stage4Path = researchMetrics.sources.stage4.path;

function signedDecimal(value: number, locale: Locale, digits: number): string {
  return `${value > 0 ? "+" : ""}${metricDecimal(value, locale, digits)}`;
}

function solverName(solver: string): string {
  if (solver === "bc_candidate_scorer") return "BC";
  if (solver === "b4_entropy_candidate_tiebreak") return "B4";
  if (solver === "ppo_maskable") return "PPO";
  return solver;
}

function solverPattern(solver: string): string {
  if (solver === "bc_candidate_scorer") return "pattern-bc";
  if (solver === "b4_entropy_candidate_tiebreak") return "pattern-b4";
  return "pattern-ppo";
}

function ChartMeta({
  metric,
  units,
  conditions,
  sample,
  config,
}: {
  metric: string;
  units: string;
  conditions: string;
  sample: string;
  config: string;
}) {
  const { t } = useApp();
  const rows = [
    { key: "metric", label: t("lab.chart.metaMetric"), value: metric },
    { key: "units", label: t("lab.chart.metaUnits"), value: units },
    { key: "config", label: t("lab.chart.metaConfig"), value: config },
    { key: "sample", label: t("lab.chart.metaSample"), value: sample },
    { key: "conditions", label: t("lab.chart.metaConditions"), value: conditions },
    {
      key: "source",
      label: t("lab.chart.metaSource"),
      value: stage4Path,
      code: true,
    },
  ];

  return (
    <dl className="lab-chart-meta">
      {rows.map((row) => (
        <div className="lab-chart-meta-row" key={row.key} data-meta={row.key}>
          <dt>{row.label}</dt>
          <dd>{row.code ? <code>{row.value}</code> : row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ResearchCharts() {
  const { t, locale } = useApp();
  const meanRows = charts.meanAttempts;
  const distribution = charts.distributions[0];
  const latency = charts.latency;
  const paired = charts.pairedDifference;
  const configValue = (config: string, mode: string, seed: number) =>
    t("lab.chart.configValue", {
      config,
      mode,
      split: t("lab.chart.testSplit"),
      seed: metricInt(seed, locale),
    });

  const meanConfig = configValue(
    researchMetrics.englishNormal.config,
    t("mode.normal"),
    researchMetrics.englishNormal.splitSeed,
  );
  const meanSample = t("lab.chart.sampleValue", {
    n: metricInt(researchMetrics.englishNormal.n, locale),
  });
  const meanMax = Math.ceil(Math.max(...meanRows.map((row) => row.meanAttempts)));
  const meanAria = t("lab.chart.mean.aria", {
    bc: metricDecimal(meanRows[0].meanAttempts, locale, 3),
    b4: metricDecimal(meanRows[1].meanAttempts, locale, 3),
    ppo: metricDecimal(meanRows[2].meanAttempts, locale, 3),
  });

  const distEntries = Object.entries(distribution.bc);
  const distMax = Math.max(
    ...Object.values(distribution.bc),
    ...Object.values(distribution.b4),
  );
  const distLabel = (key: string) =>
    key === "failed"
      ? t("lab.chart.dist.failed")
      : t("lab.chart.dist.attempt", { n: key });

  const latencyMaxLog = 3;
  const latencyWidth = (ms: number) =>
    Math.max(0, Math.min(100, (Math.log10(ms) / latencyMaxLog) * 100));
  const latencyTicks = [1, 10, 100, 1000];
  const latencyRows = latency.rows;
  const latencyAria = t("lab.chart.latency.aria", {
    bc: metricDecimal(latencyRows[0].p95Ms, locale, 1),
    b4: metricDecimal(latencyRows[1].p95Ms, locale, 1),
    ppo: metricDecimal(latencyRows[2].p95Ms, locale, 1),
  });

  const pairedMaxAbs = Math.max(
    0.01,
    Math.ceil(Math.max(Math.abs(paired.ci95[0]), Math.abs(paired.ci95[1])) * 100) / 100,
  );
  const pairedMin = -pairedMaxAbs;
  const pairedMax = pairedMaxAbs;
  const pairedPos = (value: number) =>
    ((value - pairedMin) / (pairedMax - pairedMin)) * 100;
  const pairedZeroPos = pairedPos(0);
  const pairedLeft = pairedPos(paired.ci95[0]);
  const pairedRight = pairedPos(paired.ci95[1]);
  const pairedMeanPos = pairedPos(paired.mean);
  const pairedSummary = t("lab.chart.paired.summary", {
    mean: signedDecimal(paired.mean, locale, 3),
    low: signedDecimal(paired.ci95[0], locale, 3),
    high: signedDecimal(paired.ci95[1], locale, 3),
  });
  const pairedWarning = t(
    paired.includesZero ? "lab.chart.paired.includesZero" : "lab.chart.paired.excludesZero",
    {
      low: signedDecimal(paired.ci95[0], locale, 3),
      high: signedDecimal(paired.ci95[1], locale, 3),
    },
  );
  const pairedAria = t("lab.chart.paired.aria", {
    mean: signedDecimal(paired.mean, locale, 4),
    low: signedDecimal(paired.ci95[0], locale, 4),
    high: signedDecimal(paired.ci95[1], locale, 4),
  });

  return (
    <div className="lab-charts-grid" data-testid="experiment-charts-container">
      <figure
        className="lab-chart-card"
        data-testid="chart-mean-attempts"
        aria-labelledby="chart-mean-title"
      >
        <figcaption>
          <h3 id="chart-mean-title">{t("lab.chart.mean.title")}</h3>
          <p className="lab-chart-subtitle">{t("lab.chart.mean.subtitle")}</p>
        </figcaption>
        <div
          className="lab-chart-plot lab-mean-plot"
          role="img"
          aria-label={meanAria}
        >
          <div className="lab-chart-axis-note" aria-hidden="true">
            {t("lab.chart.mean.axis", { max: metricInt(meanMax, locale) })}
          </div>
          <ul className="lab-mean-list">
            {meanRows.map((row) => {
              const label = solverName(row.solver);
              return (
                <li
                  className="lab-mean-row"
                  key={row.solver}
                  data-solver={row.solver}
                  data-value={row.meanAttempts}
                >
                  <span className="lab-mean-label">
                    <span
                      className={`lab-swatch ${solverPattern(row.solver)}`}
                      aria-hidden="true"
                    />
                    {label}
                  </span>
                  <span className="lab-mean-track" aria-hidden="true">
                    <span
                      className={`lab-mean-fill ${solverPattern(row.solver)}`}
                      style={{ width: `${(row.meanAttempts / meanMax) * 100}%` }}
                    />
                  </span>
                  <span className="lab-chart-value">
                    {metricDecimal(row.meanAttempts, locale, 3)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
        <ChartMeta
          metric={t("lab.chart.mean.metric")}
          units={t("lab.chart.mean.units")}
          config={meanConfig}
          sample={meanSample}
          conditions={t("lab.chart.mean.conditions")}
        />
      </figure>

      <figure
        className="lab-chart-card"
        data-testid="chart-attempt-distribution"
        aria-labelledby="chart-dist-title"
      >
        <figcaption>
          <h3 id="chart-dist-title">{t("lab.chart.dist.title")}</h3>
          <p className="lab-chart-subtitle">{t("lab.chart.dist.subtitle")}</p>
        </figcaption>
        <div className="lab-chart-legend" aria-hidden="true">
          <span className="lab-legend-item">
            <span className="lab-swatch pattern-bc" />
            BC
          </span>
          <span className="lab-legend-item">
            <span className="lab-swatch pattern-b4" />
            B4
          </span>
        </div>
        <div
          className="lab-chart-plot lab-dist-plot"
          role="img"
          aria-label={t("lab.chart.dist.aria", {
            n: metricInt(distribution.n, locale),
          })}
        >
          {distEntries.map(([attempt, bcCount]) => {
            const b4Count = distribution.b4[attempt as keyof typeof distribution.b4];
            return (
              <div
                className="lab-dist-group"
                key={attempt}
                data-attempt={attempt}
              >
                <div className="lab-dist-label">{distLabel(attempt)}</div>
                <div className="lab-dist-bars">
                  {(
                    [
                      ["bc", "BC", bcCount, "pattern-bc"],
                      ["b4", "B4", b4Count, "pattern-b4"],
                    ] as const
                  ).map(([series, label, count, pattern]) => (
                    <div className={`lab-dist-row series-${series}`} key={series}>
                      <span className="lab-dist-series">
                        <span className={`lab-swatch ${pattern}`} aria-hidden="true" />
                        {label}
                      </span>
                      <span className="lab-dist-track" aria-hidden="true">
                        <span
                          className={`lab-dist-fill ${pattern}`}
                          style={{
                            width: distMax > 0 ? `${(count / distMax) * 100}%` : "0%",
                          }}
                        />
                      </span>
                      <span
                        className="lab-chart-value"
                        data-series={series}
                        data-count={count}
                      >
                        {metricInt(count, locale)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <ChartMeta
          metric={t("lab.chart.dist.metric")}
          units={t("lab.chart.dist.units")}
          config={meanConfig}
          sample={meanSample}
          conditions={t("lab.chart.dist.conditions", {
            n: metricInt(distribution.n, locale),
          })}
        />
      </figure>

      <figure
        className="lab-chart-card"
        data-testid="chart-latency"
        aria-labelledby="chart-latency-title"
      >
        <figcaption>
          <h3 id="chart-latency-title">{t("lab.chart.latency.title")}</h3>
          <p className="lab-chart-subtitle">{t("lab.chart.latency.subtitle")}</p>
        </figcaption>
        <div
          className="lab-chart-plot lab-log-plot"
          role="img"
          aria-label={latencyAria}
          data-scale="log"
        >
          <div className="lab-log-rows">
            {latencyRows.map((row) => {
              const label = solverName(row.solver);
              return (
                <div
                  className="lab-log-row"
                  key={row.solver}
                  data-solver={row.solver}
                  data-p95-ms={row.p95Ms}
                >
                  <span className="lab-log-solver">
                    <span
                      className={`lab-swatch ${solverPattern(row.solver)}`}
                      aria-hidden="true"
                    />
                    {label}
                  </span>
                  <span className="lab-log-track" aria-hidden="true">
                    <span
                      className={`lab-log-fill ${solverPattern(row.solver)}`}
                      style={{ width: `${latencyWidth(row.p95Ms)}%` }}
                    />
                  </span>
                  <span className="lab-chart-value">
                    {metricDecimal(row.p95Ms, locale, 1)} {t("common.ms")}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="lab-log-axis" aria-hidden="true">
            <span className="lab-log-axis-spacer" />
            <div className="lab-log-ticks">
              {latencyTicks.map((tick) => (
                <span className="lab-log-tick" key={tick} data-tick={tick}>
                  {metricInt(tick, locale)}
                </span>
              ))}
            </div>
            <span className="lab-log-axis-spacer" />
          </div>
          <p className="lab-log-caption">{t("lab.chart.latency.logNote")}</p>
        </div>
        <ChartMeta
          metric={t("lab.chart.latency.metric")}
          units={t("lab.chart.latency.units")}
          config={meanConfig}
          sample={t("lab.chart.latency.sample", {
            bc: metricInt(latencyRows[0].nDecisions ?? 0, locale),
            b4: metricInt(latencyRows[1].nDecisions ?? 0, locale),
            ppo: metricInt(latencyRows[2].nDecisions ?? 0, locale),
          })}
          conditions={t("lab.chart.latency.conditions", {
            bc: metricInt(latencyRows[0].nDecisions ?? 0, locale),
            b4: metricInt(latencyRows[1].nDecisions ?? 0, locale),
            ppo: metricInt(latencyRows[2].nDecisions ?? 0, locale),
          })}
        />
      </figure>

      <figure
        className="lab-chart-card"
        data-testid="chart-paired-difference"
        aria-labelledby="chart-paired-title"
      >
        <figcaption>
          <h3 id="chart-paired-title">{t("lab.chart.paired.title")}</h3>
          <p className="lab-chart-subtitle">{t("lab.chart.paired.subtitle")}</p>
        </figcaption>
        <div
          className="lab-chart-plot lab-ci-plot"
          role="img"
          aria-label={pairedAria}
          data-mean={paired.mean}
          data-ci-low={paired.ci95[0]}
          data-ci-high={paired.ci95[1]}
        >
          <div className="lab-ci-stage" aria-hidden="true">
            <span
              className="lab-ci-bar"
              data-testid="paired-ci-bar"
              style={{
                left: `${pairedLeft}%`,
                width: `${pairedRight - pairedLeft}%`,
              }}
            />
            <span className="lab-ci-cap cap-low" style={{ left: `${pairedLeft}%` }} />
            <span className="lab-ci-cap cap-high" style={{ left: `${pairedRight}%` }} />
            <span
              className="lab-ci-mean"
              style={{ left: `${pairedMeanPos}%` }}
            />
            <span
              className="lab-ci-zero-line"
              data-testid="paired-zero-line"
              style={{ left: `${pairedZeroPos}%` }}
            />
          </div>
          <div className="lab-ci-axis" aria-hidden="true">
            <span style={{ left: "0%" }}>
              {signedDecimal(pairedMin, locale, 2)}
            </span>
            <span style={{ left: `${pairedZeroPos}%` }}>
              {signedDecimal(0, locale, 2)}
            </span>
            <span style={{ left: "100%" }}>
              {signedDecimal(pairedMax, locale, 2)}
            </span>
          </div>
        </div>
        <p className="lab-ci-summary">
          <span className="lab-ci-key">{t("lab.chart.paired.ci")}</span>{" "}
          <span className="lab-chart-value">{pairedSummary}</span>
        </p>
        <p
          className={`lab-ci-verdict ${paired.includesZero ? "is-inconclusive" : ""}`}
        >
          {pairedWarning}
        </p>
        <ChartMeta
          metric={t("lab.chart.paired.metric")}
          units={t("lab.chart.paired.units")}
          config={meanConfig}
          sample={meanSample}
          conditions={t("lab.chart.paired.conditions", {
            n: metricInt(paired.n, locale),
          })}
        />
      </figure>
    </div>
  );
}

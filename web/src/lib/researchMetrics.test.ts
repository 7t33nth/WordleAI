import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { researchMetrics } from "./researchMetrics";

function readArtifact<T>(relativePath: string): T {
  return JSON.parse(readFileSync(resolve(process.cwd(), "..", relativePath), "utf8")) as T;
}

interface SolverMetric {
  n_episodes: number;
  wins: number;
  losses: number;
  win_rate: number;
  mean_attempts_with_failure_penalty: number;
  attempt_distribution?: Record<string, number>;
  latency_median_ms?: number;
  latency_p95_ms: number;
  latency?: { n_decisions?: number };
  solver?: string;
}

interface Stage4 {
  generated_at: string;
  config: {
    name: string;
    language_id: string;
    word_length: number;
    mode: string;
    test_answers: number;
    split_seed: number;
  };
  solvers: Record<string, SolverMetric>;
  paired: {
    bc_vs_b4_test: {
      n_episodes: number;
      first: string;
      second: string;
      mean_paired_difference: number;
      mean_paired_difference_ci95: [number, number];
    };
    bc_divergence_test: { same_full_trajectory: number; same_full_trajectory_share: number };
  };
  bc_training: {
    dataset: { n_samples: number; n_episodes: number };
    parameters: number;
    best_epoch: number;
    history: Array<{ epoch: number; validation: { accuracy: number } }>;
  };
}

interface Stage7 {
  hard_config: string;
  normal_config: string;
  shared_test_answers: number;
  variants: Array<{ mode: string; solver: string; metrics: SolverMetric }>;
}

interface Stage8 {
  config: string;
  split: { test_answers_used: number };
  variants: Array<{ solver: string; metrics: SolverMetric }>;
}

interface Stage6 {
  target_config: string;
  target_word_length: number;
  adapt_test_answers: number;
  source_training_lengths: number[];
  target_length_seen_in_training: boolean;
  zero_shot: SolverMetric;
  budgets: Array<{ label: string; metrics: SolverMetric }>;
  direct_control: { training_episodes: number; metrics: SolverMetric };
  b4_baseline: { metrics: SolverMetric };
}

const stage4 = readArtifact<Stage4>("results/analysis/stage4/metrics.json");
const stage7 = readArtifact<Stage7>("results/hard_mode/stage7/summary.json");
const stage8 = readArtifact<Stage8>("results/russian/stage8/summary.json");
const stage6 = readArtifact<Stage6>("results/transfer/stage6/summary.json");

const hardBc = stage7.variants.find(
  (variant) => variant.mode === "hard" && variant.solver === "bc_candidate_scorer",
);
const hardB4 = stage7.variants.find(
  (variant) => variant.mode === "hard" && variant.solver === "b4_entropy_candidate_tiebreak",
);
const russianBc = stage8.variants.find((variant) => variant.solver === "bc_candidate_scorer");
const russianB4 = stage8.variants.find(
  (variant) => variant.solver === "b4_entropy_candidate_tiebreak",
);
const transferFew5 = stage6.budgets.find((budget) => budget.label === "fewshot_5");

describe("researchMetrics provenance", () => {
  it("matches every published number to its artifact, field and sample", () => {
    const english = researchMetrics.englishNormal;
    const bc = stage4.solvers.bc_test;
    const b4 = stage4.solvers.b4_test;
    const ppo = stage4.solvers.ppo_test;

    expect(english.config).toBe(stage4.config.name);
    expect(english.n).toBe(stage4.config.test_answers);
    expect(english.split).toBe("test");
    expect(english.splitSeed).toBe(stage4.config.split_seed);
    expect(english.bc.wins).toBe(bc.wins);
    expect(english.bc.n).toBe(bc.n_episodes);
    expect(english.bc.meanAttemptsPenalty).toBe(bc.mean_attempts_with_failure_penalty);
    expect(english.bc.p95Ms).toBe(bc.latency_p95_ms);
    expect(english.b4.wins).toBe(b4.wins);
    expect(english.b4.n).toBe(b4.n_episodes);
    expect(english.b4.meanAttemptsPenalty).toBe(b4.mean_attempts_with_failure_penalty);
    expect(english.b4.p95Ms).toBe(b4.latency_p95_ms);
    expect(english.ppo.wins).toBe(ppo.wins);
    expect(english.ppo.n).toBe(ppo.n_episodes);
    expect(english.pairedBcMinusB4.mean).toBe(
      stage4.paired.bc_vs_b4_test.mean_paired_difference,
    );
    expect(english.pairedBcMinusB4.ci95).toEqual(
      stage4.paired.bc_vs_b4_test.mean_paired_difference_ci95,
    );
    expect(english.sameFullTrajectoryShare).toBe(
      stage4.paired.bc_divergence_test.same_full_trajectory_share,
    );

    expect(researchMetrics.training.episodes).toBe(stage4.bc_training.dataset.n_episodes);
    expect(researchMetrics.training.decisions).toBe(stage4.bc_training.dataset.n_samples);
    expect(researchMetrics.training.parameters).toBe(stage4.bc_training.parameters);
    expect(researchMetrics.training.bestEpoch).toBe(stage4.bc_training.best_epoch);
    expect(researchMetrics.training.epochs).toBe(stage4.bc_training.history.length);
    expect(researchMetrics.training.validationTop1).toBe(
      stage4.bc_training.history.find((row) => row.epoch === stage4.bc_training.best_epoch)
        ?.validation.accuracy,
    );

    expect(hardBc).toBeDefined();
    expect(hardB4).toBeDefined();
    expect(researchMetrics.hardMode.config).toBe(stage7.hard_config);
    expect(researchMetrics.hardMode.normalConfig).toBe(stage7.normal_config);
    expect(researchMetrics.hardMode.bc.n).toBe(stage7.shared_test_answers);
    expect(researchMetrics.hardMode.bc.wins).toBe(hardBc?.metrics.wins);
    expect(researchMetrics.hardMode.b4.wins).toBe(hardB4?.metrics.wins);

    expect(russianBc).toBeDefined();
    expect(russianB4).toBeDefined();
    expect(researchMetrics.russian.config).toBe(stage8.config);
    expect(researchMetrics.russian.n).toBe(stage8.split.test_answers_used);
    expect(researchMetrics.russian.bc.n).toBe(russianBc?.metrics.n_episodes);
    expect(researchMetrics.russian.bc.wins).toBe(russianBc?.metrics.wins);
    expect(researchMetrics.russian.b4.wins).toBe(russianB4?.metrics.wins);

    expect(researchMetrics.transfer.config).toBe(stage6.target_config);
    expect(researchMetrics.transfer.length).toBe(stage6.target_word_length);
    expect(researchMetrics.transfer.n).toBe(stage6.adapt_test_answers);
    expect(researchMetrics.transfer.sourceTrainingLengths).toEqual(
      stage6.source_training_lengths,
    );
    expect(researchMetrics.transfer.targetLengthSeenInTraining).toBe(
      stage6.target_length_seen_in_training,
    );
    expect(researchMetrics.transfer.zeroShot.wins).toBe(stage6.zero_shot.wins);
    expect(researchMetrics.transfer.zeroShot.n).toBe(stage6.zero_shot.n_episodes);
    expect(researchMetrics.transfer.fewShot5.wins).toBe(transferFew5?.metrics.wins);
    expect(researchMetrics.transfer.direct50.winRate).toBe(
      stage6.direct_control.metrics.win_rate,
    );
    expect(researchMetrics.transfer.b4.winRate).toBe(stage6.b4_baseline.metrics.win_rate);
  });

  it("takes BC and B4 from different solver records", () => {
    const english = researchMetrics.englishNormal;
    expect(stage4.paired.bc_vs_b4_test.first).toBe("bc_candidate_scorer");
    expect(stage4.paired.bc_vs_b4_test.second).toBe("b4_entropy_candidate_tiebreak");
    expect(english.bc.solver).toBe("bc_candidate_scorer");
    expect(english.b4.solver).toBe("b4_entropy_candidate_tiebreak");
    expect(english.bc.solver).not.toBe(english.b4.solver);
    expect(english.bc.p95Ms).toBe(stage4.solvers.bc_test.latency_p95_ms);
    expect(english.b4.p95Ms).toBe(stage4.solvers.b4_test.latency_p95_ms);
    expect(english.bc.p95Ms).not.toBe(english.b4.p95Ms);
    expect(english.latencyRatio).toBeGreaterThan(1);
    expect(english.pairedBcMinusB4.n).toBe(stage4.config.test_answers);
    expect(english.pairedBcMinusB4.n).toBe(stage4.paired.bc_vs_b4_test.n_episodes);
  });

  it("rejects smoke runs and the old fabricated fallback", () => {
    // Sentinels from the removed createFallbackData() block.
    expect(stage4.solvers.bc_test.latency_p95_ms).not.toBe(
      stage4.solvers.b4_test.latency_p95_ms,
    );
    expect(
      stage4.paired.bc_vs_b4_test.mean_paired_difference === 0 &&
        stage4.paired.bc_vs_b4_test.mean_paired_difference_ci95.every((value) => value === 0),
    ).toBe(false);
    expect(stage4.config.test_answers).toBeGreaterThanOrEqual(100);
    expect(stage4.bc_training.dataset.n_samples).toBeGreaterThan(1000);
    expect(stage4.bc_training.parameters).not.toBe(1_000_000);
    expect(stage4.bc_training.best_epoch).not.toBe(0);
    expect(stage7.shared_test_answers).toBeGreaterThanOrEqual(50);
    expect(hardBc?.metrics.wins).not.toBe(hardBc?.metrics.n_episodes);
    expect(stage8.split.test_answers_used).toBeGreaterThanOrEqual(50);
    expect(russianBc?.metrics.wins).not.toBe(stage4.config.test_answers);
    expect(stage4.solvers.ppo_test.wins).not.toBe(stage4.solvers.ppo_test.n_episodes);
    expect(stage6.adapt_test_answers).toBeGreaterThanOrEqual(30);
    expect(stage6.target_length_seen_in_training).toBe(false);
    expect(String(stage4.generated_at).toLowerCase()).not.toContain("fallback");
    expect(researchMetrics.sources.stage4.generatedAt).not.toContain("fallback");
  });

  it("builds every chart row from the same primary artifact fields", () => {
    const charts = researchMetrics.charts;
    const bc = stage4.solvers.bc_test;
    const b4 = stage4.solvers.b4_test;
    const ppo = stage4.solvers.ppo_test;

    expect(charts.meanAttempts).toEqual([
      {
        series: stage4.config.name,
        split: "test",
        solver: "bc_candidate_scorer",
        n: bc.n_episodes,
        meanAttempts: bc.mean_attempts_with_failure_penalty,
        winRate: bc.win_rate,
      },
      {
        series: stage4.config.name,
        split: "test",
        solver: "b4_entropy_candidate_tiebreak",
        n: b4.n_episodes,
        meanAttempts: b4.mean_attempts_with_failure_penalty,
        winRate: b4.win_rate,
      },
      {
        series: stage4.config.name,
        split: "test",
        solver: "ppo_maskable",
        n: ppo.n_episodes,
        meanAttempts: ppo.mean_attempts_with_failure_penalty,
        winRate: ppo.win_rate,
      },
    ]);

    expect(charts.distributions).toEqual([
      {
        series: stage4.config.name,
        split: "test",
        n: bc.n_episodes,
        bc: bc.attempt_distribution,
        b4: b4.attempt_distribution,
      },
    ]);

    expect(charts.latency).toEqual({
      config: stage4.config.name,
      split: "test",
      metric: "p95_ms",
      unit: "ms",
      rows: [
        {
          solver: "bc_candidate_scorer",
          nDecisions: bc.latency?.n_decisions,
          medianMs: bc.latency_median_ms,
          p95Ms: bc.latency_p95_ms,
          winRate: bc.win_rate,
        },
        {
          solver: "b4_entropy_candidate_tiebreak",
          nDecisions: b4.latency?.n_decisions,
          medianMs: b4.latency_median_ms,
          p95Ms: b4.latency_p95_ms,
          winRate: b4.win_rate,
        },
        {
          solver: "ppo_maskable",
          nDecisions: ppo.latency?.n_decisions,
          medianMs: ppo.latency_median_ms,
          p95Ms: ppo.latency_p95_ms,
          winRate: ppo.win_rate,
        },
      ],
    });

    expect(charts.pairedDifference).toEqual({
      config: stage4.config.name,
      split: "test",
      comparison: "bc - b4",
      n: stage4.paired.bc_vs_b4_test.n_episodes,
      mean: stage4.paired.bc_vs_b4_test.mean_paired_difference,
      ci95: stage4.paired.bc_vs_b4_test.mean_paired_difference_ci95,
      includesZero:
        stage4.paired.bc_vs_b4_test.mean_paired_difference_ci95[0] <= 0 &&
        stage4.paired.bc_vs_b4_test.mean_paired_difference_ci95[1] >= 0,
    });
    expect(charts.pairedDifference.includesZero).toBe(true);
  });

  it("exposes the audited figures with their actual context", () => {
    expect(researchMetrics.englishNormal.n).toBe(348);
    expect(researchMetrics.englishNormal.bc.wins).toBe(348);
    expect(researchMetrics.englishNormal.bc.meanAttemptsPenalty).toBeCloseTo(3.497, 3);
    expect(researchMetrics.hardMode.bc.wins).toBe(56);
    expect(researchMetrics.hardMode.bc.n).toBe(60);
    expect(researchMetrics.russian.bc.wins).toBe(72);
    expect(researchMetrics.russian.bc.n).toBe(75);
    expect(researchMetrics.englishNormal.ppo.wins).toBe(1);
    expect(researchMetrics.englishNormal.ppo.n).toBe(348);
    expect(researchMetrics.englishNormal.bc.p95Ms).toBeCloseTo(37.53, 2);
    expect(researchMetrics.englishNormal.b4.p95Ms).toBeCloseTo(426.61, 2);
    expect(researchMetrics.englishNormal.latencyRatio).toBeCloseTo(11.37, 2);
    expect(researchMetrics.englishNormal.pairedBcMinusB4.mean).toBeCloseTo(0.00575, 4);
    expect(researchMetrics.englishNormal.pairedBcMinusB4.ci95[0]).toBeCloseTo(-0.01437, 4);
    expect(researchMetrics.englishNormal.pairedBcMinusB4.ci95[1]).toBeCloseTo(0.02586, 4);
    expect(researchMetrics.englishNormal.pairedBcMinusB4.includesZero).toBe(true);
    expect(researchMetrics.training.decisions).toBe(5594);
    expect(researchMetrics.transfer.config).toBe("en_7_normal");
    expect(researchMetrics.transfer.n).toBe(40);
    expect(researchMetrics.transfer.sourceTrainingLengths).toEqual([4, 6]);
    expect(researchMetrics.transfer.targetLengthSeenInTraining).toBe(false);
  });
});

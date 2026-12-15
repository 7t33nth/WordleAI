import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");

function readJson(relativePath) {
  const fullPath = resolve(root, relativePath);
  try {
    return JSON.parse(readFileSync(fullPath, "utf8"));
  } catch (error) {
    throw new Error(`Cannot read primary research artifact ${relativePath}: ${error.message}`);
  }
}

function required(value, label) {
  if (value === undefined || value === null) {
    throw new Error(`Missing primary research value: ${label}`);
  }
  return value;
}

const stage4 = readJson("results/analysis/stage4/metrics.json");
const hardMode = readJson("results/hard_mode/stage7/summary.json");
const russian = readJson("results/russian/stage8/summary.json");
const transfer = readJson("results/transfer/stage6/summary.json");

function solverMetric(metric) {
  return {
    n: required(metric.n_episodes, "n_episodes"),
    wins: required(metric.wins, "wins"),
    losses: required(metric.losses, "losses"),
    winRate: required(metric.win_rate, "win_rate"),
    meanAttemptsOnWins: metric.mean_attempts_on_wins,
    meanAttemptsPenalty: required(
      metric.mean_attempts_with_failure_penalty,
      "mean_attempts_with_failure_penalty",
    ),
    medianAttemptsPenalty: required(
      metric.median_attempts_with_failure_penalty,
      "median_attempts_with_failure_penalty",
    ),
    worstAttempts: required(metric.worst_attempts, "worst_attempts"),
    attemptDistribution: required(metric.attempt_distribution, "attempt_distribution"),
    medianMs: metric.latency_median_ms ?? null,
    p95Ms: required(metric.latency_p95_ms, "latency_p95_ms"),
    nDecisions: metric.latency?.n_decisions ?? null,
  };
}

const bcTestRaw = required(stage4.solvers.bc_test, "stage4.solvers.bc_test");
const b4TestRaw = required(stage4.solvers.b4_test, "stage4.solvers.b4_test");
const ppoTestRaw = required(stage4.solvers.ppo_test, "stage4.solvers.ppo_test");

const bcTest = {
  ...solverMetric(bcTestRaw),
  solver: bcTestRaw.solver,
  nDecisions: required(bcTestRaw.latency.n_decisions, "bc_test.latency.n_decisions"),
  winRateCi95: required(bcTestRaw.win_rate_ci95, "bc_test.win_rate_ci95"),
};
const b4Test = {
  ...solverMetric(b4TestRaw),
  solver: b4TestRaw.solver,
  nDecisions: required(b4TestRaw.latency.n_decisions, "b4_test.latency.n_decisions"),
  winRateCi95: required(b4TestRaw.win_rate_ci95, "b4_test.win_rate_ci95"),
};
const ppoTest = {
  ...solverMetric(ppoTestRaw),
  solver: ppoTestRaw.solver,
  nDecisions: required(ppoTestRaw.latency.n_decisions, "ppo_test.latency.n_decisions"),
  winRateCi95: required(ppoTestRaw.win_rate_ci95, "ppo_test.win_rate_ci95"),
};

const pairedRaw = required(stage4.paired.bc_vs_b4_test, "stage4.paired.bc_vs_b4_test");
const divergenceRaw = required(stage4.paired.bc_divergence_test, "stage4.paired.bc_divergence_test");
const ppoPairedRaw = required(stage4.paired.ppo_vs_bc_test, "stage4.paired.ppo_vs_bc_test");
const trainingRaw = required(stage4.bc_training, "stage4.bc_training");
const dataset = required(trainingRaw.dataset, "stage4.bc_training.dataset");
const validationDataset = required(
  trainingRaw.validation_dataset,
  "stage4.bc_training.validation_dataset",
);
const bestEpochRow = required(
  trainingRaw.history.find((row) => row.epoch === trainingRaw.best_epoch),
  "stage4.bc_training.history[best_epoch]",
);

function variantBy(mode, solver) {
  const found = hardMode.variants.find((item) => item.mode === mode && item.solver === solver);
  return required(found, `stage7 ${mode}/${solver}`);
}

const hardBc = variantBy("hard", "bc_candidate_scorer");
const hardB4 = variantBy("hard", "b4_entropy_candidate_tiebreak");

function russianVariant(solver) {
  const found = russian.variants.find((item) => item.solver === solver);
  return required(found, `stage8 ${solver}`);
}

const russianBc = russianVariant("bc_candidate_scorer");
const russianB4 = russianVariant("b4_entropy_candidate_tiebreak");

function compactVariant(variant) {
  return {
    solver: variant.solver,
    ...solverMetric(variant.metrics),
  };
}

const transferZero = required(transfer.zero_shot, "stage6.zero_shot");
const transferFew5 = required(
  transfer.budgets.find((budget) => budget.label === "fewshot_5")?.metrics,
  "stage6.budgets[fewshot_5]",
);
const transferDirect = required(transfer.direct_control?.metrics, "stage6.direct_control.metrics");
const transferB4 = required(transfer.b4_baseline?.metrics, "stage6.b4_baseline.metrics");

const latencyRatio = b4Test.p95Ms / bcTest.p95Ms;
const metrics = {
  schema: "wordleai/research-metrics-v1",
  sources: {
    stage4: {
      path: "results/analysis/stage4/metrics.json",
      generatedAt: stage4.generated_at,
    },
    hardMode: {
      path: "results/hard_mode/stage7/summary.json",
      schema: hardMode.schema,
    },
    russian: {
      path: "results/russian/stage8/summary.json",
      schema: russian.schema,
    },
    transfer: {
      path: "results/transfer/stage6/summary.json",
      schema: transfer.schema,
    },
  },
  englishNormal: {
    config: stage4.config.name,
    language: stage4.config.language_id,
    length: stage4.config.word_length,
    mode: stage4.config.mode,
    dataset: stage4.config.dataset_version,
    split: "test",
    splitSeed: stage4.config.split_seed,
    n: stage4.config.test_answers,
    bc: bcTest,
    b4: b4Test,
    ppo: ppoTest,
    pairedBcMinusB4: {
      n: required(pairedRaw.n_episodes, "paired.n_episodes"),
      mean: required(pairedRaw.mean_paired_difference, "paired.mean_paired_difference"),
      ci95: required(pairedRaw.mean_paired_difference_ci95, "paired.ci95"),
      bcBetter: required(pairedRaw.first_better_episodes, "paired.first_better_episodes"),
      tied: required(pairedRaw.tied_episodes, "paired.tied_episodes"),
      b4Better: required(pairedRaw.second_better_episodes, "paired.second_better_episodes"),
      includesZero:
        (required(pairedRaw.mean_paired_difference_ci95, "paired.ci95")[0] ?? 0) <= 0 &&
        (required(pairedRaw.mean_paired_difference_ci95, "paired.ci95")[1] ?? 0) >= 0,
    },
    pairedPpoMinusBc: {
      n: required(ppoPairedRaw.n_episodes, "ppo paired.n_episodes"),
      mean: required(ppoPairedRaw.mean_paired_difference, "ppo paired.mean"),
      ci95: required(ppoPairedRaw.mean_paired_difference_ci95, "ppo paired.ci95"),
    },
    sameFullTrajectoryShare: required(
      divergenceRaw.same_full_trajectory_share,
      "bc_divergence_test.same_full_trajectory_share",
    ),
    sameFullTrajectoryCount: required(
      divergenceRaw.same_full_trajectory,
      "bc_divergence_test.same_full_trajectory",
    ),
    latencyRatio,
  },
  hardMode: {
    config: hardMode.hard_config,
    normalConfig: hardMode.normal_config,
    language: "en",
    length: 5,
    mode: "hard",
    ruleSet: hardMode.hard_rule_set,
    sharedTestAnswers: required(hardMode.shared_test_answers, "hardMode.shared_test_answers"),
    splitSource: hardMode.test_split_source,
    trainingEpisodes: {
      normal: hardMode.datasets.normal_train_episodes,
      hard: hardMode.datasets.hard_train_episodes,
    },
    trainingDecisions: {
      normal: hardMode.datasets.normal_train_decisions,
      hard: hardMode.datasets.hard_train_decisions,
    },
    bc: compactVariant(hardBc),
    b4: compactVariant(hardB4),
  },
  russian: {
    config: russian.config,
    language: russian.language,
    length: 5,
    mode: "normal",
    dataset: russian.dictionary_version,
    split: "test",
    splitSeed: russian.split.seed,
    n: russian.split.test_answers_used,
    bc: compactVariant(russianBc),
    b4: compactVariant(russianB4),
    trainingEpisodes: russian.datasets.train_episodes,
    trainingDecisions: russian.datasets.train_decisions,
  },
  transfer: {
    config: transfer.target_config,
    language: "en",
    length: transfer.target_word_length,
    mode: "normal",
    split: transfer.adapt_test_split,
    n: transfer.adapt_test_answers,
    sourceTrainingLengths: transfer.source_training_lengths,
    targetLengthSeenInTraining: transfer.target_length_seen_in_training,
    zeroShot: {
      solver: "bc_candidate_scorer",
      ...solverMetric(transferZero),
    },
    fewShot5: {
      solver: "bc_candidate_scorer_fewshot_5",
      budget: 5,
      ...solverMetric(transferFew5),
    },
    direct50: {
      solver: "bc_candidate_scorer_scratch_50",
      trainingEpisodes: transfer.direct_control.training_episodes,
      ...solverMetric(transferDirect),
    },
    b4: {
      solver: "b4_entropy_candidate_tiebreak",
      ...solverMetric(transferB4),
    },
  },
  training: {
    config: dataset.config_name,
    expert: dataset.expert_name,
    episodes: required(dataset.n_episodes, "training.dataset.n_episodes"),
    decisions: required(dataset.n_samples, "training.dataset.n_samples"),
    observationDim: dataset.observation_dim,
    relationDim: dataset.relation_dim,
    parameters: required(trainingRaw.parameters, "training.parameters"),
    bestEpoch: required(trainingRaw.best_epoch, "training.best_epoch"),
    epochs: trainingRaw.history.length,
    bestMonitorLoss: required(trainingRaw.best_monitor_loss, "training.best_monitor_loss"),
    validationSamples: required(
      validationDataset.n_samples,
      "training.validation_dataset.n_samples",
    ),
    validationTop1: required(
      bestEpochRow.validation.accuracy,
      "training.best_epoch.validation.accuracy",
    ),
  },
  ppo: {
    config: stage4.config.name,
    split: "test",
    n: ppoTest.n,
    wins: ppoTest.wins,
    losses: ppoTest.losses,
    winRate: ppoTest.winRate,
    meanAttemptsPenalty: ppoTest.meanAttemptsPenalty,
    archivedCheckpoint: stage4.ppo_training?.archived_checkpoint ?? null,
    observedSteps:
      stage4.ppo_training?.observed_scalars?.["eval/mean_ep_length"]?.at(-1)?.step ?? null,
    candidateGuessShare: required(
      stage4.ppo_diagnostics.candidate_guess_share,
      "stage4.ppo_diagnostics.candidate_guess_share",
    ),
    meanEntropyRatio: required(
      stage4.ppo_diagnostics.mean_entropy_ratio,
      "stage4.ppo_diagnostics.mean_entropy_ratio",
    ),
    lossesWithOneFinalCandidate: required(
      stage4.ppo_diagnostics.losses_with_one_final_candidate,
      "stage4.ppo_diagnostics.losses_with_one_final_candidate",
    ),
  },
  charts: {
    meanAttempts: [
      {
        series: stage4.config.name,
        split: "test",
        solver: "bc_candidate_scorer",
        n: bcTest.n,
        meanAttempts: bcTest.meanAttemptsPenalty,
        winRate: bcTest.winRate,
      },
      {
        series: stage4.config.name,
        split: "test",
        solver: "b4_entropy_candidate_tiebreak",
        n: b4Test.n,
        meanAttempts: b4Test.meanAttemptsPenalty,
        winRate: b4Test.winRate,
      },
      {
        series: stage4.config.name,
        split: "test",
        solver: "ppo_maskable",
        n: ppoTest.n,
        meanAttempts: ppoTest.meanAttemptsPenalty,
        winRate: ppoTest.winRate,
      },
    ],
    distributions: [
      {
        series: stage4.config.name,
        split: "test",
        n: bcTest.n,
        bc: bcTest.attemptDistribution,
        b4: b4Test.attemptDistribution,
      },
    ],
    latency: {
      config: stage4.config.name,
      split: "test",
      metric: "p95_ms",
      unit: "ms",
      rows: [
        {
          solver: "bc_candidate_scorer",
          nDecisions: bcTest.nDecisions,
          medianMs: bcTest.medianMs,
          p95Ms: bcTest.p95Ms,
          winRate: bcTest.winRate,
        },
        {
          solver: "b4_entropy_candidate_tiebreak",
          nDecisions: b4Test.nDecisions,
          medianMs: b4Test.medianMs,
          p95Ms: b4Test.p95Ms,
          winRate: b4Test.winRate,
        },
        {
          solver: "ppo_maskable",
          nDecisions: ppoTest.nDecisions,
          medianMs: ppoTest.medianMs,
          p95Ms: ppoTest.p95Ms,
          winRate: ppoTest.winRate,
        },
      ],
    },
    pairedDifference: {
      config: stage4.config.name,
      split: "test",
      comparison: "bc - b4",
      n: pairedRaw.n_episodes,
      mean: pairedRaw.mean_paired_difference,
      ci95: pairedRaw.mean_paired_difference_ci95,
      includesZero:
        (pairedRaw.mean_paired_difference_ci95[0] ?? 0) <= 0 &&
        (pairedRaw.mean_paired_difference_ci95[1] ?? 0) >= 0,
    },
  },
};

const output = resolve(here, "..", "src", "data", "research-metrics.json");
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(metrics, null, 2)}\n`, "utf8");
console.log(`Wrote ${output}`);

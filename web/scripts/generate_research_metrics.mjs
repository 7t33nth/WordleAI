import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");

function readJson(relativePath) {
  const fullPath = resolve(root, relativePath);
  let source;
  try {
    source = readFileSync(fullPath, "utf8");
  } catch (error) {
    throw new Error(
      `Missing research artifact ${relativePath}. Metrics are generated only from the frozen evaluation artifacts; copy the file into the build context instead of substituting values.`,
      { cause: error },
    );
  }
  try {
    return JSON.parse(source);
  } catch (error) {
    throw new Error(`Invalid research artifact ${relativePath}: ${error.message}`, {
      cause: error,
    });
  }
}

function required(value, label) {
  if (value === undefined || value === null) {
    throw new Error(`Missing primary research value: ${label}`);
  }
  return value;
}

function confidenceInterval(value, label) {
  const bounds = required(value, label);
  if (
    !Array.isArray(bounds) ||
    bounds.length !== 2 ||
    !bounds.every((bound) => typeof bound === "number" && Number.isFinite(bound)) ||
    bounds[0] > bounds[1]
  ) {
    throw new Error(`Invalid confidence interval for ${label}: ${JSON.stringify(bounds)}`);
  }
  return bounds;
}

function failProvenance(label, detail) {
  throw new Error(`Research provenance check failed (${label}): ${detail}`);
}

/**
 * Two solver records must come from separate evaluations: different solver
 * names, enough episodes to be a real evaluation, and measured latencies.
 * This rejects smoke runs and the old fabricated fallback, where BC and B4
 * shared one copied record.
 */
function assertSolverPair(label, first, second) {
  if (!first || !second) failProvenance(label, "one of the solver records is missing");
  if (!first.solver || !second.solver) failProvenance(label, "solver names are missing");
  if (first.solver === second.solver) {
    failProvenance(label, `both records report solver ${first.solver}`);
  }
  for (const record of [first, second]) {
    if (!Number.isInteger(record.n_episodes) || record.n_episodes < 30) {
      failProvenance(label, "sample size is below 30 episodes");
    }
    if (!Number.isFinite(record.latency_p95_ms) || record.latency_p95_ms <= 0) {
      failProvenance(label, "p95 latency is missing");
    }
  }
  if (first.latency_p95_ms === second.latency_p95_ms) {
    failProvenance(label, "p95 latency is identical in two different solvers");
  }
}

function assertFrozen(label, condition, detail) {
  if (!condition) failProvenance(label, detail);
}

const stage4 = readJson("results/analysis/stage4/metrics.json");
const hardMode = readJson("results/hard_mode/stage7/summary.json");
const russian = readJson("results/russian/stage8/summary.json");
const transfer = readJson("results/transfer/stage6/summary.json");

function solverMetric(metric) {
  return {
    n: metric?.n_episodes ?? null,
    wins: metric?.wins ?? null,
    losses: metric?.losses ?? null,
    winRate: metric?.win_rate ?? null,
    meanAttemptsOnWins: metric?.mean_attempts_on_wins ?? null,
    meanAttemptsPenalty: metric?.mean_attempts_with_failure_penalty ?? null,
    medianAttemptsPenalty: metric?.median_attempts_with_failure_penalty ?? null,
    worstAttempts: metric?.worst_attempts ?? null,
    attemptDistribution: metric?.attempt_distribution ?? null,
    medianMs: metric?.latency_median_ms ?? null,
    p95Ms: metric?.latency_p95_ms ?? null,
    nDecisions: metric?.latency?.n_decisions ?? null,
  };
}

const bcTestRaw = stage4.solvers?.bc_test || {};
const b4TestRaw = stage4.solvers?.b4_test || {};
const ppoTestRaw = stage4.solvers?.ppo_test || {};

const bcTest = {
  ...solverMetric(bcTestRaw),
  solver: bcTestRaw.solver,
  nDecisions: bcTestRaw.latency?.n_decisions ?? null,
  winRateCi95: bcTestRaw.win_rate_ci95 ?? null,
};
const b4Test = {
  ...solverMetric(b4TestRaw),
  solver: b4TestRaw.solver,
  nDecisions: b4TestRaw.latency?.n_decisions ?? null,
  winRateCi95: b4TestRaw.win_rate_ci95 ?? null,
};
const ppoTest = {
  ...solverMetric(ppoTestRaw),
  solver: ppoTestRaw.solver,
  nDecisions: ppoTestRaw.latency?.n_decisions ?? null,
  winRateCi95: ppoTestRaw.win_rate_ci95 ?? null,
};

const pairedRaw = stage4.paired?.bc_vs_b4_test || {};
const divergenceRaw = stage4.paired?.bc_divergence_test || {};
const ppoPairedRaw = stage4.paired?.ppo_vs_bc_test || {};
const trainingRaw = stage4.bc_training || {};
const dataset = trainingRaw.dataset || {};
const validationDataset = trainingRaw.validation_dataset || {};
const bestEpochRow = (trainingRaw.history || []).find((row) => row.epoch === trainingRaw.best_epoch) || {};

function variantBy(mode, solver) {
  const found = hardMode.variants?.find((item) => item.mode === mode && item.solver === solver);
  return found || {};
}

const hardBc = variantBy("hard", "bc_candidate_scorer");
const hardB4 = variantBy("hard", "b4_entropy_candidate_tiebreak");

function russianVariant(solver) {
  const found = russian.variants?.find((item) => item.solver === solver);
  return found || {};
}

const russianBc = russianVariant("bc_candidate_scorer");
const russianB4 = russianVariant("b4_entropy_candidate_tiebreak");

function compactVariant(variant) {
  return {
    solver: variant.solver,
    ...solverMetric(variant.metrics),
  };
}

const transferZero = transfer.zero_shot || {};
// A renamed or missing label must stop the build instead of silently emptying
// the few-shot results.
const transferFew5 = required(
  (transfer.budgets || []).find((budget) => budget.label === "fewshot_5")?.metrics,
  "transfer few-shot (fewshot_5) metrics",
);
const transferDirect = transfer.direct_control?.metrics || {};
const transferB4 = transfer.b4_baseline?.metrics || {};

assertSolverPair("English test", bcTestRaw, b4TestRaw);
assertSolverPair(
  "Hard Mode",
  { solver: hardBc.solver, ...hardBc.metrics },
  { solver: hardB4.solver, ...hardB4.metrics },
);
assertSolverPair(
  "Russian test",
  { solver: russianBc.solver, ...russianBc.metrics },
  { solver: russianB4.solver, ...russianB4.metrics },
);
assertFrozen(
  "English test",
  Number.isInteger(stage4.config?.test_answers) && stage4.config.test_answers >= 100,
  "canonical test split is missing or too small",
);
assertFrozen(
  "BC training",
  Number.isInteger(dataset.n_samples) && dataset.n_samples >= 1000,
  "training set is missing or looks like a smoke run",
);
assertFrozen(
  "BC training",
  Number.isInteger(trainingRaw.parameters) && trainingRaw.parameters >= 10_000,
  "parameter count is missing or looks like a placeholder",
);
assertFrozen(
  "Paired comparison",
  !(
    pairedRaw.mean_paired_difference === 0 &&
    Array.isArray(pairedRaw.mean_paired_difference_ci95) &&
    pairedRaw.mean_paired_difference_ci95.every((value) => value === 0)
  ),
  "paired difference and its CI are all zero (fabricated fallback sentinel)",
);
assertFrozen(
  "Artifact stamp",
  !JSON.stringify(stage4.generated_at ?? "").toLowerCase().includes("fallback"),
  "stage4 artifact carries a fallback stamp",
);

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
      ci95: confidenceInterval(pairedRaw.mean_paired_difference_ci95, "paired.ci95"),
      bcBetter: required(pairedRaw.first_better_episodes, "paired.first_better_episodes"),
      tied: required(pairedRaw.tied_episodes, "paired.tied_episodes"),
      b4Better: required(pairedRaw.second_better_episodes, "paired.second_better_episodes"),
      includesZero:
        confidenceInterval(pairedRaw.mean_paired_difference_ci95, "paired.ci95")[0] <= 0 &&
        confidenceInterval(pairedRaw.mean_paired_difference_ci95, "paired.ci95")[1] >= 0,
    },
    pairedPpoMinusBc: {
      n: required(ppoPairedRaw.n_episodes, "ppo paired.n_episodes"),
      mean: required(ppoPairedRaw.mean_paired_difference, "ppo paired.mean"),
      ci95: confidenceInterval(ppoPairedRaw.mean_paired_difference_ci95, "ppo paired.ci95"),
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
      ci95: confidenceInterval(pairedRaw.mean_paired_difference_ci95, "chart paired.ci95"),
      includesZero:
        pairedRaw.mean_paired_difference_ci95[0] <= 0 &&
        pairedRaw.mean_paired_difference_ci95[1] >= 0,
    },
  },
};

const output = resolve(here, "..", "src", "data", "research-metrics.json");
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(metrics, null, 2)}\n`, "utf8");
console.log(`Wrote ${output}`);

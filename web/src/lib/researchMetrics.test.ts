import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { researchMetrics } from "./researchMetrics";

function readArtifact<T>(relativePath: string): T {
  return JSON.parse(readFileSync(resolve(process.cwd(), "..", relativePath), "utf8")) as T;
}

describe("researchMetrics", () => {
  it("matches the primary evaluation artifacts", () => {
    const stage4 = readArtifact<{
      solvers: Record<string, Record<string, unknown>>;
      paired: { bc_vs_b4_test: Record<string, unknown> };
      bc_training: { dataset: Record<string, number>; parameters: number };
    }>("results/analysis/stage4/metrics.json");
    const stage7 = readArtifact<{
      variants: Array<{ mode: string; solver: string; metrics: Record<string, number> }>;
    }>("results/hard_mode/stage7/summary.json");
    const stage8 = readArtifact<{
      variants: Array<{ solver: string; metrics: Record<string, number> }>;
    }>("results/russian/stage8/summary.json");

    const bc = researchMetrics.englishNormal.bc;
    const b4 = researchMetrics.englishNormal.b4;
    const ppo = researchMetrics.englishNormal.ppo;
    expect(bc.wins).toBe(stage4.solvers.bc_test.wins);
    expect(bc.n).toBe(stage4.solvers.bc_test.n_episodes);
    expect(bc.meanAttemptsPenalty).toBe(stage4.solvers.bc_test.mean_attempts_with_failure_penalty);
    expect(bc.p95Ms).toBe(stage4.solvers.bc_test.latency_p95_ms);
    expect(b4.wins).toBe(stage4.solvers.b4_test.wins);
    expect(b4.p95Ms).toBe(stage4.solvers.b4_test.latency_p95_ms);
    expect(ppo.wins).toBe(stage4.solvers.ppo_test.wins);
    expect(researchMetrics.englishNormal.pairedBcMinusB4.mean).toBe(
      stage4.paired.bc_vs_b4_test.mean_paired_difference,
    );
    expect(researchMetrics.englishNormal.pairedBcMinusB4.ci95).toEqual(
      stage4.paired.bc_vs_b4_test.mean_paired_difference_ci95,
    );

    const hardBc = stage7.variants.find(
      (variant) => variant.mode === "hard" && variant.solver === "bc_candidate_scorer",
    );
    expect(hardBc).toBeDefined();
    expect(researchMetrics.hardMode.bc.wins).toBe(hardBc?.metrics.wins);
    expect(researchMetrics.hardMode.bc.n).toBe(hardBc?.metrics.n_episodes);

    const russianBc = stage8.variants.find(
      (variant) => variant.solver === "bc_candidate_scorer",
    );
    expect(russianBc).toBeDefined();
    expect(researchMetrics.russian.bc.wins).toBe(russianBc?.metrics.wins);
    expect(researchMetrics.russian.bc.n).toBe(russianBc?.metrics.n_episodes);

    expect(researchMetrics.training.decisions).toBe(stage4.bc_training.dataset.n_samples);
    expect(researchMetrics.training.parameters).toBe(stage4.bc_training.parameters);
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
  });
});

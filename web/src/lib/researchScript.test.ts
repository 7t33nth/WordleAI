// @vitest-environment node
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const repo = resolve(__dirname, "..", "..", "..");
const artifacts = [
  "results/analysis/stage4/metrics.json",
  "results/hard_mode/stage7/summary.json",
  "results/russian/stage8/summary.json",
  "results/transfer/stage6/summary.json",
];
let temp = "";

function sandbox(): string {
  temp = mkdtempSync(join(tmpdir(), "research-metrics-"));
  mkdirSync(join(temp, "web", "scripts"), { recursive: true });
  cpSync(
    join(repo, "web", "scripts", "generate_research_metrics.mjs"),
    join(temp, "web", "scripts", "generate_research_metrics.mjs"),
  );
  for (const file of artifacts) {
    mkdirSync(join(temp, file, ".."), { recursive: true });
    cpSync(join(repo, file), join(temp, file));
  }
  return temp;
}

function run(dir: string): { ok: boolean; output: string } {
  try {
    execFileSync(
      "node",
      [join(dir, "web", "scripts", "generate_research_metrics.mjs")],
      {
        stdio: "pipe",
      },
    );
    return { ok: true, output: "" };
  } catch (error) {
    const failure = error as { stderr?: Buffer };
    return { ok: false, output: String(failure.stderr ?? "") };
  }
}

afterEach(() => {
  if (temp) rmSync(temp, { recursive: true, force: true });
  temp = "";
});

describe("research metrics generator", () => {
  it("builds from the frozen artifacts", () => {
    expect(run(sandbox()).ok).toBe(true);
  });

  it("fails loudly when the few-shot label is renamed", () => {
    const dir = sandbox();
    const file = join(dir, "results/transfer/stage6/summary.json");
    const summary = JSON.parse(readFileSync(file, "utf8"));
    for (const budget of summary.budgets) {
      if (budget.label === "fewshot_5") budget.label = "fewshot_five";
    }
    writeFileSync(file, JSON.stringify(summary));
    const result = run(dir);
    expect(result.ok).toBe(false);
    expect(result.output).toContain("fewshot_5");
  });

  it("rejects null confidence-interval bounds instead of reading them as zero", () => {
    const dir = sandbox();
    const file = join(dir, "results/analysis/stage4/metrics.json");
    const text = readFileSync(file, "utf8");
    const metrics = JSON.parse(text);
    let changed = false;
    const walk = (node: unknown): void => {
      if (!node || typeof node !== "object") return;
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        if (key === "mean_paired_difference_ci95" && Array.isArray(value)) {
          (node as Record<string, unknown>)[key] = [null, null];
          changed = true;
        } else walk(value);
      }
    };
    walk(metrics);
    expect(changed).toBe(true);
    writeFileSync(file, JSON.stringify(metrics));
    const result = run(dir);
    expect(result.ok).toBe(false);
    expect(result.output).toMatch(/confidence interval|ci95/i);
  });
});

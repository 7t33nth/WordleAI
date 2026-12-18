import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import type { Locale } from "../types";
import { ResearchCharts } from "./ResearchCharts";

const mockApp = vi.hoisted(() => ({
  locale: "en" as Locale,
  t: (key: string, params?: Record<string, string | number>) =>
    translate(mockApp.locale, key as never, params),
}));

vi.mock("../context/AppContext", () => ({
  useApp: () => mockApp,
}));

interface Stage4Artifact {
  config: { name: string; test_answers: number; split_seed: number };
  solvers: Record<
    string,
    {
      n_episodes: number;
      mean_attempts_with_failure_penalty: number;
      attempt_distribution: Record<string, number>;
      latency_p95_ms: number;
      latency: { n_decisions: number };
    }
  >;
  paired: {
    bc_vs_b4_test: {
      n_episodes: number;
      mean_paired_difference: number;
      mean_paired_difference_ci95: [number, number];
    };
  };
}

const artifact = JSON.parse(
  readFileSync(resolve(process.cwd(), "..", "results/analysis/stage4/metrics.json"), "utf8"),
) as Stage4Artifact;

function setLocale(locale: Locale) {
  mockApp.locale = locale;
  mockApp.t = (key, params) => translate(locale, key as never, params);
}

describe("ResearchCharts", () => {
  it("renders all four artifact-backed charts with metadata", () => {
    setLocale("en");
    render(<ResearchCharts />);

    expect(screen.getByTestId("experiment-charts-container")).toBeInTheDocument();
    const mean = screen.getByTestId("chart-mean-attempts");
    const dist = screen.getByTestId("chart-attempt-distribution");
    const latency = screen.getByTestId("chart-latency");
    const paired = screen.getByTestId("chart-paired-difference");
    for (const card of [mean, dist, latency, paired]) {
      expect(card).toBeInTheDocument();
      expect(within(card).getByText("What we measure")).toBeInTheDocument();
      expect(within(card).getByText("Units")).toBeInTheDocument();
      expect(within(card).getByText("Game mode")).toBeInTheDocument();
      expect(within(card).getByText("Number of games")).toBeInTheDocument();
      expect(within(card).getByText("Compared with")).toBeInTheDocument();
      expect(within(card).getByText("Where the data comes from")).toBeInTheDocument();
      expect(
        within(card).getByText("results/analysis/stage4/metrics.json"),
      ).toBeInTheDocument();
    }
  });

  it("matches mean attempts, distributions, latency and paired values to stage-4 artifact", () => {
    setLocale("en");
    render(<ResearchCharts />);

    const mean = screen.getByTestId("chart-mean-attempts");
    const bc = artifact.solvers.bc_test;
    const b4 = artifact.solvers.b4_test;
    const ppo = artifact.solvers.ppo_test;
    const meanRows = mean.querySelectorAll<HTMLElement>("[data-solver]");
    expect(meanRows).toHaveLength(3);
    expect(Number(meanRows[0].dataset.value)).toBe(bc.mean_attempts_with_failure_penalty);
    expect(Number(meanRows[1].dataset.value)).toBe(b4.mean_attempts_with_failure_penalty);
    expect(Number(meanRows[2].dataset.value)).toBe(ppo.mean_attempts_with_failure_penalty);

    const dist = screen.getByTestId("chart-attempt-distribution");
    for (const [attempt, count] of Object.entries(bc.attempt_distribution)) {
      const group = dist.querySelector<HTMLElement>(`[data-attempt="${attempt}"]`);
      expect(group).not.toBeNull();
      const bcCount = group!.querySelector<HTMLElement>('[data-series="bc"]');
      const b4Count = group!.querySelector<HTMLElement>('[data-series="b4"]');
      expect(Number(bcCount?.dataset.count)).toBe(count);
      expect(Number(b4Count?.dataset.count)).toBe(b4.attempt_distribution[attempt]);
    }

    const latency = screen.getByTestId("chart-latency");
    const latencyRows = latency.querySelectorAll<HTMLElement>("[data-p95-ms]");
    expect(latencyRows).toHaveLength(3);
    expect(Number(latencyRows[0].dataset.p95Ms)).toBe(bc.latency_p95_ms);
    expect(Number(latencyRows[1].dataset.p95Ms)).toBe(b4.latency_p95_ms);
    expect(Number(latencyRows[2].dataset.p95Ms)).toBe(ppo.latency_p95_ms);
    expect(latency.querySelector("[data-scale='log']")).not.toBeNull();
    expect(within(latency).getByText(/Logarithmic scale, ms/i)).toBeInTheDocument();
    expect(within(latency).getByText("milliseconds (ms)")).toBeInTheDocument();
    expect(
      within(latency)
        .getAllByText(/^(1|10|100|1,000)$/)
        .map((node) => node.textContent),
    ).toEqual(["1", "10", "100", "1,000"]);

    const paired = screen.getByTestId("chart-paired-difference");
    const plot = paired.querySelector<HTMLElement>(".lab-ci-plot")!;
    expect(Number(plot.dataset.mean)).toBe(
      artifact.paired.bc_vs_b4_test.mean_paired_difference,
    );
    expect(Number(plot.dataset.ciLow)).toBe(
      artifact.paired.bc_vs_b4_test.mean_paired_difference_ci95[0],
    );
    expect(Number(plot.dataset.ciHigh)).toBe(
      artifact.paired.bc_vs_b4_test.mean_paired_difference_ci95[1],
    );
    const zeroLine = within(paired).getByTestId("paired-zero-line");
    expect(zeroLine).toBeVisible();
    expect(zeroLine).toHaveStyle({ left: "50%" });
    expect(within(paired).getByText(/includes zero/i)).toBeInTheDocument();
    expect(within(paired).getByText(/cannot say one is better/i)).toBeInTheDocument();
  });

  it("localizes labels, units and aria names without losing values", () => {
    setLocale("ru");
    render(<ResearchCharts />);

    expect(screen.getByText(/Сколько попыток нужно в среднем/)).toBeInTheDocument();
    expect(screen.getByText(/За сколько попыток заканчиваются партии/)).toBeInTheDocument();
    expect(screen.getByText(/Как быстро делается ход/)).toBeInTheDocument();
    expect(screen.getByText(/Разница между нейросетью и B4 в одной и той же партии/)).toBeInTheDocument();
    expect(screen.getByText("миллисекунды (мс)")).toBeInTheDocument();
    expect(screen.getByText("попытки (разница)")).toBeInTheDocument();
    expect(screen.getByText(/Логарифмическая шкала, мс/)).toBeInTheDocument();
    expect(screen.getByText(/включает ноль/)).toBeInTheDocument();
    expect(screen.getByText("1 000")).toBeInTheDocument();

    const meanImg = within(screen.getByTestId("chart-mean-attempts")).getByRole("img");
    expect(meanImg).toHaveAccessibleName(/Столбчатая диаграмма среднего числа попыток/);
    expect(meanImg.getAttribute("aria-label")).toContain("3,497");
    const latencyImg = within(screen.getByTestId("chart-latency")).getByRole("img");
    expect(latencyImg).toHaveAttribute("data-scale", "log");
    expect(latencyImg).toHaveAccessibleName(/логарифмической шкале/);
  });
});

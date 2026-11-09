"""Benchmark reporting: tables, JSON/CSV artifacts and required plots."""

from __future__ import annotations

import csv
import json
from collections.abc import Iterable, Sequence
from datetime import UTC, datetime
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

from .confidence import bootstrap_mean_ci, wilson_interval
from .metrics import compute_group_metrics, mean_candidates_by_step
from .protocol import BenchmarkResult

SOLVER_COLORS = (
    "#4C72B0",
    "#DD8452",
    "#55A868",
    "#C44E52",
    "#8172B3",
    "#937860",
    "#DA8BC3",
    "#8C8C8C",
)


def _validate_results(results: Sequence[BenchmarkResult]) -> None:
    if not results:
        raise ValueError("No benchmark results to report")
    first = results[0]
    for result in results[1:]:
        if result.config_fingerprint != first.config_fingerprint:
            raise ValueError("Results come from different game configurations")
        if result.split_name != first.split_name:
            raise ValueError("Results use different answer splits")
        if result.answers != first.answers:
            raise ValueError("Results were evaluated on different answer sets")
        if result.max_attempts != first.max_attempts:
            raise ValueError("Results use different max_attempts values")
        if result.n_answers != first.n_answers:
            raise ValueError("Results use different answer dictionary sizes")


def _group_by_solver(
    results: Sequence[BenchmarkResult],
) -> dict[str, list[BenchmarkResult]]:
    grouped: dict[str, list[BenchmarkResult]] = {}
    for result in results:
        grouped.setdefault(result.solver_name, []).append(result)
    return grouped


def _write_episodes_csv(results: Sequence[BenchmarkResult], path: Path) -> None:
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(
            [
                "solver",
                "seed",
                "answer",
                "solved",
                "attempts",
                "status",
                "guesses",
                "patterns",
                "candidates_after",
                "decision_latencies_ms",
            ]
        )
        for result in results:
            for episode in result.episodes:
                writer.writerow(
                    [
                        result.solver_name,
                        result.seed,
                        episode.answer,
                        int(episode.solved),
                        episode.attempts,
                        episode.status,
                        " ".join(episode.guesses),
                        " ".join(episode.patterns),
                        " ".join(str(value) for value in episode.candidates_after),
                        " ".join(
                            f"{latency * 1000.0:.3f}" for latency in episode.decision_latencies_s
                        ),
                    ]
                )


def _plot_attempt_distribution(
    grouped: dict[str, list[BenchmarkResult]],
    path: Path,
    max_attempts: int,
) -> None:
    categories = [str(attempt) for attempt in range(1, max_attempts + 1)] + ["failed"]
    n_solvers = len(grouped)
    width = 0.8 / max(n_solvers, 1)
    positions = np.arange(len(categories))

    fig, axis = plt.subplots(figsize=(max(8.0, 2.0 + 1.4 * len(categories)), 5.0))
    for index, (solver, runs) in enumerate(grouped.items()):
        episodes = [episode for run in runs for episode in run.episodes]
        total = len(episodes)
        counts = [0] * len(categories)
        for episode in episodes:
            position = episode.attempts - 1 if episode.solved else len(categories) - 1
            counts[position] += 1
        proportions = [count / total for count in counts]
        axis.bar(
            positions + (index - (n_solvers - 1) / 2) * width,
            proportions,
            width=width,
            label=solver,
            color=SOLVER_COLORS[index % len(SOLVER_COLORS)],
        )
    axis.set_xticks(positions)
    axis.set_xticklabels(categories)
    axis.set_xlabel("Attempts (failed = not solved)")
    axis.set_ylabel("Share of episodes")
    axis.set_title("Attempt distribution")
    axis.legend()
    axis.grid(axis="y", alpha=0.25)
    fig.tight_layout()
    fig.savefig(path, dpi=150)
    plt.close(fig)


def _plot_win_rate(
    grouped: dict[str, list[BenchmarkResult]],
    path: Path,
) -> None:
    names: list[str] = []
    rates: list[float] = []
    errors_low: list[float] = []
    errors_high: list[float] = []

    for solver, runs in grouped.items():
        metrics = compute_group_metrics(runs)
        lower, upper = wilson_interval(metrics.wins, metrics.n_episodes)
        names.append(solver)
        rates.append(metrics.win_rate)
        errors_low.append(max(0.0, metrics.win_rate - lower))
        errors_high.append(max(0.0, upper - metrics.win_rate))

    positions = np.arange(len(names))
    fig, axis = plt.subplots(figsize=(max(7.0, 1.5 * len(names)), 4.8))
    axis.bar(
        positions,
        rates,
        color=[SOLVER_COLORS[i % len(SOLVER_COLORS)] for i in range(len(names))],
        width=0.6,
    )
    axis.errorbar(
        positions,
        rates,
        yerr=[errors_low, errors_high],
        fmt="none",
        ecolor="black",
        capsize=5,
        linewidth=1.2,
    )
    axis.set_xticks(positions)
    axis.set_xticklabels(names, rotation=15, ha="right")
    axis.set_ylim(0.0, 1.02)
    axis.set_ylabel("Win rate")
    axis.set_title("Win rate with 95% Wilson intervals")
    axis.grid(axis="y", alpha=0.25)
    fig.tight_layout()
    fig.savefig(path, dpi=150)
    plt.close(fig)


def _plot_mean_attempts(
    grouped: dict[str, list[BenchmarkResult]],
    path: Path,
) -> None:
    names = list(grouped)
    positions = np.arange(len(names))
    width = 0.36
    on_wins = []
    with_penalty = []
    for solver in names:
        metrics = compute_group_metrics(grouped[solver])
        on_wins.append(metrics.mean_attempts_on_wins if metrics.mean_attempts_on_wins else np.nan)
        with_penalty.append(metrics.mean_attempts_with_failure_penalty)

    fig, axis = plt.subplots(figsize=(max(7.0, 1.5 * len(names)), 4.8))
    axis.bar(positions - width / 2, on_wins, width=width, label="Mean attempts on wins")
    axis.bar(
        positions + width / 2,
        with_penalty,
        width=width,
        label="Mean attempts with failure penalty (K+1)",
    )
    axis.set_xticks(positions)
    axis.set_xticklabels(names, rotation=15, ha="right")
    axis.set_ylabel("Attempts")
    axis.set_title("Mean attempts: wins versus failure-penalized")
    axis.legend()
    axis.grid(axis="y", alpha=0.25)
    fig.tight_layout()
    fig.savefig(path, dpi=150)
    plt.close(fig)


def _plot_candidates_remaining(
    grouped: dict[str, list[BenchmarkResult]],
    path: Path,
    n_initial: int,
    max_attempts: int,
) -> None:
    fig, axis = plt.subplots(figsize=(8.0, 5.0))
    for index, (solver, runs) in enumerate(grouped.items()):
        episodes = [episode for run in runs for episode in run.episodes]
        means = mean_candidates_by_step(
            episodes,
            n_initial=n_initial,
            max_attempts=max_attempts,
        )
        axis.plot(
            range(len(means)),
            means,
            marker="o",
            label=solver,
            color=SOLVER_COLORS[index % len(SOLVER_COLORS)],
        )
    axis.set_yscale("log")
    axis.set_xlabel("Step (0 = before first guess)")
    axis.set_ylabel("Mean remaining candidates (log scale)")
    axis.set_title("Candidate set reduction")
    axis.grid(alpha=0.25)
    axis.legend()
    fig.tight_layout()
    fig.savefig(path, dpi=150)
    plt.close(fig)


def _format_metric(value: float | None, digits: int = 3) -> str:
    if value is None or (isinstance(value, float) and np.isnan(value)):
        return "n/a"
    return f"{value:.{digits}f}"


def generate_report(
    results: Iterable[BenchmarkResult],
    output_dir: str | Path,
    *,
    title: str | None = None,
) -> Path:
    """Write JSON/CSV metrics, a Markdown summary and four plots."""
    result_list = list(results)
    _validate_results(result_list)
    grouped = _group_by_solver(result_list)
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)

    first = result_list[0]
    generated_at = datetime.now(UTC).isoformat()
    report_title = title or f"Baseline report: {first.config_name}"

    solver_payloads: list[dict] = []
    summary_rows: list[str] = []
    for solver, runs in grouped.items():
        metrics = compute_group_metrics(runs)
        ci_low, ci_high = wilson_interval(metrics.wins, metrics.n_episodes)
        penalty_values = [
            episode.attempts if episode.solved else first.max_attempts + 1
            for run in runs
            for episode in run.episodes
        ]
        penalty_estimate, penalty_low, penalty_high = bootstrap_mean_ci(penalty_values)
        solver_payloads.append(
            {
                "solver": solver,
                "aggregate": metrics.to_dict(),
                "win_rate_ci95": [ci_low, ci_high],
                "mean_attempts_penalty_ci95": [penalty_low, penalty_high],
                "mean_attempts_penalty_estimate": penalty_estimate,
                "runs": [
                    {
                        "seed": run.seed,
                        "metrics": compute_group_metrics([run]).to_dict(),
                        "duration_s": run.duration_s,
                        "generated_at": run.generated_at,
                    }
                    for run in runs
                ],
            }
        )
        summary_rows.append(
            "| {solver} | {episodes} | {win_rate} ({low:.1%}-{high:.1%}) | "
            "{on_wins} | {penalty} | {median} | {worst} | {latency} | {p95} |".format(
                solver=solver,
                episodes=metrics.n_episodes,
                win_rate=f"{metrics.win_rate:.1%}",
                low=ci_low,
                high=ci_high,
                on_wins=_format_metric(metrics.mean_attempts_on_wins),
                penalty=_format_metric(metrics.mean_attempts_with_failure_penalty),
                median=_format_metric(metrics.median_attempts_with_failure_penalty, 1),
                worst=metrics.worst_attempts,
                latency=_format_metric(metrics.latency_median_ms, 2),
                p95=_format_metric(metrics.latency_p95_ms, 2),
            )
        )

    payload = {
        "schema": "wordle-ai/report-v1",
        "generated_at": generated_at,
        "title": report_title,
        "config": {
            "name": first.config_name,
            "fingerprint": first.config_fingerprint,
            "dataset_version": first.dataset_version,
            "language_id": first.language_id,
            "word_length": first.word_length,
            "max_attempts": first.max_attempts,
            "mode": first.mode,
        },
        "split": {
            "name": first.split_name,
            "n_answers": len(first.answers),
            "seeds": sorted({run.seed for run in result_list}),
        },
        "solvers": solver_payloads,
        "notes": [
            "Mean attempts on wins excludes losses.",
            "Failure-penalized attempts encode a loss as max_attempts + 1.",
            "Latency covers decision time only, not game bookkeeping.",
            "Win-rate intervals are 95% Wilson intervals.",
            "Mean-attempt intervals are 95% bootstrap percentile intervals.",
        ],
    }
    (output / "metrics.json").write_text(
        json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    _write_episodes_csv(result_list, output / "episodes.csv")
    _plot_attempt_distribution(grouped, output / "attempts_distribution.png", first.max_attempts)
    _plot_win_rate(grouped, output / "win_rate_ci.png")
    _plot_mean_attempts(grouped, output / "mean_attempts.png")
    _plot_candidates_remaining(
        grouped,
        output / "candidates_remaining.png",
        n_initial=first.n_answers,
        max_attempts=first.max_attempts,
    )

    summary = [
        f"# {report_title}",
        "",
        f"Generated: {generated_at}",
        "",
        "## Configuration",
        "",
        f"* Game: `{first.config_name}`",
        f"* Dataset version: `{first.dataset_version}`",
        f"* Language: `{first.language_id}`",
        f"* Word length: {first.word_length}",
        f"* Mode: `{first.mode}`",
        f"* Max attempts: {first.max_attempts}",
        f"* Split: `{first.split_name}` ({len(first.answers)} answers)",
        f"* Seeds: {sorted({run.seed for run in result_list})}",
        "",
        "## Metrics",
        "",
        "| Solver | Episodes | Win rate (95% CI) | Mean attempts on wins | Mean attempts (failure penalty) | Median attempts | Worst attempts | Median decision ms | p95 decision ms |",
        "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
        *summary_rows,
        "",
        "## Notes",
        "",
        "* Win rate counts only games solved within the attempt limit.",
        "* Mean attempts on wins excludes losses; it is always reported with win rate.",
        "* Failure penalty encodes a loss as `max_attempts + 1`.",
        "* Latency and throughput cover solver decisions and game bookkeeping; cold-start matrix construction is excluded.",
        "* Win-rate intervals are 95% Wilson intervals; mean-attempt intervals use bootstrap resampling.",
        "* This report is generated from reproducible benchmark JSON, not typed manually.",
        "",
    ]
    summary_path = output / "summary.md"
    summary_path.write_text("\n".join(summary), encoding="utf-8")
    return summary_path

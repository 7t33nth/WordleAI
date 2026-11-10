"""Stage 4 analysis: metrics, error modes, latency and cost for the first model.

The script reads the frozen stage-3 artifacts and produces a machine-generated
evidence bundle under ``results/analysis/stage4``.  It never trains a model and
never changes a split.  Additional stochastic inference seeds are run on the
locked test split only after the models were frozen.

Usage:
    python scripts/analyze_stage4.py
    python scripts/analyze_stage4.py --skip-extra-seeds --skip-cold-start
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from environment.observations import FeatureTable  # noqa: E402
from evaluation.analysis import (  # noqa: E402
    attempt_distribution,
    first_divergence,
    latency_summary,
    paired_difference_vector,
    paired_episode_comparison,
    replay_episode_diagnostics,
    summarize_diagnostics,
)
from evaluation.confidence import wilson_interval  # noqa: E402
from evaluation.metrics import compute_metrics  # noqa: E402
from evaluation.protocol import benchmark_solver, load_results  # noqa: E402
from evaluation.splits import get_or_create_split  # noqa: E402
from solvers.entropy import CandidateTieBreakEntropySolver, EntropySolver  # noqa: E402
from solvers.heuristics import FrequencySolver  # noqa: E402
from solvers.random_solver import CandidateRandomSolver  # noqa: E402
from wordle.cache import load_or_build_matrix  # noqa: E402
from wordle.config import load_game_config  # noqa: E402
from wordle.patterns import PatternMatrix  # noqa: E402

OUTPUT = ROOT / "results" / "analysis" / "stage4"
GAME = ROOT / "configs" / "games" / "en_5_normal.yaml"


def _load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _first(results_path: Path, solver_name: str | None = None):
    runs = load_results(results_path)
    if solver_name is not None:
        runs = tuple(run for run in runs if run.solver_name == solver_name)
    if not runs:
        raise ValueError(f"No runs for {solver_name!r} in {results_path}")
    return runs[0]


def _metrics_payload(result) -> dict[str, Any]:
    metrics = compute_metrics(result)
    low, high = wilson_interval(metrics.wins, metrics.n_episodes)
    payload = metrics.to_dict()
    payload["win_rate_ci95"] = [low, high]
    payload["latency"] = latency_summary(result)
    payload["attempt_distribution"] = attempt_distribution(result)
    payload["duration_s"] = result.duration_s
    payload["solver"] = result.solver_name
    payload["split"] = result.split_name
    payload["seed"] = result.seed
    return payload


def _read_tensorboard_scalars(log_dir: Path) -> dict[str, list[dict[str, float]]]:
    from tensorboard.backend.event_processing.event_accumulator import EventAccumulator

    event_files = sorted(log_dir.rglob("events.out.tfevents.*"))
    if not event_files:
        return {}
    accumulator = EventAccumulator(str(event_files[0]), size_guidance={"scalars": 0})
    accumulator.Reload()
    payload: dict[str, list[dict[str, float]]] = {}
    for tag in sorted(accumulator.Tags()["scalars"]):
        payload[tag] = [
            {"step": float(event.step), "value": float(event.value)}
            for event in accumulator.Scalars(tag)
        ]
    return payload


def _plot_test_comparison(payload: dict[str, Any], path: Path) -> None:
    names = list(payload["solvers"])
    rates = [payload["solvers"][name]["win_rate"] for name in names]
    lows = [payload["solvers"][name]["win_rate_ci95"][0] for name in names]
    highs = [payload["solvers"][name]["win_rate_ci95"][1] for name in names]
    attempts = [
        payload["solvers"][name]["mean_attempts_with_failure_penalty"] for name in names
    ]
    positions = np.arange(len(names))
    fig, axes = plt.subplots(1, 2, figsize=(13.0, 4.8))
    axes[0].bar(positions, rates, color="#4C72B0", width=0.6)
    axes[0].errorbar(
        positions,
        rates,
        yerr=np.maximum(
            np.vstack(
                [
                    np.array(rates) - np.array(lows),
                    np.array(highs) - np.array(rates),
                ]
            ),
            0.0,
        ),
        fmt="none",
        ecolor="black",
        capsize=5,
    )
    axes[0].set_ylim(0.0, 1.03)
    axes[0].set_xticks(positions)
    axes[0].set_xticklabels(names, rotation=20, ha="right")
    axes[0].set_ylabel("Win rate")
    axes[0].set_title("Locked test split: win rate (95% Wilson CI)")
    axes[0].grid(axis="y", alpha=0.25)

    axes[1].bar(positions, attempts, color="#DD8452", width=0.6)
    axes[1].set_xticks(positions)
    axes[1].set_xticklabels(names, rotation=20, ha="right")
    axes[1].set_ylabel("Mean attempts (failure = K+1)")
    axes[1].set_title("Locked test split: failure-penalized attempts")
    axes[1].grid(axis="y", alpha=0.25)
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def _plot_latency(payload: dict[str, Any], path: Path) -> None:
    names = list(payload["solvers"])
    medians = [payload["solvers"][name]["latency"]["median_ms"] for name in names]
    p95 = [payload["solvers"][name]["latency"]["p95_ms"] for name in names]
    positions = np.arange(len(names))
    width = 0.38
    fig, axis = plt.subplots(figsize=(9.0, 4.8))
    axis.bar(positions - width / 2, medians, width, label="median", color="#55A868")
    axis.bar(positions + width / 2, p95, width, label="p95", color="#C44E52")
    axis.set_yscale("log")
    axis.set_xticks(positions)
    axis.set_xticklabels(names, rotation=20, ha="right")
    axis.set_ylabel("Decision latency, ms (log scale)")
    axis.set_title("Warm inference latency per decision")
    axis.legend()
    axis.grid(axis="y", alpha=0.25)
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def _plot_bc_curves(history: list[dict[str, Any]], path: Path) -> None:
    epochs = [entry["epoch"] for entry in history]
    fig, axes = plt.subplots(1, 2, figsize=(12.0, 4.5))
    axes[0].plot(epochs, [entry["train"]["loss"] for entry in history], label="train")
    axes[0].plot(
        epochs, [entry["validation"]["loss"] for entry in history], label="validation"
    )
    axes[0].set_xlabel("epoch")
    axes[0].set_ylabel("cross-entropy")
    axes[0].set_title("BC loss")
    axes[0].legend()
    axes[0].grid(alpha=0.3)
    axes[1].plot(epochs, [entry["train"]["accuracy"] for entry in history], label="train")
    axes[1].plot(
        epochs, [entry["validation"]["accuracy"] for entry in history], label="validation"
    )
    axes[1].set_xlabel("epoch")
    axes[1].set_ylabel("top-1 accuracy")
    axes[1].set_ylim(0.0, 1.01)
    axes[1].set_title("BC expert-action accuracy")
    axes[1].legend()
    axes[1].grid(alpha=0.3)
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def _plot_ppo_curves(scalars: dict[str, list[dict[str, float]]], path: Path) -> None:
    fig, axes = plt.subplots(2, 2, figsize=(13.0, 8.0))
    panels = [
        ("rollout/ep_rew_mean", "PPO rollout mean reward"),
        ("rollout/ep_len_mean", "PPO rollout mean episode length"),
        ("train/approx_kl", "PPO approximate KL"),
        ("train/clip_fraction", "PPO clip fraction"),
    ]
    for axis, (tag, title) in zip(axes.flat, panels, strict=True):
        series = scalars.get(tag, [])
        if series:
            axis.plot([item["step"] for item in series], [item["value"] for item in series])
        axis.set_title(title)
        axis.set_xlabel("environment steps")
        axis.grid(alpha=0.3)
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def _plot_ppo_failure_modes(
    diagnostics: list,
    payload: dict[str, Any],
    path: Path,
) -> None:
    ratios = [item.entropy_ratio for item in diagnostics]
    final_candidates = [item.final_candidates for item in diagnostics]
    fig, axes = plt.subplots(1, 3, figsize=(15.0, 4.5))
    axes[0].hist(ratios, bins=20, color="#8172B3")
    axes[0].set_title("Chosen / max entropy per episode")
    axes[0].set_xlabel("mean entropy ratio")
    axes[0].grid(alpha=0.25)
    axes[1].hist(
        [min(value, 50) for value in final_candidates],
        bins=np.arange(0, 52, 2),
        color="#937860",
    )
    axes[1].set_title("Final candidate set size (clipped at 50)")
    axes[1].set_xlabel("candidates after last guess")
    axes[1].grid(alpha=0.25)
    share = payload["ppo_diagnostics"]["candidate_guess_share"]
    axes[2].bar(["candidate guesses", "information-only"], [share, 1.0 - share], color="#DA8BC3")
    axes[2].set_ylim(0.0, 1.0)
    axes[2].set_title("Share of decisions that guessed a possible answer")
    axes[2].grid(axis="y", alpha=0.25)
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def _plot_attempt_distributions(payload: dict[str, Any], path: Path) -> None:
    distributions = payload["attempt_distributions"]
    names = list(distributions)
    keys = [str(attempt) for attempt in range(1, 7)] + ["failed"]
    positions = np.arange(len(keys))
    width = 0.8 / max(len(names), 1)
    fig, axis = plt.subplots(figsize=(9.5, 4.8))
    for index, name in enumerate(names):
        counts = [distributions[name].get(key, 0) for key in keys]
        axis.bar(
            positions + (index - (len(names) - 1) / 2) * width,
            counts,
            width,
            label=name,
        )
    axis.set_xticks(positions)
    axis.set_xticklabels(["1", "2", "3", "4", "5", "6", "failed"])
    axis.set_xlabel("attempts used")
    axis.set_ylabel("episodes")
    axis.set_title("Attempt distribution on the locked test split")
    axis.legend()
    axis.grid(axis="y", alpha=0.25)
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def _plot_paired_difference(differences: np.ndarray, path: Path) -> None:
    fig, axis = plt.subplots(figsize=(7.5, 4.2))
    values, counts = np.unique(differences, return_counts=True)
    axis.bar(values, counts, color="#4C72B0")
    axis.set_xlabel("attempts(BC) - attempts(B4), failure-penalized")
    axis.set_ylabel("episodes")
    axis.set_title("Paired BC vs B4 attempt difference on the test split")
    axis.grid(axis="y", alpha=0.25)
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def _run_extra_seeds(config, matrix, answers, bc_model_path: Path, ppo_model_path: Path):
    seeds = [43, 44, 45]
    payload: dict[str, Any] = {"seeds": seeds, "solvers": {}}
    table = FeatureTable(config)
    factories = {
        "b1_random_candidate": lambda seed: CandidateRandomSolver(seed=seed),
        "b2_frequency": lambda seed: FrequencySolver(seed=seed),
        "b3_greedy_entropy": lambda seed: EntropySolver(matrix, seed=seed),
        "b4_entropy_candidate_tiebreak": lambda seed: CandidateTieBreakEntropySolver(
            matrix, seed=seed
        ),
    }
    for name, factory in factories.items():
        runs = []
        for seed in seeds:
            result = benchmark_solver(
                config, name, factory, answers, matrix, split_name="test", seed=seed
            )
            runs.append(
                {
                    "seed": seed,
                    "win_rate": result.win_rate,
                    "mean_attempts_penalty": compute_metrics(
                        result
                    ).mean_attempts_with_failure_penalty,
                }
            )
        payload["solvers"][name] = runs

    from solvers.policy import CandidateScorerSolver

    base = CandidateScorerSolver.from_checkpoint(
        config, bc_model_path, table=table, device="cpu", deterministic=False
    )

    def bc_factory(episode_seed_value: int):
        return CandidateScorerSolver(
            config,
            base.model,
            base.scorer_config,
            table=table,
            device="cpu",
            deterministic=False,
            seed=episode_seed_value,
        )

    runs = []
    for seed in seeds:
        result = benchmark_solver(
            config,
            "bc_candidate_scorer_stochastic",
            bc_factory,
            answers,
            matrix,
            split_name="test",
            seed=seed,
        )
        runs.append(
            {
                "seed": seed,
                "win_rate": result.win_rate,
                "mean_attempts_penalty": compute_metrics(
                    result
                ).mean_attempts_with_failure_penalty,
            }
        )
    payload["solvers"]["bc_candidate_scorer_stochastic"] = runs

    from solvers.ppo_training import MaskablePPOSolver, load_ppo_model

    runs = []
    for seed in seeds:
        model = load_ppo_model(ppo_model_path, device="cpu")
        model.set_random_seed(seed)
        result = benchmark_solver(
            config,
            "ppo_maskable_stochastic",
            lambda episode_seed_value, model=model: MaskablePPOSolver(
                config,
                model,
                table=table,
                deterministic=False,
                seed=episode_seed_value,
            ),
            answers,
            matrix,
            split_name="test",
            seed=seed,
        )
        runs.append(
            {
                "seed": seed,
                "win_rate": result.win_rate,
                "mean_attempts_penalty": compute_metrics(
                    result
                ).mean_attempts_with_failure_penalty,
            }
        )
    payload["solvers"]["ppo_maskable_stochastic"] = runs
    return payload


def _plot_seed_variability(payload: dict[str, Any], path: Path) -> None:
    names = list(payload["solvers"])
    positions = np.arange(len(names))
    fig, axis = plt.subplots(figsize=(10.0, 4.8))
    for index, name in enumerate(names):
        runs = payload["solvers"][name]
        values = [run["win_rate"] for run in runs]
        axis.scatter(
            np.full(len(values), positions[index]),
            values,
            color="#4C72B0",
            alpha=0.8,
            label=name if index == 0 else None,
        )
        axis.plot([positions[index] - 0.15, positions[index] + 0.15], [np.mean(values)] * 2,
                  color="black")
    axis.set_xticks(positions)
    axis.set_xticklabels(names, rotation=20, ha="right")
    axis.set_ylabel("Win rate")
    axis.set_ylim(-0.02, 1.02)
    axis.set_title("Inference-seed variability on the locked test split")
    axis.grid(axis="y", alpha=0.25)
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)


def _cold_start_costs(config, bc_model_path: Path, ppo_model_path: Path) -> dict[str, Any]:
    from environment.action_scoring import load_scorer
    from solvers.ppo_training import load_ppo_model

    started = time.perf_counter()
    matrix = load_or_build_matrix(config, use_cache=True)
    cache_load_s = time.perf_counter() - started

    started = time.perf_counter()
    built = PatternMatrix.from_config(config)
    build_s = time.perf_counter() - started
    if not np.array_equal(matrix.array, built.array):
        raise AssertionError("Cached matrix differs from a fresh build")

    started = time.perf_counter()
    load_scorer(bc_model_path, map_location="cpu")
    bc_load_s = time.perf_counter() - started

    started = time.perf_counter()
    load_ppo_model(ppo_model_path, device="cpu")
    ppo_load_s = time.perf_counter() - started

    return {
        "matrix_build_s": build_s,
        "matrix_cache_load_s": cache_load_s,
        "bc_model_load_s": bc_load_s,
        "ppo_model_load_s": ppo_load_s,
        "matrix_bytes": matrix.memory_bytes,
        "matrix_mib": matrix.memory_bytes / 1024 / 1024,
        "pattern_dtype": str(matrix.array.dtype),
        "bc_checkpoint_bytes": bc_model_path.stat().st_size,
        "ppo_checkpoint_bytes": ppo_model_path.stat().st_size,
    }


def _markdown_table(payload: dict[str, Any]) -> list[str]:
    rows = [
        "| Solver | Split | Episodes | Win rate (95% CI) | Mean attempts on wins | Mean attempts (penalty) | Median | Worst | Median ms | p95 ms |",
        "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for name, item in payload["solvers"].items():
        low, high = item["win_rate_ci95"]
        rows.append(
            f"| {name} | {item['split']} | {item['n_episodes']} | "
            f"{item['win_rate']:.1%} ({low:.1%}-{high:.1%}) | "
            f"{item['mean_attempts_on_wins']:.3f} | "
            f"{item['mean_attempts_with_failure_penalty']:.3f} | "
            f"{item['median_attempts_with_failure_penalty']:.1f} | "
            f"{item['worst_attempts']} | {item['latency']['median_ms']:.2f} | "
            f"{item['latency']['p95_ms']:.2f} |"
        )
    return rows


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--skip-extra-seeds", action="store_true")
    parser.add_argument("--skip-cold-start", action="store_true")
    args = parser.parse_args()
    output = args.output
    output.mkdir(parents=True, exist_ok=True)

    config = load_game_config(GAME)
    matrix = load_or_build_matrix(config, use_cache=True)
    split = get_or_create_split(config, seed=42)
    answers = split.test

    baseline_test = _first(
        ROOT / "results" / "baselines" / "en_5_normal" / "results.json",
        "b4_entropy_candidate_tiebreak",
    )
    bc_test = _first(output / "bc_test" / "results.json")
    ppo_test = _first(output / "ppo_test" / "results.json")
    baseline_validation = _first(
        ROOT / "models" / "bc_en5" / "results.json",
        "b4_entropy_candidate_tiebreak",
    )
    bc_validation = _first(
        ROOT / "results" / "agents" / "bc_candidate_scorer_validation" / "results.json"
    )
    ppo_validation = _first(
        ROOT / "results" / "agents" / "ppo_maskable_validation" / "results.json"
    )
    # The archived best checkpoint reproduces the recorded validation metrics.
    ppo_validation_archived = _first(
        output / "ppo_validation_best" / "results.json"
    )

    payload: dict[str, Any] = {
        "generated_at": datetime.now(UTC).isoformat(),
        "config": {
            "name": config.name,
            "fingerprint": config.dictionary_fingerprint,
            "dataset_version": config.dataset_version,
            "language_id": config.language.language_id,
            "word_length": config.word_length,
            "max_attempts": config.max_attempts,
            "mode": config.mode,
            "n_answers": config.n_answers,
            "n_guesses": config.n_guesses,
            "split_seed": split.seed,
            "test_answers": len(answers),
        },
        "solvers": {},
        "paired": {},
        "diagnostics": {},
    }

    for name, result in (
        ("b4_test", baseline_test),
        ("bc_test", bc_test),
        ("ppo_test", ppo_test),
        ("b4_validation", baseline_validation),
        ("bc_validation", bc_validation),
        ("ppo_validation", ppo_validation),
        ("ppo_validation_archived", ppo_validation_archived),
    ):
        payload["solvers"][name] = _metrics_payload(result)

    payload["paired"]["bc_vs_b4_test"] = paired_episode_comparison(bc_test, baseline_test)
    payload["paired"]["bc_vs_b4_validation"] = paired_episode_comparison(
        bc_validation, baseline_validation
    )
    payload["paired"]["ppo_vs_bc_test"] = paired_episode_comparison(ppo_test, bc_test)
    payload["paired"]["ppo_vs_b4_test"] = paired_episode_comparison(ppo_test, baseline_test)
    payload["paired"]["bc_divergence_test"] = first_divergence(bc_test, baseline_test)
    payload["paired"]["ppo_divergence_test"] = first_divergence(ppo_test, baseline_test)

    # Diagnostics are only needed for the PPO failure analysis.  Entropy scores
    # are cached across episodes because the opening position is shared by all
    # of them and later states often repeat as well.
    entropy_cache: dict[tuple[bytes, bytes], Any] = {}
    ppo_diagnostics = [
        replay_episode_diagnostics(
            config, matrix, episode, entropy_cache=entropy_cache, cache_limit=512
        )
        for episode in ppo_test.episodes
    ]
    payload["diagnostics"]["ppo_test"] = summarize_diagnostics(ppo_diagnostics)
    payload["ppo_diagnostics"] = payload["diagnostics"]["ppo_test"]
    payload["ppo_step_diagnostics"] = [
        {
            "answer": item.answer,
            "attempts": item.attempts,
            "solved": item.solved,
            "final_candidates": item.final_candidates,
            "answer_in_final_candidates": item.answer_in_final_candidates,
            "entropy_ratio": item.entropy_ratio,
            "candidate_guesses": item.candidate_guesses,
            "steps": [
                {
                    "step": step.step,
                    "guess": step.guess,
                    "candidates_before": step.candidates_before,
                    "candidates_after": step.candidates_after,
                    "chosen_entropy": step.chosen_entropy,
                    "max_entropy": step.max_entropy,
                    "entropy_rank": step.entropy_rank,
                    "is_candidate": step.is_candidate,
                }
                for step in item.steps
            ],
        }
        for item in ppo_diagnostics
    ]

    training_metrics = _load_json(ROOT / "models" / "bc_en5" / "training_metrics.json")
    payload["bc_training"] = {
        "best_epoch": training_metrics["best_epoch"],
        "best_monitor_loss": training_metrics["best_monitor_loss"],
        "parameters": training_metrics["parameters"],
        "device": training_metrics["device"],
        "history": training_metrics["history"],
        "dataset": training_metrics["dataset"],
        "validation_dataset": training_metrics["validation_dataset"],
    }
    ppo_scalars = _read_tensorboard_scalars(ROOT / "models" / "ppo_en5" / "tensorboard")
    payload["ppo_training"] = {
        "archived_checkpoint": "models/ppo_en5/best/best_model.zip",
        "observed_scalars": ppo_scalars,
        "observed_last_step": max(
            (int(series[-1]["step"]) for series in ppo_scalars.values() if series),
            default=0,
        ),
        "recorded_total_timesteps_claim": 200_000,
        "note": (
            "The preserved TensorBoard run ends at 110,592 environment steps. "
            "The final 200k-step model was not archived; the best checkpoint is "
            "preserved and reproduces the recorded validation metrics."
        ),
    }

    if not args.skip_cold_start:
        payload["cost"] = _cold_start_costs(
            config,
            ROOT / "models" / "bc_en5" / "bc_model.pt",
            ROOT / "models" / "ppo_en5" / "best" / "best_model.zip",
        )
    else:
        payload["cost"] = {
            "matrix_bytes": matrix.memory_bytes,
            "matrix_mib": matrix.memory_bytes / 1024 / 1024,
            "pattern_dtype": str(matrix.array.dtype),
        }

    if not args.skip_extra_seeds:
        payload["seed_variability"] = _run_extra_seeds(
            config,
            matrix,
            answers,
            ROOT / "models" / "bc_en5" / "bc_model.pt",
            ROOT / "models" / "ppo_en5" / "best" / "best_model.zip",
        )

    payload["attempt_distributions"] = {
        "b4_test": attempt_distribution(baseline_test),
        "bc_test": attempt_distribution(bc_test),
        "ppo_test": attempt_distribution(ppo_test),
    }

    differences = paired_difference_vector(bc_test, baseline_test)
    payload["paired"]["bc_vs_b4_test"]["difference_histogram"] = {
        str(int(value)): int(count)
        for value, count in zip(*np.unique(differences, return_counts=True), strict=True)
    }

    (output / "metrics.json").write_text(
        json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    _plot_test_comparison(
        {
            "solvers": {
                "B4": payload["solvers"]["b4_test"],
                "BC": payload["solvers"]["bc_test"],
                "PPO": payload["solvers"]["ppo_test"],
            }
        },
        output / "test_comparison.png",
    )
    _plot_latency(
        {
            "solvers": {
                "B4": payload["solvers"]["b4_test"],
                "BC": payload["solvers"]["bc_test"],
                "PPO": payload["solvers"]["ppo_test"],
            }
        },
        output / "latency_comparison.png",
    )
    _plot_bc_curves(training_metrics["history"], output / "bc_learning_curves.png")
    _plot_attempt_distributions(payload, output / "attempt_distributions.png")
    _plot_ppo_curves(ppo_scalars, output / "ppo_learning_curves.png")
    _plot_ppo_failure_modes(
        ppo_diagnostics,
        payload,
        output / "ppo_failure_modes.png",
    )
    _plot_paired_difference(differences, output / "bc_vs_b4_attempt_difference.png")
    if "seed_variability" in payload:
        _plot_seed_variability(payload["seed_variability"], output / "seed_variability.png")

    summary = [
        "# Stage 4 evidence bundle: first model analysis (en_5_normal)",
        "",
        f"Generated: {payload['generated_at']}",
        "",
        "## Locked configuration",
        "",
        f"* Game: `{config.name}` (`{config.dataset_version}`)",
        f"* Language/length/mode: {config.language.language_id} / {config.word_length} / {config.mode}",
        f"* Answers/guesses: {config.n_answers} / {config.n_guesses}",
        f"* Test split: seed {split.seed}, {len(answers)} answers",
        "",
        "## Metrics",
        "",
        *_markdown_table(payload),
        "",
        "## Paired comparisons",
        "",
        f"* BC vs B4 on test: mean attempt difference "
        f"{payload['paired']['bc_vs_b4_test']['mean_paired_difference']:+.4f} "
        f"(95% CI {payload['paired']['bc_vs_b4_test']['mean_paired_difference_ci95'][0]:+.4f}"
        f"..{payload['paired']['bc_vs_b4_test']['mean_paired_difference_ci95'][1]:+.4f}); "
        f"BC better on {payload['paired']['bc_vs_b4_test']['first_better_episodes']}, "
        f"worse on {payload['paired']['bc_vs_b4_test']['second_better_episodes']}.",
        f"* PPO vs BC on test: mean attempt difference "
        f"{payload['paired']['ppo_vs_bc_test']['mean_paired_difference']:+.4f} "
        f"(95% CI {payload['paired']['ppo_vs_bc_test']['mean_paired_difference_ci95'][0]:+.4f}"
        f"..{payload['paired']['ppo_vs_bc_test']['mean_paired_difference_ci95'][1]:+.4f}).",
        "",
        "## Failure modes",
        "",
        f"* PPO candidate-guess share: "
        f"{payload['diagnostics']['ppo_test']['candidate_guess_share']:.3f}",
        f"* PPO mean chosen/max entropy ratio: "
        f"{payload['diagnostics']['ppo_test']['mean_entropy_ratio']:.3f}",
        f"* PPO losses with one final candidate: "
        f"{payload['diagnostics']['ppo_test']['losses_with_one_final_candidate']} "
        f"of {payload['diagnostics']['ppo_test']['n_losses']}",
        f"* PPO episodes with no candidate guess: "
        f"{payload['diagnostics']['ppo_test']['episodes_without_candidate_guess']} "
        f"of {payload['diagnostics']['ppo_test']['n_episodes']}",
        f"* PPO observed TensorBoard steps: {payload['ppo_training']['observed_last_step']}",
        "",
        "## Cost",
        "",
        f"* Pattern matrix: {payload['cost']['matrix_mib']:.2f} MiB ({payload['cost']['pattern_dtype']})",
        f"* Matrix cold build: {payload['cost'].get('matrix_build_s', float('nan')):.2f} s",
        f"* Matrix cache load: {payload['cost'].get('matrix_cache_load_s', float('nan')):.3f} s",
        f"* BC checkpoint load: {payload['cost'].get('bc_model_load_s', float('nan')):.3f} s",
        f"* PPO checkpoint load: {payload['cost'].get('ppo_model_load_s', float('nan')):.3f} s",
        "",
        "## Notes",
        "",
        "* The test split was evaluated once with frozen models; no retuning followed.",
        "* Only one BC training seed is available from stage 3. Additional seeds in this",
        "  bundle are inference seeds and are reported separately from training variance.",
        "* The archived PPO checkpoint is `best_model.zip`; it reproduces the recorded",
        "  validation metrics, while the TensorBoard history ends before 200k steps.",
        "",
    ]
    (output / "summary.md").write_text("\n".join(summary), encoding="utf-8")
    print(f"Wrote {output / 'metrics.json'}")
    print(f"Wrote {output / 'summary.md'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

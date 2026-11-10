"""Run the stage-7 Normal Mode vs Hard Mode (``hard_v1``) comparison.

The script trains two matched BC models on the same 400 train answers:

* ``normal`` - expert trajectories generated with classic rules;
* ``hard`` - expert trajectories generated with ``hard_v1`` action masks.

All solvers are then evaluated on the same 60 test answers from the Normal Mode
split, so the comparison is not confounded by different answer sets.  Test data
is never used for trajectory generation, training or checkpoint selection.
"""

# ruff: noqa: E402

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from environment.observations import FeatureTable
from evaluation.metrics import compute_group_metrics
from evaluation.protocol import benchmark_solver, save_results
from evaluation.report import generate_report
from evaluation.splits import get_or_create_split
from solvers.entropy import CandidateTieBreakEntropySolver, EntropySolver
from solvers.heuristics import FrequencySolver
from solvers.imitation import BCTrainingConfig, ExpertDataset, generate_bc_dataset, train_bc
from solvers.policy import CandidateScorerSolver
from solvers.random_solver import CandidateRandomSolver, RandomGuessSolver
from wordle.cache import default_cache_dir, load_or_build_matrix
from wordle.config import default_project_root, load_game_config

HARD_SCHEMA = "wordle-ai/hard-mode-v1"
HARD_RULE_SET = "hard_v1"
BASELINE_NAMES = (
    "b0_random_guess",
    "b1_random_candidate",
    "b2_frequency",
    "b3_greedy_entropy",
    "b4_entropy_candidate_tiebreak",
)
TRAINING = {
    "epochs": 20,
    "batch_size": 32,
    "learning_rate": 0.0008,
    "weight_decay": 0.0001,
    "grad_clip": 1.0,
    "hidden_size": 128,
    "embedding_size": 32,
    "conv_channels": 64,
    "relation_hidden_size": 32,
    "dropout": 0.1,
    "device": "cpu",
    "amp": False,
    "early_stopping_patience": 4,
    "max_batches_per_epoch": 20,
    "seed": 42,
}


def _solver_factory(name: str, matrix):
    if name == "b0_random_guess":
        return lambda seed: RandomGuessSolver(seed=seed)
    if name == "b1_random_candidate":
        return lambda seed: CandidateRandomSolver(seed=seed)
    if name == "b2_frequency":
        return lambda seed: FrequencySolver(seed=seed)
    if name == "b3_greedy_entropy":
        return lambda seed: EntropySolver(matrix, seed=seed)
    if name == "b4_entropy_candidate_tiebreak":
        return lambda seed: CandidateTieBreakEntropySolver(matrix, seed=seed)
    raise ValueError(f"Unknown baseline {name!r}")


def _display_path(path: Path, root: Path) -> str:
    """Store repository-relative paths so artifacts stay portable."""
    try:
        return path.resolve().relative_to(root.resolve()).as_posix()
    except ValueError:
        return str(path)


def _metrics_payload(result) -> dict:
    metrics = compute_group_metrics([result])
    return {
        "n_episodes": metrics.n_episodes,
        "wins": metrics.wins,
        "losses": metrics.losses,
        "win_rate": metrics.win_rate,
        "mean_attempts_on_wins": metrics.mean_attempts_on_wins,
        "mean_attempts_with_failure_penalty": metrics.mean_attempts_with_failure_penalty,
        "median_attempts_with_failure_penalty": metrics.median_attempts_with_failure_penalty,
        "worst_attempts": metrics.worst_attempts,
        "attempt_distribution": metrics.attempt_distribution,
        "latency_median_ms": metrics.latency_median_ms,
        "latency_p95_ms": metrics.latency_p95_ms,
        "throughput_episodes_per_s": metrics.throughput_episodes_per_s,
        "total_duration_s": result.duration_s,
    }


def _run_baseline(config, matrix, name: str, answers: list[str], seed: int = 42):
    return benchmark_solver(
        config,
        name,
        _solver_factory(name, matrix),
        answers,
        matrix,
        split_name="test",
        seed=seed,
    )


def _run_bc(config, matrix, checkpoint: Path, answers: list[str], seed: int = 42):
    base = CandidateScorerSolver.from_checkpoint(
        config,
        checkpoint,
        device="cpu",
        deterministic=True,
        seed=seed,
    )

    def factory(episode_seed: int) -> CandidateScorerSolver:
        return CandidateScorerSolver(
            config,
            base.model,
            base.scorer_config,
            table=base.table,
            device=base.device,
            deterministic=True,
            seed=episode_seed,
        )

    return benchmark_solver(
        config,
        "bc_candidate_scorer",
        factory,
        answers,
        matrix,
        split_name="test",
        seed=seed,
    )


def _load_or_generate_hard_dataset(
    config,
    matrix,
    split,
    split_name: str,
    n_episodes: int,
    path: Path,
    table: FeatureTable,
) -> ExpertDataset:
    if path.exists():
        dataset = ExpertDataset.load(path)
        dataset.validate_against(table)
        print(f"  reusing {path} ({dataset.n_episodes} episodes, {dataset.n_samples} decisions)")
        return dataset

    answers = split.words(split_name)[:n_episodes]
    print(f"  generating {len(answers)} {split_name} episodes -> {path}")

    def progress(done: int, total: int, samples: int) -> None:
        if done == total or done % 50 == 0:
            print(f"    {done}/{total} answers, {samples} decisions")

    dataset = generate_bc_dataset(
        config,
        matrix,
        answers,
        expert_factory=lambda seed: CandidateTieBreakEntropySolver(matrix, seed=seed),
        table=table,
        split_name=split_name,
        seed=42,
        progress=progress,
    )
    dataset.save(path)
    return dataset


def _train_model(
    config,
    train_dataset: ExpertDataset,
    validation_dataset: ExpertDataset,
    output: Path,
    table: FeatureTable,
) -> dict:
    training = BCTrainingConfig.from_dict(TRAINING)

    def progress(epoch: int, total: int, entry: dict) -> None:
        train = entry["train"]
        validation = entry.get("validation", {})
        print(
            f"    epoch {epoch}/{total}: loss={train['loss']:.4f}, "
            f"acc={train['accuracy']:.3f}, val_loss={validation.get('loss', float('nan')):.4f}"
        )

    return train_bc(
        config,
        train_dataset,
        output,
        validation_dataset=validation_dataset,
        training=training,
        table=table,
        progress=progress,
    )


def _plot_comparison(rows: list[dict], path: Path) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    families = [name for name in BASELINE_NAMES] + ["bc_candidate_scorer"]
    labels = ["B0", "B1", "B2", "B3", "B4", "BC"]
    normal = {row["solver"]: row for row in rows if row["mode"] == "normal"}
    hard = {row["solver"]: row for row in rows if row["mode"] == "hard"}

    normal_attempts = [
        normal[name]["metrics"]["mean_attempts_with_failure_penalty"] for name in families
    ]
    hard_attempts = [
        hard[name]["metrics"]["mean_attempts_with_failure_penalty"] for name in families
    ]

    figure, axes = plt.subplots(1, 2, figsize=(13.0, 4.8))
    positions = range(len(families))
    width = 0.38
    axes[0].bar(
        [position - width / 2 for position in positions],
        normal_attempts,
        width,
        label="Normal",
    )
    axes[0].bar(
        [position + width / 2 for position in positions],
        hard_attempts,
        width,
        label="Hard (hard_v1)",
    )
    axes[0].set_xticks(list(positions), labels)
    axes[0].set_ylabel("mean attempts (failure = 7)")
    axes[0].set_title("Normal vs Hard attempts")
    axes[0].legend()
    axes[0].grid(axis="y", alpha=0.3)

    normal_win = [normal[name]["metrics"]["win_rate"] * 100.0 for name in families]
    hard_win = [hard[name]["metrics"]["win_rate"] * 100.0 for name in families]
    axes[1].bar(
        [position - width / 2 for position in positions],
        normal_win,
        width,
        label="Normal",
    )
    axes[1].bar(
        [position + width / 2 for position in positions],
        hard_win,
        width,
        label="Hard (hard_v1)",
    )
    axes[1].set_xticks(list(positions), labels)
    axes[1].set_ylim(0.0, 105.0)
    axes[1].set_ylabel("win rate, %")
    axes[1].set_title("Normal vs Hard win rate")
    axes[1].legend()
    axes[1].grid(axis="y", alpha=0.3)

    figure.tight_layout()
    path.parent.mkdir(parents=True, exist_ok=True)
    figure.savefig(path, dpi=160)
    plt.close(figure)


def main() -> None:
    root = default_project_root()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--normal-config", default="configs/games/en_5_normal.yaml")
    parser.add_argument("--hard-config", default="configs/games/en_5_hard.yaml")
    parser.add_argument("--test-limit", type=int, default=60)
    parser.add_argument("--train-episodes", type=int, default=400)
    parser.add_argument("--validation-episodes", type=int, default=80)
    parser.add_argument("--normal-train-dataset", default="data/bc/en_5_normal/train.npz")
    parser.add_argument("--normal-validation-dataset", default="data/bc/en_5_normal/validation.npz")
    parser.add_argument("--hard-train-dataset", default="data/bc/en_5_hard/train400.npz")
    parser.add_argument("--hard-validation-dataset", default="data/bc/en_5_hard/validation80.npz")
    parser.add_argument("--normal-model", default="models/bc_en5_normal_subset")
    parser.add_argument("--hard-model", default="models/bc_en5_hard_subset")
    parser.add_argument("--output", default="results/hard_mode/stage7")
    parser.add_argument("--no-cache", action="store_true")
    args = parser.parse_args()

    normal_config = load_game_config(root / args.normal_config)
    hard_config = load_game_config(root / args.hard_config)
    if normal_config.word_length != hard_config.word_length:
        raise SystemExit("Normal and Hard configs must use the same word length")
    if normal_config.answer_words != hard_config.answer_words:
        raise SystemExit("Normal and Hard configs must use the same answer dictionary")
    if hard_config.mode != "hard" or hard_config.rule_set != HARD_RULE_SET:
        raise SystemExit(f"Hard config must use mode='hard' and rule_set={HARD_RULE_SET!r}")

    normal_split = get_or_create_split(normal_config, seed=42)
    hard_split = get_or_create_split(hard_config, seed=42)
    answers = list(normal_split.words("test")[: args.test_limit])
    if not answers:
        raise SystemExit("No test answers selected")
    unknown = set(answers) - set(hard_config.answer_words)
    if unknown:
        raise SystemExit(f"Shared answers missing from Hard config: {sorted(unknown)[:5]}")

    normal_matrix = load_or_build_matrix(
        normal_config, cache_dir=default_cache_dir(), use_cache=not args.no_cache
    )
    hard_matrix = load_or_build_matrix(
        hard_config, cache_dir=default_cache_dir(), use_cache=not args.no_cache
    )
    normal_table = FeatureTable(normal_config)
    hard_table = FeatureTable(hard_config)

    print(
        f"Stage 7 Hard Mode: {normal_config.name} vs {hard_config.name}, "
        f"{len(answers)} shared test answers"
    )
    print(
        f"  normal split: train={len(normal_split.train)}, "
        f"validation={len(normal_split.validation)}, test={len(normal_split.test)}"
    )
    print(
        f"  hard split:   train={len(hard_split.train)}, "
        f"validation={len(hard_split.validation)}, test={len(hard_split.test)}"
    )

    normal_train_path = root / args.normal_train_dataset
    normal_validation_path = root / args.normal_validation_dataset
    normal_full_train = ExpertDataset.load(normal_train_path)
    normal_full_train.validate_against(normal_table)
    normal_full_validation = ExpertDataset.load(normal_validation_path)
    normal_full_validation.validate_against(normal_table)
    if normal_full_train.n_episodes < args.train_episodes:
        raise SystemExit("Normal train dataset is smaller than --train-episodes")
    if normal_full_validation.n_episodes < args.validation_episodes:
        raise SystemExit("Normal validation dataset is smaller than --validation-episodes")
    normal_train = normal_full_train.subset_episodes(args.train_episodes)
    normal_validation = normal_full_validation.subset_episodes(args.validation_episodes)

    hard_train = _load_or_generate_hard_dataset(
        hard_config,
        hard_matrix,
        hard_split,
        "train",
        args.train_episodes,
        root / args.hard_train_dataset,
        hard_table,
    )
    hard_validation = _load_or_generate_hard_dataset(
        hard_config,
        hard_matrix,
        hard_split,
        "validation",
        args.validation_episodes,
        root / args.hard_validation_dataset,
        hard_table,
    )

    for label, normal_dataset, hard_dataset in (
        ("train", normal_train, hard_train),
        ("validation", normal_validation, hard_validation),
    ):
        normal_answers = tuple(normal_dataset.metadata.get("answers", ()))
        hard_answers = tuple(hard_dataset.metadata.get("answers", ()))
        if normal_answers != hard_answers:
            raise SystemExit(
                f"Normal and Hard {label} datasets use different answer order; "
                "the matched comparison requires identical episodes"
            )

    print("  training matched Normal BC subset")
    normal_training = _train_model(
        normal_config,
        normal_train,
        normal_validation,
        root / args.normal_model,
        normal_table,
    )
    print("  training matched Hard BC subset")
    hard_training = _train_model(
        hard_config,
        hard_train,
        hard_validation,
        root / args.hard_model,
        hard_table,
    )

    rows: list[dict] = []
    results = []
    for mode, config, matrix, checkpoint in (
        ("normal", normal_config, normal_matrix, Path(normal_training["checkpoint"])),
        ("hard", hard_config, hard_matrix, Path(hard_training["checkpoint"])),
    ):
        for name in BASELINE_NAMES:
            print(f"  evaluating {mode}/{name}")
            result = _run_baseline(config, matrix, name, answers)
            results.append(result)
            rows.append(
                {
                    "mode": mode,
                    "solver": name,
                    "kind": "baseline",
                    "checkpoint": None,
                    "metrics": _metrics_payload(result),
                }
            )
        print(f"  evaluating {mode}/bc_candidate_scorer")
        result = _run_bc(config, matrix, checkpoint, answers)
        results.append(result)
        rows.append(
            {
                "mode": mode,
                "solver": "bc_candidate_scorer",
                "kind": "bc",
                "checkpoint": _display_path(checkpoint, root),
                "metrics": _metrics_payload(result),
            }
        )

    output_root = root / args.output
    output_root.mkdir(parents=True, exist_ok=True)
    save_results(results, output_root / "results.json")

    # ``generate_report`` deliberately rejects mixed game configurations, so
    # Normal and Hard get separate per-mode reports.  The combined comparison is
    # written below as summary.json / summary.md / normal_vs_hard.png.
    normal_results = [result for result in results if result.config_name == normal_config.name]
    hard_results = [result for result in results if result.config_name == hard_config.name]
    generate_report(normal_results, output_root / "normal", title="Stage 7: Normal Mode")
    generate_report(hard_results, output_root / "hard", title="Stage 7: Hard Mode (hard_v1)")

    normal_rows = {row["solver"]: row for row in rows if row["mode"] == "normal"}
    hard_rows = {row["solver"]: row for row in rows if row["mode"] == "hard"}
    deltas = {
        name: {
            "mean_attempts_delta": (
                hard_rows[name]["metrics"]["mean_attempts_with_failure_penalty"]
                - normal_rows[name]["metrics"]["mean_attempts_with_failure_penalty"]
            ),
            "win_rate_delta": (
                hard_rows[name]["metrics"]["win_rate"] - normal_rows[name]["metrics"]["win_rate"]
            ),
        }
        for name in (*BASELINE_NAMES, "bc_candidate_scorer")
    }

    summary = {
        "schema": HARD_SCHEMA,
        "hard_rule_set": HARD_RULE_SET,
        "normal_config": normal_config.name,
        "hard_config": hard_config.name,
        "normal_fingerprint": normal_config.dictionary_fingerprint,
        "hard_fingerprint": hard_config.dictionary_fingerprint,
        "shared_test_answers": len(answers),
        "test_split_source": "normal en_5 test split, seed 42",
        "hard_spec": {
            "green_positions_fixed": True,
            "yellow_letters_required": True,
            "yellow_banned_from_previous_position": True,
            "confirmed_multiplicity_lower_bound": True,
            "grey_upper_bound_in_action_mask": False,
            "repeat_guesses": "disallowed",
            "strict_candidate_mode": "separate experimental mode",
        },
        "datasets": {
            "normal_train_episodes": normal_train.n_episodes,
            "normal_train_decisions": normal_train.n_samples,
            "normal_validation_episodes": normal_validation.n_episodes,
            "normal_validation_decisions": normal_validation.n_samples,
            "hard_train_episodes": hard_train.n_episodes,
            "hard_train_decisions": hard_train.n_samples,
            "hard_validation_episodes": hard_validation.n_episodes,
            "hard_validation_decisions": hard_validation.n_samples,
            "normal_train_path": _display_path(normal_train_path, root),
            "normal_validation_path": _display_path(normal_validation_path, root),
            "hard_train_path": _display_path(root / args.hard_train_dataset, root),
            "hard_validation_path": _display_path(root / args.hard_validation_dataset, root),
        },
        "training": TRAINING,
        "checkpoints": {
            "normal_bc": normal_training["checkpoint"],
            "hard_bc": hard_training["checkpoint"],
            "normal_best_epoch": normal_training["best_epoch"],
            "hard_best_epoch": hard_training["best_epoch"],
        },
        "variants": rows,
        "normal_vs_hard_deltas": deltas,
    }
    (output_root / "summary.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    _plot_comparison(rows, output_root / "normal_vs_hard.png")

    lines = [
        "# Stage 7: Normal Mode vs Hard Mode (hard_v1)",
        "",
        f"* Shared test answers: {len(answers)} (Normal Mode test split, seed 42).",
        f"* Matched BC training: {normal_train.n_episodes} Normal episodes / "
        f"{hard_train.n_episodes} Hard episodes.",
        f"* Hard training decisions: {hard_train.n_samples}; "
        f"Normal training decisions: {normal_train.n_samples}.",
        "",
        "| Mode | Solver | Win rate | Mean attempts | Median | Worst | p95 latency, ms |",
        "| :--- | :--- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for row in rows:
        metrics = row["metrics"]
        lines.append(
            f"| {row['mode']} | {row['solver']} | {metrics['win_rate']:.1%} | "
            f"{metrics['mean_attempts_with_failure_penalty']:.3f} | "
            f"{metrics['median_attempts_with_failure_penalty']:.0f} | "
            f"{metrics['worst_attempts']} | {metrics['latency_p95_ms']:.1f} |"
        )
    lines.extend(
        [
            "",
            "Hard Mode uses the same answer set as Normal Mode and applies only the",
            "`hard_v1` obligations. Grey upper bounds are used for candidate filtering",
            "but are deliberately not added to the action mask. Strict candidate mode",
            "remains a separate experimental rule set.",
            "",
            "The comparison plot is `normal_vs_hard.png`; machine-readable results are",
            "in `results.json` and `summary.json`.",
        ]
    )
    (output_root / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(f"Summary: {output_root / 'summary.json'}")
    print(f"Report:  {output_root / 'summary.md'}")


if __name__ == "__main__":
    main()

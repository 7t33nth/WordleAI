"""Run the stage-8 Russian (``ru_5_normal``) experiment.

The script generates BC trajectories from the locked training split, trains a
Russian BC scorer from scratch, and evaluates B0-B4 plus BC on the locked test
split.  The test split is used exactly once, for the final comparison.

Zero-shot / few-shot English -> Russian transfer is deliberately **not**
claimed: the stage-5 scorer uses a language-specific character vocabulary and
observation layout, so its weights cannot be loaded into a Russian
configuration.  The script records that incompatibility probe explicitly
instead of silently relabeling a from-scratch model as "transfer".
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
from evaluation.confidence import bootstrap_mean_ci, wilson_interval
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

RU_SCHEMA = "wordle-ai/russian-stage8-v1"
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


def _display_path(path: Path, root: Path) -> str:
    """Store repository-relative paths so artifacts stay portable."""
    try:
        return path.resolve().relative_to(root.resolve()).as_posix()
    except ValueError:
        return str(path)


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


def _metrics_payload(result) -> dict:
    metrics = compute_group_metrics([result])
    win_low, win_high = wilson_interval(metrics.wins, metrics.n_episodes)
    attempts = [
        episode.attempts if episode.solved else result.max_attempts + 1
        for episode in result.episodes
    ]
    _, attempt_low, attempt_high = bootstrap_mean_ci(attempts, seed=42)
    return {
        "n_episodes": metrics.n_episodes,
        "wins": metrics.wins,
        "losses": metrics.losses,
        "win_rate": metrics.win_rate,
        "win_rate_ci95": [win_low, win_high],
        "mean_attempts_on_wins": metrics.mean_attempts_on_wins,
        "mean_attempts_with_failure_penalty": metrics.mean_attempts_with_failure_penalty,
        "mean_attempts_ci95": [attempt_low, attempt_high],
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


def _load_or_generate_dataset(
    config,
    matrix,
    split,
    split_name: str,
    path: Path,
    table: FeatureTable,
) -> ExpertDataset:
    if path.exists():
        dataset = ExpertDataset.load(path)
        dataset.validate_against(table)
        print(f"  reusing {path} ({dataset.n_episodes} episodes, {dataset.n_samples} decisions)")
        return dataset

    answers = list(split.words(split_name))
    print(f"  generating {len(answers)} {split_name} episodes -> {path}")

    def progress(done: int, total: int, samples: int) -> None:
        if done == total or done % 25 == 0:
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


def _transfer_probe(ru_config, checkpoint: Path) -> dict:
    """Try loading an English checkpoint on the Russian config and record why it fails."""
    if not checkpoint.exists():
        return {
            "status": "checkpoint_missing",
            "checkpoint": _display_path(checkpoint, ROOT),
            "reason": "The English multi-length checkpoint is not present in this checkout.",
        }
    try:
        CandidateScorerSolver.from_checkpoint(ru_config, checkpoint, device="cpu")
    except Exception as exc:
        return {
            "status": "incompatible",
            "checkpoint": _display_path(checkpoint, ROOT),
            "reason": f"{type(exc).__name__}: {exc}",
        }
    return {
        "status": "unexpectedly_compatible",
        "checkpoint": _display_path(checkpoint, ROOT),
        "reason": "The checkpoint loaded; inspect before making any transfer claim.",
    }


def _plot_comparison(rows: list[dict], path: Path) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    labels = ["B0", "B1", "B2", "B3", "B4", "BC"]
    families = [*BASELINE_NAMES, "bc_candidate_scorer"]
    by_name = {row["solver"]: row for row in rows}
    attempts = [by_name[name]["metrics"]["mean_attempts_with_failure_penalty"] for name in families]
    win_rates = [by_name[name]["metrics"]["win_rate"] * 100.0 for name in families]

    figure, axes = plt.subplots(1, 2, figsize=(12.5, 4.6))
    axes[0].bar(labels, attempts)
    axes[0].set_ylabel("mean attempts (failure = 7)")
    axes[0].set_title("Russian ru_5_normal: attempts")
    axes[0].grid(axis="y", alpha=0.3)

    axes[1].bar(labels, win_rates)
    axes[1].set_ylim(0.0, 105.0)
    axes[1].set_ylabel("win rate, %")
    axes[1].set_title("Russian ru_5_normal: win rate")
    axes[1].grid(axis="y", alpha=0.3)

    figure.tight_layout()
    path.parent.mkdir(parents=True, exist_ok=True)
    figure.savefig(path, dpi=160)
    plt.close(figure)


def main() -> None:
    root = default_project_root()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default="configs/games/ru_5_normal.yaml")
    parser.add_argument("--train-dataset", default="data/bc/ru_5_normal/train.npz")
    parser.add_argument("--validation-dataset", default="data/bc/ru_5_normal/validation.npz")
    parser.add_argument("--model", default="models/bc_ru5")
    parser.add_argument("--output", default="results/russian/stage8")
    parser.add_argument("--english-checkpoint", default="models/bc_multilength/bc_model.pt")
    parser.add_argument("--no-cache", action="store_true")
    args = parser.parse_args()

    config = load_game_config(root / args.config)
    if config.language.language_id != "ru":
        raise SystemExit("Stage 8 expects a Russian game configuration")
    split = get_or_create_split(config, seed=42)
    answers = list(split.words("test"))
    if not answers:
        raise SystemExit("No test answers selected")

    matrix = load_or_build_matrix(
        config, cache_dir=default_cache_dir(), use_cache=not args.no_cache
    )
    table = FeatureTable(config)

    print(
        f"Stage 8 Russian: {config.name}, {len(answers)} locked test answers, "
        f"{config.n_answers} answers / {config.n_guesses} guesses"
    )
    print(
        f"  split: train={len(split.train)}, validation={len(split.validation)}, "
        f"test={len(split.test)}"
    )

    train_dataset = _load_or_generate_dataset(
        config, matrix, split, "train", root / args.train_dataset, table
    )
    validation_dataset = _load_or_generate_dataset(
        config, matrix, split, "validation", root / args.validation_dataset, table
    )

    print("  training Russian BC scorer")
    training = _train_model(
        config,
        train_dataset,
        validation_dataset,
        root / args.model,
        table,
    )

    rows: list[dict] = []
    results = []
    for name in BASELINE_NAMES:
        print(f"  evaluating {name}")
        result = _run_baseline(config, matrix, name, answers)
        results.append(result)
        rows.append(
            {
                "solver": name,
                "kind": "baseline",
                "checkpoint": None,
                "metrics": _metrics_payload(result),
            }
        )

    checkpoint = Path(training["checkpoint"])
    print("  evaluating bc_candidate_scorer")
    result = _run_bc(config, matrix, checkpoint, answers)
    results.append(result)
    rows.append(
        {
            "solver": "bc_candidate_scorer",
            "kind": "bc",
            "checkpoint": _display_path(checkpoint, root),
            "metrics": _metrics_payload(result),
        }
    )

    output_root = root / args.output
    output_root.mkdir(parents=True, exist_ok=True)
    save_results(results, output_root / "results.json")
    generate_report(results, output_root, title="Stage 8: Russian ru_5_normal")

    transfer_probe = _transfer_probe(config, root / args.english_checkpoint)
    summary = {
        "schema": RU_SCHEMA,
        "config": config.name,
        "language": config.language.language_id,
        "alphabet": list(config.language.alphabet),
        "alphabet_excludes": "ё",
        "spelling_policy": "variant B: ё -> е",
        "dictionary_version": config.dataset_version,
        "dictionary_fingerprint": config.dictionary_fingerprint,
        "answers": config.n_answers,
        "guesses": config.n_guesses,
        "split": {
            "seed": 42,
            "train": len(split.train),
            "validation": len(split.validation),
            "test": len(split.test),
            "test_answers_used": len(answers),
        },
        "datasets": {
            "train_episodes": train_dataset.n_episodes,
            "train_decisions": train_dataset.n_samples,
            "validation_episodes": validation_dataset.n_episodes,
            "validation_decisions": validation_dataset.n_samples,
            "train_path": _display_path(root / args.train_dataset, root),
            "validation_path": _display_path(root / args.validation_dataset, root),
        },
        "training": TRAINING,
        "checkpoint": _display_path(checkpoint, root),
        "best_epoch": training["best_epoch"],
        "variants": rows,
        "transfer": {
            "zero_shot_en_to_ru": {
                "status": "not_run",
                "reason": (
                    "The stage-5 scorer has a language-specific character vocabulary and "
                    "observation layout. Loading English weights into ru_5 is rejected by "
                    "the vocabulary/observation-shape checks, so a from-scratch Russian "
                    "model is not relabeled as zero-shot transfer."
                ),
            },
            "few_shot_en_to_ru": {
                "status": "not_run",
                "reason": (
                    "Few-shot adaptation would start from the same incompatible English "
                    "checkpoint; no shared parameter initialization is available."
                ),
            },
            "compatibility_probe": transfer_probe,
            "scope": (
                "Stage 8 demonstrates Cyrillic engine/config support and a separate Russian "
                "BC result. It makes no cross-lingual transfer claim; that requires a "
                "dedicated shared-vocabulary protocol."
            ),
        },
    }
    (output_root / "summary.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    _plot_comparison(rows, output_root / "russian_comparison.png")

    lines = [
        "# Stage 8: Russian ru_5_normal",
        "",
        f"* Dataset: `{config.dataset_version}`, {config.n_answers} answers / "
        f"{config.n_guesses} guesses.",
        "* Spelling policy: variant B (`ё -> е`); alphabet excludes `ё`.",
        f"* Locked split: train={len(split.train)}, validation={len(split.validation)}, "
        f"test={len(split.test)}; all {len(answers)} test answers evaluated once.",
        f"* BC training: {train_dataset.n_episodes} episodes / "
        f"{train_dataset.n_samples} decisions; best epoch {training['best_epoch']}.",
        "",
        "| Solver | Win rate (95% Wilson) | Mean attempts (95% bootstrap) | Median | Worst | p95 latency, ms |",
        "| :--- | :--- | :--- | ---: | ---: | ---: |",
    ]
    for row in rows:
        metrics = row["metrics"]
        win_low, win_high = metrics["win_rate_ci95"]
        attempt_low, attempt_high = metrics["mean_attempts_ci95"]
        lines.append(
            f"| {row['solver']} | {metrics['win_rate']:.1%} "
            f"[{win_low:.1%}, {win_high:.1%}] | "
            f"{metrics['mean_attempts_with_failure_penalty']:.3f} "
            f"[{attempt_low:.3f}, {attempt_high:.3f}] | "
            f"{metrics['median_attempts_with_failure_penalty']:.0f} | "
            f"{metrics['worst_attempts']} | {metrics['latency_p95_ms']:.1f} |"
        )
    lines.extend(
        [
            "",
            "## Transfer scope",
            "",
            "Zero-shot and few-shot English -> Russian runs are **not reported**. The",
            "stage-5 scorer uses a language-specific character vocabulary and observation",
            "layout; loading its checkpoint on `ru_5` fails the compatibility checks.",
            f"Probe result: `{transfer_probe['status']}` ({transfer_probe['reason']}).",
            "The Russian BC model above is trained from scratch on Russian trajectories and",
            "is not evidence of cross-lingual transfer.",
            "",
            "The comparison plot is `russian_comparison.png`; machine-readable results are",
            "in `results.json` and `summary.json`.",
        ]
    )
    (output_root / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(f"Summary: {output_root / 'summary.json'}")
    print(f"Report:  {output_root / 'summary.md'}")


if __name__ == "__main__":
    main()

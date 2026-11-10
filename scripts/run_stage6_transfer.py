"""Run the stage-6 zero-shot / few-shot transfer protocol on en_7.

Protocol
--------
* Source model: the frozen multi-length BC scorer from stage 5 (trained on
  lengths 4 and 6 only).  It never sees a 7-letter word or an en_7 gradient.
* ``adapt_pool``: the first ``--pool-episodes`` answers of the en_7 *train*
  split.  Nested few-shot budgets take the first 5/10/25/50 episodes.
* ``adapt_test``: the first ``--test-limit`` answers of the en_7 *test* split.
  It is used only for final evaluation, never for updates or checkpoint choice.
* Controls: zero-shot (budget 0), few-shot BC from the stage-5 weights, and a
  direct BC model trained from scratch on the same 50-episode pool.

The script writes checkpoints under ``models/transfer_en7`` and all metrics,
plots and per-run reports under ``results/transfer/stage6``.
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

from environment.observations import LENGTH_SCALAR_FEATURES, FeatureTable
from evaluation.metrics import compute_group_metrics
from evaluation.protocol import benchmark_solver, save_results
from evaluation.report import generate_report
from evaluation.splits import get_or_create_split
from solvers.imitation import BCTrainingConfig, ExpertDataset, train_bc
from solvers.policy import CandidateScorerSolver
from wordle.cache import default_cache_dir, load_or_build_matrix
from wordle.config import default_project_root, load_game_config

DEFAULT_BUDGETS = (0, 5, 10, 25, 50)
TRANSFER_SCHEMA = "wordle-ai/transfer-v1"
FEWSHOT_TRAINING = {
    "epochs": 8,
    "batch_size": 16,
    "learning_rate": 0.0005,
    "weight_decay": 0.0001,
    "grad_clip": 1.0,
    "hidden_size": 128,
    "embedding_size": 32,
    "conv_channels": 64,
    "relation_hidden_size": 32,
    "dropout": 0.1,
    "device": "cpu",
    "amp": False,
    "early_stopping_patience": 8,
    "max_batches_per_epoch": 8,
    "seed": 42,
}


def _evaluate(
    config,
    matrix,
    checkpoint: Path,
    answers: list[str],
    output: Path,
    *,
    label: str,
) -> dict:
    base = CandidateScorerSolver.from_checkpoint(
        config,
        checkpoint,
        device="cpu",
        deterministic=True,
        seed=42,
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

    result = benchmark_solver(
        config,
        "bc_candidate_scorer",
        factory,
        answers,
        matrix,
        split_name="test",
        seed=42,
    )
    save_results([result], output / "results.json")
    generate_report([result], output, title=f"Stage 6 transfer: {label}")
    metrics = compute_group_metrics([result])
    return {
        "label": label,
        "checkpoint": str(checkpoint),
        "n_episodes": metrics.n_episodes,
        "wins": metrics.wins,
        "losses": metrics.losses,
        "win_rate": metrics.win_rate,
        "mean_attempts_on_wins": metrics.mean_attempts_on_wins,
        "mean_attempts_with_failure_penalty": metrics.mean_attempts_with_failure_penalty,
        "median_attempts_with_failure_penalty": metrics.median_attempts_with_failure_penalty,
        "worst_attempts": metrics.worst_attempts,
        "attempt_distribution": metrics.attempt_distribution,
        "latency_p95_ms": metrics.latency_p95_ms,
        "total_duration_s": result.duration_s,
    }


def _plot_curve(rows: list[dict], direct: dict, path: Path) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    budgets = [row["budget"] for row in rows]
    win_rates = [row["metrics"]["win_rate"] * 100.0 for row in rows]
    attempts = [row["metrics"]["mean_attempts_with_failure_penalty"] for row in rows]

    figure, axes = plt.subplots(1, 2, figsize=(12.0, 4.5))
    axes[0].plot(budgets, win_rates, marker="o", label="few-shot BC")
    axes[0].axhline(direct["metrics"]["win_rate"] * 100.0, linestyle="--", label="direct BC (50)")
    axes[0].set_xlabel("adaptation episodes")
    axes[0].set_ylabel("win rate, %")
    axes[0].set_ylim(0.0, 105.0)
    axes[0].set_title("en_7 win rate")
    axes[0].legend()
    axes[0].grid(alpha=0.3)

    axes[1].plot(budgets, attempts, marker="o", label="few-shot BC")
    axes[1].axhline(
        direct["metrics"]["mean_attempts_with_failure_penalty"],
        linestyle="--",
        label="direct BC (50)",
    )
    axes[1].set_xlabel("adaptation episodes")
    axes[1].set_ylabel("mean attempts (failure = 7)")
    axes[1].set_title("en_7 attempts")
    axes[1].legend()
    axes[1].grid(alpha=0.3)

    figure.tight_layout()
    path.parent.mkdir(parents=True, exist_ok=True)
    figure.savefig(path, dpi=160)
    plt.close(figure)


def main() -> None:
    root = default_project_root()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--config", default="configs/games/en_7_normal.yaml", help="target game config"
    )
    parser.add_argument(
        "--source-checkpoint",
        default="models/bc_multilength/bc_model.pt",
        help="frozen multi-length stage-5 checkpoint",
    )
    parser.add_argument(
        "--adapt-dataset",
        default="data/bc/en_7_normal/train50.npz",
        help="BC trajectories from the en_7 train/adapt pool",
    )
    parser.add_argument("--pool-episodes", type=int, default=50)
    parser.add_argument("--test-limit", type=int, default=40)
    parser.add_argument(
        "--budgets",
        type=int,
        nargs="+",
        default=list(DEFAULT_BUDGETS),
        help="few-shot episode budgets; 0 means zero-shot",
    )
    parser.add_argument("--checkpoint-root", default="models/transfer_en7")
    parser.add_argument("--output", default="results/transfer/stage6")
    parser.add_argument("--no-cache", action="store_true")
    args = parser.parse_args()

    config = load_game_config(root / args.config)
    split = get_or_create_split(config, seed=42)
    matrix = load_or_build_matrix(
        config,
        cache_dir=default_cache_dir(),
        use_cache=not args.no_cache,
    )
    table = FeatureTable(
        config,
        padded_length=config.word_length,
        length_features=LENGTH_SCALAR_FEATURES,
    )
    adapt_dataset = ExpertDataset.load(root / args.adapt_dataset)
    adapt_dataset.validate_against(table)
    if adapt_dataset.n_episodes < args.pool_episodes:
        raise SystemExit(
            f"Adapt dataset has {adapt_dataset.n_episodes} episodes; need {args.pool_episodes}"
        )
    adapt_pool = adapt_dataset.subset_episodes(args.pool_episodes)

    answers = split.words("test")[: args.test_limit]
    source_checkpoint = root / args.source_checkpoint
    if not source_checkpoint.exists():
        raise SystemExit(f"Source checkpoint not found: {source_checkpoint}")

    checkpoint_root = root / args.checkpoint_root
    output_root = root / args.output
    output_root.mkdir(parents=True, exist_ok=True)

    training = BCTrainingConfig.from_dict(FEWSHOT_TRAINING)
    rows: list[dict] = []
    zero_metrics = None

    print(
        f"Stage 6 transfer: target={config.name}, adapt_pool={args.pool_episodes} episodes "
        f"({adapt_pool.n_samples} decisions), adapt_test={len(answers)} answers"
    )

    for budget in args.budgets:
        if budget == 0:
            checkpoint = source_checkpoint
            label = "zero_shot"
        else:
            subset = adapt_pool.subset_episodes(budget)
            destination = checkpoint_root / f"fewshot_{budget:02d}"
            print(f"  fine-tuning budget={budget} episodes ({subset.n_samples} decisions)")
            metrics = train_bc(
                config,
                subset,
                destination,
                training=training,
                table=table,
                init_checkpoint=source_checkpoint,
                progress=lambda epoch, total, entry: print(
                    f"    epoch {epoch}/{total}: loss={entry['train']['loss']:.4f}, "
                    f"acc={entry['train']['accuracy']:.3f}"
                ),
            )
            checkpoint = Path(metrics["checkpoint"])
            label = f"fewshot_{budget}"
        evaluation = _evaluate(
            config,
            matrix,
            checkpoint,
            answers,
            output_root / label,
            label=label,
        )
        if budget == 0:
            zero_metrics = evaluation
        rows.append(
            {
                "budget": budget,
                "label": label,
                "checkpoint": str(checkpoint),
                "metrics": evaluation,
            }
        )
        print(
            f"  {label}: win_rate={evaluation['win_rate']:.1%}, "
            f"mean_attempts={evaluation['mean_attempts_with_failure_penalty']:.3f}"
        )

    print("  training direct control from scratch on the same 50-episode pool")
    direct_destination = checkpoint_root / "direct_50"
    direct_metrics = train_bc(
        config,
        adapt_pool,
        direct_destination,
        training=training,
        table=table,
        progress=lambda epoch, total, entry: print(
            f"    epoch {epoch}/{total}: loss={entry['train']['loss']:.4f}, "
            f"acc={entry['train']['accuracy']:.3f}"
        ),
    )
    direct_eval = _evaluate(
        config,
        matrix,
        Path(direct_metrics["checkpoint"]),
        answers,
        output_root / "direct_50",
        label="direct_50",
    )
    print(
        f"  direct_50: win_rate={direct_eval['win_rate']:.1%}, "
        f"mean_attempts={direct_eval['mean_attempts_with_failure_penalty']:.3f}"
    )

    summary = {
        "schema": TRANSFER_SCHEMA,
        "target_config": config.name,
        "target_word_length": config.word_length,
        "source_checkpoint": str(source_checkpoint),
        "source_training_lengths": [4, 6],
        "target_length_seen_in_training": False,
        "adapt_pool_episodes": args.pool_episodes,
        "adapt_pool_samples": adapt_pool.n_samples,
        "adapt_test_answers": len(answers),
        "adapt_test_split": "test",
        "budgets": rows,
        "zero_shot": zero_metrics,
        "direct_control": {
            "label": "direct_50",
            "checkpoint": direct_metrics["checkpoint"],
            "training_episodes": args.pool_episodes,
            "metrics": direct_eval,
        },
        "fewshot_training": FEWSHOT_TRAINING,
    }
    baseline_path = root / "results" / "baselines" / "en_7_normal_test40" / "metrics.json"
    if baseline_path.exists():
        baseline_payload = json.loads(baseline_path.read_text(encoding="utf-8"))
        baseline_solver = baseline_payload["solvers"][0]
        summary["b4_baseline"] = {
            "source": str(baseline_path),
            "metrics": baseline_solver["aggregate"],
            "win_rate_ci95": baseline_solver["win_rate_ci95"],
        }
    (output_root / "summary.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    _plot_curve(rows, {"metrics": direct_eval}, output_root / "adaptation_curve.png")

    lines = [
        "# Stage 6: zero-shot и few-shot перенос на en_7",
        "",
        f"* Источник: `{source_checkpoint}` (обучен на длинах 4 и 6).",
        f"* Цель: `{config.name}`, длина 7, **не виделась при обучении**.",
        f"* Adapt pool: {args.pool_episodes} эпизодов train ({adapt_pool.n_samples} решений).",
        f"* Adapt test: {len(answers)} закрытых ответов test.",
        "",
        "| Бюджет | Win rate | Mean attempts | Median | Worst | p95 latency, ms |",
        "| ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for row in rows:
        metrics = row["metrics"]
        lines.append(
            f"| {row['budget']} | {metrics['win_rate']:.1%} | "
            f"{metrics['mean_attempts_with_failure_penalty']:.3f} | "
            f"{metrics['median_attempts_with_failure_penalty']:.0f} | "
            f"{metrics['worst_attempts']} | {metrics['latency_p95_ms']:.1f} |"
        )
    lines.append(
        f"| direct (50, scratch) | {direct_eval['win_rate']:.1%} | "
        f"{direct_eval['mean_attempts_with_failure_penalty']:.3f} | "
        f"{direct_eval['median_attempts_with_failure_penalty']:.0f} | "
        f"{direct_eval['worst_attempts']} | {direct_eval['latency_p95_ms']:.1f} |"
    )
    if "b4_baseline" in summary:
        baseline = summary["b4_baseline"]["metrics"]
        lines.append(
            f"| B4 entropy | {baseline['win_rate']:.1%} | "
            f"{baseline['mean_attempts_with_failure_penalty']:.3f} | "
            f"{baseline['median_attempts_with_failure_penalty']:.0f} | "
            f"{baseline['worst_attempts']} | {baseline['latency_p95_ms']:.1f} |"
        )
    lines.extend(
        [
            "",
            "Бюджет 0 — это zero-shot: параметры stage-5 заморожены, целевых",
            "градиентных обновлений нет. Бюджеты 5/10/25/50 используют вложенные",
            "подмножества одного и того же adapt pool. Direct control обучается с",  # noqa: RUF001
            "нуля на тех же 50 эпизодах и служит контролем пользы переноса.",
            "",
            "Adapt test не участвовал в генерации траекторий, fine-tuning или выборе",
            "checkpoint. Все модели оценивались одним deterministic seed 42.",  # noqa: RUF001
        ]
    )
    (output_root / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"Summary: {output_root / 'summary.json'}")
    print(f"Report:  {output_root / 'summary.md'}")


if __name__ == "__main__":
    main()

"""Command-line entry point for the Wordle AI research platform."""

from __future__ import annotations

import argparse
import secrets
import sys
from collections.abc import Callable
from pathlib import Path

import yaml

from evaluation.metrics import compute_group_metrics
from evaluation.protocol import benchmark_solver, run_episode
from evaluation.report import generate_report
from evaluation.splits import get_or_create_split
from solvers.base import Solver
from solvers.entropy import CandidateTieBreakEntropySolver, EntropySolver
from solvers.heuristics import FrequencySolver
from solvers.random_solver import CandidateRandomSolver, RandomGuessSolver
from wordle.cache import clear_cache, default_cache_dir, load_or_build_matrix
from wordle.config import default_project_root, load_game_config
from wordle.errors import WordleAIError
from wordle.game import WordleGame
from wordle.patterns import PatternMatrix, pattern_dtype

SOLVER_NAMES = (
    "b0_random_guess",
    "b1_random_candidate",
    "b2_frequency",
    "b3_greedy_entropy",
    "b4_entropy_candidate_tiebreak",
)


def _print(message: str = "") -> None:
    print(message, flush=True)


def _make_solver_factory(name: str, matrix: PatternMatrix) -> Callable[[int], Solver]:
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
    raise ValueError(f"Unknown solver {name!r}; available: {', '.join(SOLVER_NAMES)}")


def _load_matrix(config, use_cache: bool = True) -> PatternMatrix:
    cache_dir = default_cache_dir()

    def progress(done: int, total: int) -> None:
        if done == total or done % 2000 == 0:
            _print(f"  pattern matrix: {done}/{total} rows")

    return load_or_build_matrix(config, cache_dir=cache_dir, progress=progress, use_cache=use_cache)


def _display_pattern(pattern: str) -> str:
    return "".join({"0": ".", "1": "Y", "2": "G"}[signal] for signal in pattern)


def command_config_check(args: argparse.Namespace) -> int:
    config = load_game_config(args.config)
    dtype = pattern_dtype(config.word_length)
    matrix_bytes = config.n_guesses * config.n_answers * dtype.itemsize
    _print(config.describe())
    _print(f"  dataset version: {config.dataset_version}")
    _print(f"  answers sha256:  {config.answers.sha256}")
    _print(f"  guesses sha256:  {config.guesses.sha256}")
    _print(f"  config fingerprint: {config.dictionary_fingerprint}")
    _print(f"  pattern dtype: {dtype} ({config.n_guesses * config.n_answers} cells)")
    _print(f"  full matrix size: {matrix_bytes / 1024 / 1024:.2f} MiB")
    split = get_or_create_split(config, seed=42)
    _print(
        f"  locked split seed=42: train={len(split.train)}, "
        f"validation={len(split.validation)}, test={len(split.test)}"
    )
    _print("OK")
    return 0


def _load_experiment(path: Path) -> dict:
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Experiment config must be a mapping")
    return data


def command_benchmark(args: argparse.Namespace) -> int:
    root = default_project_root()
    experiment: dict = {}
    if args.experiment:
        experiment = _load_experiment(Path(args.experiment))
    config_value = args.config or experiment.get("game")
    if not config_value:
        raise SystemExit("Provide --config or --experiment with a game path")

    config = load_game_config(root / str(config_value))
    split_config = experiment.get("split", {})
    split_name = args.split or "test"
    split_seed = int(args.seed if args.seed is not None else split_config.get("seed", 42))
    ratios_raw = split_config.get("ratios")
    if ratios_raw:
        ratios = (
            float(ratios_raw["train"]),
            float(ratios_raw["validation"]),
            float(ratios_raw["test"]),
        )
    else:
        ratios = (
            float(split_config.get("train", 0.70)),
            float(split_config.get("validation", 0.15)),
            float(split_config.get("test", 0.15)),
        )
    split = get_or_create_split(config, seed=split_seed, ratios=ratios)

    solver_names = args.solvers or experiment.get("solvers") or list(SOLVER_NAMES[:4])
    for name in solver_names:
        if name not in SOLVER_NAMES:
            raise SystemExit(f"Unknown solver {name!r}; available: {', '.join(SOLVER_NAMES)}")
    seeds = (
        [int(args.seed)]
        if args.seed is not None
        else [int(s) for s in experiment.get("seeds", [42])]
    )

    output_value = args.output or experiment.get("output") or f"results/baselines/{config.name}"
    output = Path(output_value)
    if not output.is_absolute():
        output = root / output

    answers = split.words(split_name)
    if args.limit:
        answers = answers[: int(args.limit)]

    _print(f"Benchmark: {config.describe()}")
    _print(f"  split={split_name}, answers={len(answers)}, seeds={seeds}, solvers={solver_names}")
    matrix = _load_matrix(config, use_cache=not args.no_cache)

    all_results = []
    for seed in seeds:
        for solver_name in solver_names:
            _print(f"\n[{solver_name}] seed={seed}")

            def progress(done: int, total: int, episode) -> None:
                if done == total or done % 25 == 0:
                    _print(f"  {done}/{total} answers (last: {episode.answer}, {episode.status})")

            result = benchmark_solver(
                config,
                solver_name,
                _make_solver_factory(solver_name, matrix),
                answers,
                matrix,
                split_name=split_name,
                seed=seed,
                progress=progress,
            )
            all_results.append(result)
            metrics = compute_group_metrics([result])
            _print(
                f"  done: win_rate={metrics.win_rate:.1%}, "
                f"mean_attempts_penalty={metrics.mean_attempts_with_failure_penalty:.3f}, "
                f"duration={result.duration_s:.1f}s"
            )

    results_path = output / "results.json"
    from evaluation.protocol import save_results

    save_results(all_results, results_path)
    summary_path = generate_report(all_results, output, title=f"Baseline report: {config.name}")
    _print(f"\nResults: {results_path}")
    _print(f"Summary: {summary_path}")
    return 0


def command_play(args: argparse.Namespace) -> int:
    config = load_game_config(args.config)
    matrix = _load_matrix(config, use_cache=not args.no_cache)
    game = WordleGame(config, matrix)
    answer = args.answer or secrets.choice(config.answer_words)
    state = game.reset(answer)
    _print(f"Playing {config.name}. You have {config.max_attempts} attempts.")
    _print(
        f"Answer dictionary: {config.n_answers} words; guess dictionary: {config.n_guesses} words."
    )

    while not state.is_over:
        _print(
            f"\nAttempt {state.attempts_used + 1}/{config.max_attempts}; "
            f"candidates remaining: {state.n_candidates}"
        )
        try:
            guess = input("Guess: ").strip()
        except EOFError:
            _print("\nInput closed.")
            return 1
        if not guess:
            continue
        try:
            result = game.step(guess)
        except WordleAIError as exc:
            _print(f"  {exc}")
            continue
        _print(f"  {result.record.word}  {_display_pattern(result.record.pattern_str)}")
        if result.status.value == "won":
            _print(f"\nSolved in {len(game.guesses)} attempts!")
        elif result.status.value == "lost":
            _print(f"\nOut of attempts. The answer was {game.answer!r}.")
        state = game.state
    return 0


def command_solve(args: argparse.Namespace) -> int:
    config = load_game_config(args.config)
    matrix = _load_matrix(config, use_cache=not args.no_cache)
    answer = args.answer
    solver = _make_solver_factory(args.solver, matrix)(args.seed)
    episode = run_episode(config, solver, answer, matrix)
    _print(f"Solver: {args.solver}; answer: {answer!r}")
    for step, (guess, pattern, remaining) in enumerate(
        zip(episode.guesses, episode.patterns, episode.candidates_after, strict=True), start=1
    ):
        _print(f"{step}. {guess}  {_display_pattern(pattern)}  candidates={remaining}")
    _print(f"Result: {episode.status} in {episode.attempts} attempts")
    return 0 if episode.solved else 1


def command_cache_clear(args: argparse.Namespace) -> int:
    target = Path(args.cache_dir) if args.cache_dir else default_cache_dir()
    removed = clear_cache(target)
    _print(f"Removed {removed} cache files from {target}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)

    check = subparsers.add_parser("config-check", help="validate a game config and print metadata")
    check.add_argument("--config", required=True)
    check.set_defaults(func=command_config_check)

    benchmark = subparsers.add_parser("benchmark", help="run algorithmic baselines")
    benchmark.add_argument("--experiment", help="experiment YAML (paths relative to repo root)")
    benchmark.add_argument("--config", help="game config YAML (overrides experiment)")
    benchmark.add_argument("--split", choices=["train", "validation", "test"])
    benchmark.add_argument("--solvers", nargs="+", choices=list(SOLVER_NAMES))
    benchmark.add_argument("--seed", type=int, help="override split/evaluation seed")
    benchmark.add_argument("--limit", type=int, help="evaluate only the first N answers")
    benchmark.add_argument("--output", help="output directory")
    benchmark.add_argument("--no-cache", action="store_true", help="rebuild the pattern matrix")
    benchmark.set_defaults(func=command_benchmark)

    play = subparsers.add_parser("play", help="play an interactive game")
    play.add_argument("--config", default="configs/games/en_5_normal.yaml")
    play.add_argument("--answer", help="hidden answer (must be in the answer dictionary)")
    play.add_argument("--no-cache", action="store_true")
    play.set_defaults(func=command_play)

    solve = subparsers.add_parser("solve", help="let a solver play one answer")
    solve.add_argument("--config", default="configs/games/en_5_normal.yaml")
    solve.add_argument("--answer", required=True)
    solve.add_argument("--solver", choices=list(SOLVER_NAMES), default="b3_greedy_entropy")
    solve.add_argument("--seed", type=int, default=42)
    solve.add_argument("--no-cache", action="store_true")
    solve.set_defaults(func=command_solve)

    clear = subparsers.add_parser("cache-clear", help="delete cached pattern matrices")
    clear.add_argument("--cache-dir")
    clear.set_defaults(func=command_cache_clear)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except WordleAIError as exc:
        _print(f"Error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())

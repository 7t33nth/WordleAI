"""Command-line entry point for the Wordle AI research platform."""

from __future__ import annotations

import argparse
import secrets
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path

import numpy as np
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


def _split_ratios(experiment: dict) -> tuple[float, float, float]:
    split_config = experiment.get("split", {})
    ratios_raw = split_config.get("ratios")
    if ratios_raw:
        return (
            float(ratios_raw["train"]),
            float(ratios_raw["validation"]),
            float(ratios_raw["test"]),
        )
    return (
        float(split_config.get("train", 0.70)),
        float(split_config.get("validation", 0.15)),
        float(split_config.get("test", 0.15)),
    )


def _load_game_and_split(args: argparse.Namespace):
    """Load a game config and its locked split from CLI/experiment settings."""
    root = default_project_root()
    experiment: dict = {}
    experiment_path = getattr(args, "experiment", None)
    if experiment_path:
        experiment = _load_experiment(Path(experiment_path))
    config_value = getattr(args, "config", None) or experiment.get("game")
    if not config_value:
        config_value = "configs/games/en_5_normal.yaml"
    config = load_game_config(root / str(config_value))
    split_seed = int(
        getattr(args, "split_seed", None) or experiment.get("split", {}).get("seed", 42)
    )
    split = get_or_create_split(config, seed=split_seed, ratios=_split_ratios(experiment))
    return root, config, split, experiment


def _output_path(root: Path, value: str | None, default: str) -> Path:
    destination = Path(value or default)
    return destination if destination.is_absolute() else root / destination


def _training_overrides(
    base: dict,
    *,
    epochs: int | None = None,
    batch_size: int | None = None,
    learning_rate: float | None = None,
    device: str | None = None,
    seed: int | None = None,
    max_batches: int | None = None,
) -> dict:
    payload = dict(base)
    if epochs is not None:
        payload["epochs"] = epochs
    if batch_size is not None:
        payload["batch_size"] = batch_size
    if learning_rate is not None:
        payload["learning_rate"] = learning_rate
    if device is not None:
        payload["device"] = device
    if seed is not None:
        payload["seed"] = seed
    if max_batches is not None:
        payload["max_batches_per_epoch"] = max_batches
    return payload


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
    split_seed = int(
        args.split_seed
        if getattr(args, "split_seed", None) is not None
        else split_config.get("seed", 42)
    )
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
        else [int(s) for s in experiment.get("seeds", [split_seed])]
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


def command_env_check(args: argparse.Namespace) -> int:
    try:
        from environment.gym_env import WordleEnv, check_environment
        from environment.observations import FeatureTable
    except ImportError:
        _print("Gymnasium is required for env-check; install with: pip install -e '.[ml]'")
        return 2

    config = load_game_config(args.config)
    matrix = _load_matrix(config, use_cache=not args.no_cache)
    table = FeatureTable(
        config,
        padded_length=args.padded_length,
        length_features=args.length_features,
    )
    env = WordleEnv(config, matrix, answer_pool=config.answer_words, table=table)
    check_environment(env)

    options = {"answer": args.answer} if args.answer else None
    observation, _info = env.reset(seed=args.seed, options=options)
    mask = env.action_masks()
    legal = np.flatnonzero(mask)
    if legal.size == 0:
        raise SystemExit("The environment exposes no legal actions after reset")
    action = int(legal[0])
    _, reward, terminated, truncated, step_info = env.step(action)

    _print(f"Environment check passed for {config.describe()}")
    _print(f"  observation shape: {observation.shape}")
    _print(f"  action space: {env.action_space}")
    _print(f"  legal actions at reset: {legal.size}/{config.n_guesses}")
    _print(
        f"  sample step: action={action} ({config.guess_words[action]!r}), "
        f"reward={reward:.3f}, terminated={terminated}, truncated={truncated}"
    )
    _print(f"  step status: {step_info['status']}, candidates={step_info['candidates_remaining']}")
    env.close()
    return 0


def command_bc_generate(args: argparse.Namespace) -> int:
    root, config, split, experiment = _load_game_and_split(args)
    answers = split.words(args.split)
    if args.limit:
        answers = answers[: int(args.limit)]
    expert_name = args.expert or experiment.get("expert", "b4_entropy_candidate_tiebreak")
    seed = int(args.seed if args.seed is not None else experiment.get("expert_seed", 42))
    output = _output_path(
        root,
        args.output,
        f"data/bc/{config.name}/{args.split}.npz",
    )

    try:
        from environment.observations import FeatureTable
        from solvers.imitation import generate_bc_dataset
    except ImportError as exc:  # pragma: no cover - NumPy-only path
        _print(f"Missing dependency for BC generation: {exc}")
        return 2

    matrix = _load_matrix(config, use_cache=not args.no_cache)
    table = FeatureTable(
        config,
        padded_length=args.padded_length,
        length_features=args.length_features,
    )
    expert_factory = _make_solver_factory(expert_name, matrix)

    _print(f"BC generation: {config.describe()}")
    _print(f"  split={args.split}, answers={len(answers)}, expert={expert_name}, seed={seed}")

    def progress(done: int, total: int, samples: int) -> None:
        if done == total or done % 25 == 0:
            _print(f"  {done}/{total} answers, {samples} samples")

    dataset = generate_bc_dataset(
        config,
        matrix,
        answers,
        expert_factory=expert_factory,
        table=table,
        split_name=args.split,
        seed=seed,
        progress=progress,
    )
    dataset.save(output)
    _print(f"Saved {dataset.n_samples} samples from {dataset.n_episodes} episodes to {output}")
    _print(
        "  Use only the train split for BC training; validation/test splits may be "
        "generated separately for monitoring and final evaluation."
    )
    return 0


def _load_dataset_for(config, path: str, table):
    """Load a dataset and validate it against an explicit (possibly padded) table."""
    from solvers.imitation import ExpertDataset

    dataset = ExpertDataset.load(path)
    if dataset.metadata.get("config_fingerprint") != config.dictionary_fingerprint:
        raise ValueError(f"BC dataset {path} was generated for a different game configuration")
    dataset.validate_against(table)
    return dataset


def command_bc_train(args: argparse.Namespace) -> int:
    experiment: dict = {}
    if args.experiment:
        experiment = _load_experiment(Path(args.experiment))
    config_value = args.config or experiment.get("game") or "configs/games/en_5_normal.yaml"
    config = load_game_config(config_value)
    training_data = _training_overrides(
        experiment.get("training", {}),
        epochs=args.epochs,
        batch_size=args.batch_size,
        learning_rate=args.learning_rate,
        device=args.device,
        seed=args.seed,
        max_batches=args.max_batches,
    )

    try:
        from environment.observations import FeatureTable
        from solvers.imitation import BCTrainingConfig, train_bc
    except ImportError:
        _print("PyTorch is required for BC training; install with: pip install -e '.[ml]'")
        return 2

    table = FeatureTable(
        config,
        padded_length=args.padded_length,
        length_features=args.length_features,
    )
    dataset = _load_dataset_for(config, args.dataset, table)
    validation_dataset = (
        _load_dataset_for(config, args.validation_dataset, table)
        if args.validation_dataset
        else None
    )
    training = BCTrainingConfig.from_dict(training_data)
    default_output = experiment.get("output") or f"models/bc_{config.name}"
    output = _output_path(default_project_root(), args.output, default_output)

    _print(f"BC training: {config.describe()}")
    _print(
        f"  train_samples={dataset.n_samples}, val_samples="
        f"{validation_dataset.n_samples if validation_dataset else 0}, "
        f"device={training.device}, epochs={training.epochs}"
    )

    def progress(epoch: int, total_epochs: int, entry: dict) -> None:
        train = entry["train"]
        message = (
            f"  epoch {epoch}/{total_epochs}: train_loss={train['loss']:.4f}, "
            f"train_acc={train['accuracy']:.3f}"
        )
        if "validation" in entry:
            validation = entry["validation"]
            message += f", val_loss={validation['loss']:.4f}, val_acc={validation['accuracy']:.3f}"
        _print(message)

    metrics = train_bc(
        config,
        dataset,
        output,
        validation_dataset=validation_dataset,
        training=training,
        table=table,
        init_checkpoint=args.init_checkpoint,
        progress=progress,
    )
    _print(f"Saved BC checkpoint to {metrics['checkpoint']}")
    _print(f"Best epoch: {metrics['best_epoch']} (monitor loss {metrics['best_monitor_loss']:.4f})")
    return 0


def _parse_config_dataset_pairs(values: list[str] | None) -> list[tuple[Path, Path]]:
    pairs: list[tuple[Path, Path]] = []
    for value in values or []:
        config_value, separator, dataset_value = value.partition("=")
        if not separator or not config_value.strip() or not dataset_value.strip():
            raise SystemExit(
                f"Expected GAME_CONFIG=DATASET, got {value!r}; "
                "for example configs/games/en_4_normal.yaml=data/bc/en_4_normal/train.npz"
            )
        pairs.append((Path(config_value.strip()), Path(dataset_value.strip())))
    return pairs


def command_bc_train_multi(args: argparse.Namespace) -> int:
    root = default_project_root()
    experiment: dict = {}
    if args.experiment:
        experiment = _load_experiment(Path(args.experiment))
    training_data = _training_overrides(
        experiment.get("training", {}),
        epochs=args.epochs,
        batch_size=args.batch_size,
        learning_rate=args.learning_rate,
        device=args.device,
        seed=args.seed,
        max_batches=args.max_batches,
    )

    try:
        from environment.observations import FeatureTable
        from solvers.imitation import BCTrainingConfig, train_multilength_bc
    except ImportError:
        _print("PyTorch is required for BC training; install with: pip install -e '.[ml]'")
        return 2

    train_pairs = _parse_config_dataset_pairs(args.train)
    validation_pairs = _parse_config_dataset_pairs(args.validation)
    if not train_pairs:
        raise SystemExit("Provide at least one --train GAME_CONFIG=DATASET pair")

    def resolve(value: Path) -> Path:
        return value if value.is_absolute() else root / value

    configs = [load_game_config(resolve(path)) for path, _ in train_pairs]
    validation_configs = [load_game_config(resolve(path)) for path, _ in validation_pairs]
    all_configs = configs + validation_configs
    padded_length = args.padded_length or max(config.word_length for config in all_configs)
    length_features = args.length_features
    tables = [
        FeatureTable(config, padded_length=padded_length, length_features=length_features)
        for config in all_configs
    ]

    datasets = [
        (config, _load_dataset_for(config, str(resolve(dataset_path)), table))
        for config, (_, dataset_path), table in zip(
            configs, train_pairs, tables[: len(train_pairs)], strict=True
        )
    ]
    validation_datasets = [
        (config, _load_dataset_for(config, str(resolve(dataset_path)), table))
        for config, (_, dataset_path), table in zip(
            validation_configs, validation_pairs, tables[len(train_pairs) :], strict=True
        )
    ]

    training = BCTrainingConfig.from_dict(training_data)
    default_output = experiment.get("output") or "models/bc_multilength"
    output = _output_path(root, args.output, default_output)

    _print("BC multi-length training")
    for config, dataset in datasets:
        _print(
            f"  train: {config.name} (L={config.word_length}, guesses={config.n_guesses}, "
            f"samples={dataset.n_samples})"
        )
    for config, dataset in validation_datasets:
        _print(
            f"  validation: {config.name} (L={config.word_length}, "
            f"guesses={config.n_guesses}, samples={dataset.n_samples})"
        )
    _print(
        f"  padded_length={padded_length}, length_features={tables[0].length_features}, "
        f"observation_dim={tables[0].observation_dim}, device={training.device}"
    )

    def progress(epoch: int, total_epochs: int, entry: dict) -> None:
        train = entry["train"]
        message = (
            f"  epoch {epoch}/{total_epochs}: train_loss={train['loss']:.4f}, "
            f"train_acc={train['accuracy']:.3f}"
        )
        if "validation" in entry:
            validation = entry["validation"]
            message += f", val_loss={validation['loss']:.4f}, val_acc={validation['accuracy']:.3f}"
        _print(message)

    metrics = train_multilength_bc(
        datasets,
        output,
        validation_datasets=validation_datasets or None,
        training=training,
        tables=tables,
        progress=progress,
    )
    _print(f"Saved BC checkpoint to {metrics['checkpoint']}")
    _print(f"Best epoch: {metrics['best_epoch']} (monitor loss {metrics['best_monitor_loss']:.4f})")
    return 0


def command_evaluate(args: argparse.Namespace) -> int:
    root, config, split, _ = _load_game_and_split(args)
    answers = split.words(args.split)
    if args.limit:
        answers = answers[: int(args.limit)]
    model_path = Path(args.model)
    if not model_path.is_absolute():
        model_path = root / model_path
    matrix = _load_matrix(config, use_cache=not args.no_cache)

    try:
        from environment.observations import FeatureTable
    except ImportError:
        _print("The environment package is unavailable")
        return 2

    if args.kind == "bc":
        try:
            from solvers.policy import CandidateScorerSolver
        except ImportError:
            _print("PyTorch is required for BC evaluation; install with: pip install -e '.[ml]'")
            return 2
        base = CandidateScorerSolver.from_checkpoint(
            config,
            model_path,
            device=args.device,
            deterministic=not args.stochastic,
            seed=args.seed,
        )
        table = base.table

        def factory(episode_seed_value: int):
            return CandidateScorerSolver(
                config,
                base.model,
                base.scorer_config,
                table=base.table,
                device=base.device,
                deterministic=base.deterministic,
                temperature=base.temperature,
                seed=episode_seed_value,
            )

        solver_name = "bc_candidate_scorer"
    else:
        table = FeatureTable(config)
        try:
            from solvers.ppo_training import MaskablePPOSolver, load_ppo_model
        except ImportError:
            _print(
                "Stable-Baselines3 and sb3-contrib are required for PPO evaluation; "
                "install with: pip install -e '.[ml]'"
            )
            return 2
        model = load_ppo_model(model_path, device=args.device)

        def factory(episode_seed_value: int):
            return MaskablePPOSolver(
                config,
                model,
                table=table,
                deterministic=True,
                seed=episode_seed_value,
            )

        solver_name = "ppo_maskable"

    _print(f"Evaluating {solver_name} on {config.describe()}")
    _print(f"  split={args.split}, answers={len(answers)}, seed={args.seed}")

    result = benchmark_solver(
        config,
        solver_name,
        factory,
        answers,
        matrix,
        split_name=args.split,
        seed=args.seed,
    )
    metrics = compute_group_metrics([result])
    output = _output_path(
        root,
        args.output,
        f"results/agents/{solver_name}_{args.split}",
    )
    from evaluation.protocol import save_results

    save_results([result], output / "results.json")
    summary_path = generate_report([result], output, title=f"{solver_name}: {config.name}")
    _print(
        f"  win_rate={metrics.win_rate:.1%}, "
        f"mean_attempts_penalty={metrics.mean_attempts_with_failure_penalty:.3f}, "
        f"duration={result.duration_s:.1f}s"
    )
    _print(f"Results: {output / 'results.json'}")
    _print(f"Summary: {summary_path}")
    return 0


def command_ppo_train(args: argparse.Namespace) -> int:
    root, config, split, experiment = _load_game_and_split(args)
    ppo_data = dict(experiment.get("training", {}))
    if args.timesteps is not None:
        ppo_data["total_timesteps"] = args.timesteps
    if args.device is not None:
        ppo_data["device"] = args.device
    if args.seed is not None:
        ppo_data["seed"] = args.seed
    if args.tensorboard_log is not None:
        ppo_data["tensorboard_log"] = args.tensorboard_log
    reward_data = dict(experiment.get("reward", {}))

    try:
        from environment.gym_env import RewardConfig
        from environment.observations import FeatureTable
        from solvers.imitation import ExpertDataset
        from solvers.ppo_training import PPOConfig, train_maskable_ppo
    except ImportError:
        _print(
            "Gymnasium, PyTorch and sb3-contrib are required for PPO training; "
            "install with: pip install -e '.[ml]'"
        )
        return 2

    ppo = PPOConfig.from_dict(ppo_data)
    reward = RewardConfig(**reward_data)
    table = FeatureTable(config)
    matrix = _load_matrix(config, use_cache=not args.no_cache)

    bc_dataset = None
    if not args.no_bc:
        bc_value = args.bc_dataset or experiment.get("bc_dataset")
        if bc_value:
            bc_path = Path(bc_value)
            if not bc_path.is_absolute():
                bc_path = root / bc_path
            bc_dataset = ExpertDataset.load(bc_path, config)
            _print(
                f"Loaded BC warm-start dataset: {bc_dataset.n_samples} samples "
                f"from {bc_dataset.n_episodes} episodes"
            )
        else:
            _print("No BC dataset supplied; PPO will train from scratch")

    output = _output_path(
        root,
        args.output,
        experiment.get("output") or f"models/ppo_{config.name}",
    )
    _print(
        f"PPO training: {config.describe()} | train_answers={len(split.train)}, "
        f"validation_answers={len(split.validation)}"
    )
    summary = train_maskable_ppo(
        config,
        matrix,
        output,
        train_answers=split.train,
        eval_answers=split.validation,
        ppo=ppo,
        reward=reward,
        bc_dataset=bc_dataset,
        table=table,
    )
    validation = summary["validation"]
    _print(
        f"Validation win_rate={validation['win_rate']:.1%} on {validation['n_episodes']} episodes"
    )
    _print(f"Model: {summary['model_path']}")
    _print(f"Summary: {output / 'ppo_training.json'}")
    return 0


def command_ui(args: argparse.Namespace) -> int:
    try:
        import streamlit  # noqa: F401
    except ImportError:
        _print("Streamlit is required for the UI; install with: pip install -e '.[ui]'")
        return 2

    app_path = default_project_root() / "ui" / "app.py"
    command = [
        sys.executable,
        "-m",
        "streamlit",
        "run",
        str(app_path),
        "--server.port",
        str(args.port),
    ]
    if args.headless:
        command.extend(["--server.headless", "true"])
    return int(subprocess.run(command, check=False).returncode)


def command_serve(args: argparse.Namespace) -> int:
    try:
        import uvicorn
    except ImportError:
        _print("FastAPI and uvicorn are required; install with: pip install -e '.[product]'")
        return 2
    uvicorn.run(
        "api.main:create_app",
        factory=True,
        host=args.host,
        port=args.port,
        reload=args.reload,
        log_level=args.log_level,
    )
    return 0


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
    benchmark.add_argument(
        "--seed", type=int, help="solver evaluation seed (does not change the split)"
    )
    benchmark.add_argument(
        "--split-seed",
        type=int,
        help="locked split seed (default: experiment split seed or 42)",
    )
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

    env_check = subparsers.add_parser(
        "env-check", help="validate the Gymnasium environment with gymnasium's checker"
    )
    env_check.add_argument("--config", default="configs/games/en_5_normal.yaml")
    env_check.add_argument("--answer", help="explicit answer for the sample reset")
    env_check.add_argument("--seed", type=int, default=42)
    env_check.add_argument(
        "--padded-length",
        type=int,
        help="pad words to this length for multi-length observations",
    )
    env_check.add_argument(
        "--length-features",
        type=int,
        choices=[0, 2],
        help="number of explicit word-length scalars (default: 2 when padded)",
    )
    env_check.add_argument("--no-cache", action="store_true")
    env_check.set_defaults(func=command_env_check)

    bc_generate = subparsers.add_parser(
        "bc-generate", help="generate expert trajectories for Behavioral Cloning"
    )
    bc_generate.add_argument("--experiment", help="experiment YAML (paths relative to repo root)")
    bc_generate.add_argument("--config", help="game config YAML (overrides experiment)")
    bc_generate.add_argument("--split", choices=["train", "validation", "test"], default="train")
    bc_generate.add_argument("--output", help="output .npz path")
    bc_generate.add_argument("--expert", choices=list(SOLVER_NAMES), help="expert solver")
    bc_generate.add_argument("--seed", type=int, help="expert episode seed")
    bc_generate.add_argument("--split-seed", type=int, help="locked split seed")
    bc_generate.add_argument("--limit", type=int, help="generate only the first N answers")
    bc_generate.add_argument(
        "--padded-length",
        type=int,
        help="pad words to this length for multi-length models",
    )
    bc_generate.add_argument(
        "--length-features",
        type=int,
        choices=[0, 2],
        help="number of explicit word-length scalars (default: 2 when padded)",
    )
    bc_generate.add_argument("--no-cache", action="store_true")
    bc_generate.set_defaults(func=command_bc_generate)

    bc_train = subparsers.add_parser("bc-train", help="train the candidate-conditioned BC scorer")
    bc_train.add_argument("--config", help="game config YAML (overrides experiment)")
    bc_train.add_argument("--experiment", help="experiment YAML with a training section")
    bc_train.add_argument("--dataset", required=True, help="train BC dataset .npz")
    bc_train.add_argument("--validation-dataset", help="validation BC dataset .npz")
    bc_train.add_argument("--output", help="output directory")
    bc_train.add_argument("--epochs", type=int)
    bc_train.add_argument("--batch-size", type=int)
    bc_train.add_argument("--learning-rate", type=float)
    bc_train.add_argument("--device", help="auto, cpu or cuda")
    bc_train.add_argument("--seed", type=int)
    bc_train.add_argument("--max-batches", type=int, help="limit batches per epoch")
    bc_train.add_argument(
        "--init-checkpoint",
        help="initialize from an existing scorer checkpoint (few-shot adaptation)",
    )
    bc_train.add_argument(
        "--padded-length",
        type=int,
        help="pad words to this length (default: the game word length)",
    )
    bc_train.add_argument(
        "--length-features",
        type=int,
        choices=[0, 2],
        help="number of explicit word-length scalars (default: 2 when padded)",
    )
    bc_train.set_defaults(func=command_bc_train)

    bc_train_multi = subparsers.add_parser(
        "bc-train-multi",
        help="train one BC scorer over several word lengths",
    )
    bc_train_multi.add_argument("--experiment", help="experiment YAML with a training section")
    bc_train_multi.add_argument(
        "--train",
        action="append",
        metavar="GAME_CONFIG=DATASET",
        help="repeatable training pair, for example configs/games/en_4_normal.yaml=data.npz",
    )
    bc_train_multi.add_argument(
        "--validation",
        action="append",
        metavar="GAME_CONFIG=DATASET",
        help="repeatable validation pair with the same GAME_CONFIG=DATASET syntax",
    )
    bc_train_multi.add_argument("--output", help="output directory")
    bc_train_multi.add_argument("--epochs", type=int)
    bc_train_multi.add_argument("--batch-size", type=int)
    bc_train_multi.add_argument("--learning-rate", type=float)
    bc_train_multi.add_argument("--device", help="auto, cpu or cuda")
    bc_train_multi.add_argument("--seed", type=int)
    bc_train_multi.add_argument("--max-batches", type=int, help="limit batches per epoch")
    bc_train_multi.add_argument(
        "--padded-length",
        type=int,
        help="pad every word to this length (default: the longest game word length)",
    )
    bc_train_multi.add_argument(
        "--length-features",
        type=int,
        choices=[0, 2],
        help="number of explicit word-length scalars (default: 2 when padded)",
    )
    bc_train_multi.set_defaults(func=command_bc_train_multi)

    evaluate = subparsers.add_parser(
        "evaluate", help="evaluate a BC or PPO agent on a locked split"
    )
    evaluate.add_argument("--kind", choices=["bc", "ppo"], required=True)
    evaluate.add_argument("--model", required=True, help="BC .pt or PPO .zip checkpoint")
    evaluate.add_argument("--config", help="game config YAML (overrides experiment)")
    evaluate.add_argument("--experiment", help="experiment YAML (paths relative to repo root)")
    evaluate.add_argument("--split", choices=["train", "validation", "test"], default="test")
    evaluate.add_argument("--output", help="output directory")
    evaluate.add_argument("--seed", type=int, default=42)
    evaluate.add_argument("--split-seed", type=int, help="locked split seed")
    evaluate.add_argument("--limit", type=int, help="evaluate only the first N answers")
    evaluate.add_argument("--device", default="auto", help="auto, cpu or cuda")
    evaluate.add_argument("--stochastic", action="store_true", help="sample BC actions")
    evaluate.add_argument("--no-cache", action="store_true")
    evaluate.set_defaults(func=command_evaluate)

    ppo_train = subparsers.add_parser("ppo-train", help="train fixed-configuration MaskablePPO")
    ppo_train.add_argument("--experiment", help="experiment YAML (paths relative to repo root)")
    ppo_train.add_argument("--config", help="game config YAML (overrides experiment)")
    ppo_train.add_argument("--output", help="output directory")
    ppo_train.add_argument("--timesteps", type=int)
    ppo_train.add_argument("--seed", type=int)
    ppo_train.add_argument("--split-seed", type=int, help="locked split seed")
    ppo_train.add_argument("--device", help="auto, cpu or cuda")
    ppo_train.add_argument("--bc-dataset", help="optional BC dataset for warm-starting PPO")
    ppo_train.add_argument("--no-bc", action="store_true", help="disable BC warm-start")
    ppo_train.add_argument("--tensorboard-log", help="TensorBoard log directory")
    ppo_train.add_argument("--no-cache", action="store_true")
    ppo_train.set_defaults(func=command_ppo_train)

    ui = subparsers.add_parser("ui", help="launch the Streamlit web application")
    ui.add_argument("--port", type=int, default=8501)
    ui.add_argument("--headless", action="store_true", help="do not open a browser")
    ui.set_defaults(func=command_ui)

    serve = subparsers.add_parser("serve", help="launch the WordleAI PWA product API")
    serve.add_argument("--host", default="127.0.0.1")
    serve.add_argument("--port", type=int, default=8000)
    serve.add_argument("--reload", action="store_true")
    serve.add_argument("--log-level", default="info")
    serve.set_defaults(func=command_serve)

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

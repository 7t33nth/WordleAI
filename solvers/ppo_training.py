"""Fixed-configuration MaskablePPO training and evaluation."""

from __future__ import annotations

import json
import time
from dataclasses import asdict, dataclass, fields
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np

from environment.observations import FeatureTable
from evaluation.protocol import BenchmarkResult, benchmark_solver
from evaluation.report import generate_report
from solvers.base import Solver
from wordle.errors import IllegalGuessError
from wordle.game import GameStateView

if TYPE_CHECKING:  # pragma: no cover - typing only
    from environment.gym_env import RewardConfig
    from solvers.imitation import ExpertDataset
    from wordle.config import GameConfig
    from wordle.patterns import PatternMatrix

PPO_SCHEMA = "wordle-ai/ppo-training-v1"


@dataclass(frozen=True)
class PPOConfig:
    total_timesteps: int = 200_000
    learning_rate: float = 3e-4
    n_steps: int = 2048
    batch_size: int = 256
    n_epochs: int = 10
    gamma: float = 0.99
    gae_lambda: float = 0.95
    clip_range: float = 0.2
    ent_coef: float = 0.01
    vf_coef: float = 0.5
    max_grad_norm: float = 0.5
    policy_layers: tuple[int, ...] = (256, 256)
    seed: int = 42
    device: str = "auto"
    eval_freq: int = 10_000
    n_eval_episodes: int = 50
    tensorboard_log: str | None = None
    verbose: int = 0
    bc_epochs: int = 5
    bc_batch_size: int = 32
    bc_learning_rate: float = 1e-3
    bc_max_batches_per_epoch: int | None = None

    def __post_init__(self) -> None:
        if self.total_timesteps < 1:
            raise ValueError("total_timesteps must be positive")
        if self.learning_rate <= 0.0:
            raise ValueError("learning_rate must be positive")
        if self.n_steps < 1 or self.batch_size < 1:
            raise ValueError("n_steps and batch_size must be positive")
        if self.batch_size > self.n_steps:
            raise ValueError("batch_size must not exceed n_steps")
        if not self.policy_layers or any(layer < 1 for layer in self.policy_layers):
            raise ValueError("policy_layers must contain positive integers")
        if self.eval_freq < 0:
            raise ValueError("eval_freq must be non-negative")
        if self.bc_epochs < 0:
            raise ValueError("bc_epochs must be non-negative")

    def to_dict(self) -> dict[str, Any]:
        payload = {field.name: getattr(self, field.name) for field in fields(self)}
        payload["policy_layers"] = list(self.policy_layers)
        return payload

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> PPOConfig:
        allowed = {field.name for field in fields(cls)}
        unknown = set(data) - allowed
        if unknown:
            raise ValueError(f"Unknown PPO config keys: {sorted(unknown)}")
        payload = dict(data)
        if "policy_layers" in payload:
            payload["policy_layers"] = tuple(int(layer) for layer in payload["policy_layers"])
        return cls(**payload)


class MaskablePPOSolver(Solver):
    """Adapter exposing a trained ``MaskablePPO`` model as a Solver."""

    name = "pp_maskable_ppo"

    def __init__(
        self,
        config: GameConfig,
        model,
        *,
        table: FeatureTable | None = None,
        deterministic: bool = True,
        seed: int | None = None,
    ) -> None:
        super().__init__(seed=seed)
        self.config = config
        self.model = model
        self.table = table if table is not None else FeatureTable(config)
        self.deterministic = deterministic

    def select_guess(self, state: GameStateView) -> str:
        observation = self.table.encode_observation(state)
        action_mask = self.table.legal_action_mask(state)
        action, _ = self.model.predict(
            observation,
            action_masks=action_mask,
            deterministic=self.deterministic,
        )
        action = int(action)
        if not action_mask[action]:
            raise IllegalGuessError(
                f"PPO selected a masked action {action!r} in {self.config.mode!r} mode"
            )
        return self.config.guess_words[action]

    def describe(self) -> dict[str, Any]:
        return {
            "solver": self.name,
            "deterministic": self.deterministic,
        }


def _make_env(
    config: GameConfig,
    matrix: PatternMatrix,
    answers: tuple[str, ...],
    reward: RewardConfig,
    table: FeatureTable,
    seed: int,
):
    from stable_baselines3.common.monitor import Monitor

    from environment.gym_env import WordleEnv

    env = WordleEnv(
        config,
        matrix,
        answer_pool=answers,
        reward=reward,
        table=table,
    )
    env.reset(seed=seed)
    return Monitor(env)


def behavior_clone_maskable_policy(
    model,
    dataset: ExpertDataset,
    table: FeatureTable,
    *,
    epochs: int,
    batch_size: int,
    learning_rate: float,
    max_batches_per_epoch: int | None = None,
    seed: int = 42,
    verbose: bool = False,
) -> dict[str, Any]:
    """Warm-start MaskablePPO's fixed-output policy on expert actions.

    This is the fixed-configuration counterpart of the candidate-conditioned
    BC model.  It trains the same action head that PPO will later fine-tune, so
    ``BC PPO`` is a genuinely BC-initialised run rather than a separate model.
    """
    import torch
    import torch.nn.functional as functional

    dataset.validate_against(table)
    if epochs <= 0:
        return {"enabled": False, "epochs": 0}

    device = model.device
    observations = torch.as_tensor(dataset.observations, dtype=torch.float32, device=device)
    actions = torch.as_tensor(
        dataset.action_indices.astype(np.int64), dtype=torch.long, device=device
    )
    legal_masks = torch.as_tensor(dataset.legal_masks, dtype=torch.bool, device=device)
    n_samples = dataset.n_samples

    optimizer = torch.optim.Adam(model.policy.parameters(), lr=learning_rate)
    generator = torch.Generator().manual_seed(seed)
    model.policy.train()
    history: list[dict[str, float]] = []

    for epoch in range(1, epochs + 1):
        permutation = torch.randperm(n_samples, generator=generator).to(device)
        total_loss = 0.0
        total_correct = 0
        total = 0
        batches = 0
        for start in range(0, n_samples, batch_size):
            if max_batches_per_epoch is not None and batches >= max_batches_per_epoch:
                break
            indices = permutation[start : start + batch_size]
            batch_obs = observations[indices]
            batch_actions = actions[indices]
            batch_mask = legal_masks[indices]

            features = model.policy.extract_features(
                batch_obs,
                model.policy.features_extractor,
            )
            latent_policy, _ = model.policy.mlp_extractor(features)
            logits = model.policy.action_net(latent_policy)
            logits = logits.masked_fill(~batch_mask, float("-inf"))
            loss = functional.cross_entropy(logits, batch_actions)

            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.policy.parameters(), 1.0)
            optimizer.step()

            with torch.no_grad():
                predictions = logits.argmax(dim=-1)
                total_correct += int((predictions == batch_actions).sum().item())
                total_loss += float(loss.detach().cpu()) * int(batch_actions.shape[0])
                total += int(batch_actions.shape[0])
                batches += 1

        metrics = {
            "epoch": float(epoch),
            "loss": total_loss / max(total, 1),
            "accuracy": total_correct / max(total, 1),
        }
        history.append(metrics)
        if verbose:
            print(
                f"  BC warm-start epoch {epoch}/{epochs}: "
                f"loss={metrics['loss']:.4f}, accuracy={metrics['accuracy']:.3f}",
                flush=True,
            )

    model.policy.train()
    return {
        "enabled": True,
        "epochs": epochs,
        "batch_size": batch_size,
        "learning_rate": learning_rate,
        "history": history,
        "final_loss": history[-1]["loss"] if history else None,
        "final_accuracy": history[-1]["accuracy"] if history else None,
    }


def train_maskable_ppo(
    config: GameConfig,
    matrix: PatternMatrix,
    output_dir: str | Path,
    *,
    train_answers: tuple[str, ...],
    eval_answers: tuple[str, ...],
    ppo: PPOConfig | None = None,
    reward: RewardConfig | None = None,
    bc_dataset: ExpertDataset | None = None,
    table: FeatureTable | None = None,
    progress: bool = True,
) -> dict[str, Any]:
    """Train MaskablePPO and validate it on a non-test split.

    The test split is deliberately not touched here.  Use the evaluation CLI
    after inspecting validation metrics and learning curves.
    """
    from sb3_contrib import MaskablePPO

    from environment.gym_env import RewardConfig

    ppo = ppo if ppo is not None else PPOConfig()
    reward = reward if reward is not None else RewardConfig()
    table = table if table is not None else FeatureTable(config)
    destination = Path(output_dir)
    destination.mkdir(parents=True, exist_ok=True)

    from stable_baselines3.common.vec_env import DummyVecEnv

    train_env = DummyVecEnv(
        [
            lambda: _make_env(config, matrix, train_answers, reward, table, ppo.seed),
        ]
    )
    eval_env = DummyVecEnv(
        [
            lambda: _make_env(config, matrix, eval_answers, reward, table, ppo.seed + 1),
        ]
    )

    tensorboard_log = ppo.tensorboard_log
    if tensorboard_log is None:
        tensorboard_log = str(destination / "tensorboard")
    model = MaskablePPO(
        "MlpPolicy",
        train_env,
        learning_rate=ppo.learning_rate,
        n_steps=ppo.n_steps,
        batch_size=ppo.batch_size,
        n_epochs=ppo.n_epochs,
        gamma=ppo.gamma,
        gae_lambda=ppo.gae_lambda,
        clip_range=ppo.clip_range,
        ent_coef=ppo.ent_coef,
        vf_coef=ppo.vf_coef,
        max_grad_norm=ppo.max_grad_norm,
        policy_kwargs={"net_arch": list(ppo.policy_layers)},
        tensorboard_log=tensorboard_log,
        seed=ppo.seed,
        device=ppo.device,
        verbose=ppo.verbose,
    )

    bc_metrics: dict[str, Any] | None = None
    if bc_dataset is not None and ppo.bc_epochs > 0:
        bc_metrics = behavior_clone_maskable_policy(
            model,
            bc_dataset,
            table,
            epochs=ppo.bc_epochs,
            batch_size=ppo.bc_batch_size,
            learning_rate=ppo.bc_learning_rate,
            max_batches_per_epoch=ppo.bc_max_batches_per_epoch,
            seed=ppo.seed,
            verbose=progress,
        )

    callbacks = []
    if ppo.eval_freq > 0:
        try:
            from sb3_contrib.common.maskable.callbacks import MaskableEvalCallback

            callback = MaskableEvalCallback(
                eval_env,
                best_model_save_path=str(destination / "best"),
                log_path=str(destination / "eval"),
                eval_freq=max(ppo.eval_freq, ppo.n_steps),
                n_eval_episodes=ppo.n_eval_episodes,
                deterministic=True,
                verbose=0,
            )
        except ImportError:  # pragma: no cover - compatibility fallback
            from stable_baselines3.common.callbacks import EvalCallback

            callback = EvalCallback(
                eval_env,
                best_model_save_path=str(destination / "best"),
                log_path=str(destination / "eval"),
                eval_freq=max(ppo.eval_freq, ppo.n_steps),
                n_eval_episodes=ppo.n_eval_episodes,
                deterministic=True,
                verbose=0,
            )
        callbacks.append(callback)

    started = time.perf_counter()
    if progress:
        print(
            f"PPO: timesteps={ppo.total_timesteps}, train_answers={len(train_answers)}, "
            f"eval_answers={len(eval_answers)}, device={ppo.device}",
            flush=True,
        )
    model.learn(total_timesteps=ppo.total_timesteps, callback=callbacks or None, progress_bar=False)
    duration = time.perf_counter() - started

    model_path = destination / "ppo_model.zip"
    model.save(model_path)

    validation = benchmark_solver(
        config,
        "ppo_maskable",
        lambda seed: MaskablePPOSolver(
            config,
            model,
            table=table,
            deterministic=True,
            seed=seed,
        ),
        eval_answers,
        matrix,
        split_name="validation",
        seed=ppo.seed,
    )
    from evaluation.protocol import save_results

    validation_dir = destination / "validation"
    save_results([validation], validation_dir / "results.json")
    generate_report([validation], validation_dir, title=f"PPO validation: {config.name}")

    summary = {
        "schema": PPO_SCHEMA,
        "config_name": config.name,
        "config_fingerprint": config.dictionary_fingerprint,
        "ppo": ppo.to_dict(),
        "reward": asdict(reward),
        "n_train_answers": len(train_answers),
        "n_eval_answers": len(eval_answers),
        "bc_warmstart": bc_metrics,
        "duration_s": duration,
        "model_path": str(model_path),
        "tensorboard_log": tensorboard_log,
        "validation": {
            "solver": validation.solver_name,
            "split": validation.split_name,
            "n_episodes": validation.n_episodes,
            "win_rate": validation.win_rate,
            "wins": validation.wins,
        },
    }
    (destination / "ppo_training.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    return summary


def load_ppo_model(path: str | Path, *, device: str = "auto"):
    from sb3_contrib import MaskablePPO

    return MaskablePPO.load(Path(path), device=device)


def evaluate_ppo_model(
    config: GameConfig,
    model,
    answers: tuple[str, ...],
    matrix: PatternMatrix,
    *,
    split_name: str = "test",
    seed: int = 42,
    table: FeatureTable | None = None,
    deterministic: bool = True,
) -> BenchmarkResult:
    table = table if table is not None else FeatureTable(config)
    return benchmark_solver(
        config,
        "ppo_maskable",
        lambda episode_seed_value: MaskablePPOSolver(
            config,
            model,
            table=table,
            deterministic=deterministic,
            seed=episode_seed_value,
        ),
        answers,
        matrix,
        split_name=split_name,
        seed=seed,
    )

"""Expert trajectory generation and Behavioral Cloning for the scorer.

Only train-split answers may be used to generate BC data.  Each sample stores
the solver-visible observation, the expert's action, the legal-action mask and
the candidate mask.  The candidate mask is needed to recompute candidate
membership relation features during training without replaying games.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Sequence
from dataclasses import dataclass, fields
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np
from numpy.typing import NDArray

from environment.observations import OBSERVATION_VERSION, FeatureTable
from evaluation.protocol import episode_seed
from wordle.errors import EmptyActionMaskError, WordleAIError
from wordle.game import GameStatus, WordleGame

if TYPE_CHECKING:  # pragma: no cover - typing only
    from solvers.base import Solver
    from wordle.config import GameConfig
    from wordle.patterns import PatternMatrix

DATASET_SCHEMA = "wordle-ai/bc-dataset-v1"
TRAINING_SCHEMA = "wordle-ai/bc-training-v1"
MULTILENGTH_TRAINING_SCHEMA = "wordle-ai/bc-training-multilength-v1"


@dataclass
class ExpertDataset:
    """Compressed expert trajectories for one split."""

    observations: NDArray[np.float32]
    action_indices: NDArray[np.int32]
    legal_masks_packed: NDArray[np.uint8]
    candidate_masks_packed: NDArray[np.uint8]
    answer_indices: NDArray[np.int32]
    episode_offsets: NDArray[np.int32]
    metadata: dict[str, Any]

    def __post_init__(self) -> None:
        n_samples = int(self.observations.shape[0])
        if self.observations.ndim != 2:
            raise ValueError("observations must have shape (n_samples, observation_dim)")
        for name, array in (
            ("action_indices", self.action_indices),
            ("answer_indices", self.answer_indices),
        ):
            if array.shape != (n_samples,):
                raise ValueError(f"{name} must have shape ({n_samples},)")
        if self.legal_masks_packed.shape[0] != n_samples:
            raise ValueError("legal_masks_packed has the wrong number of rows")
        if self.candidate_masks_packed.shape[0] != n_samples:
            raise ValueError("candidate_masks_packed has the wrong number of rows")
        if self.episode_offsets.ndim != 1 or self.episode_offsets[0] != 0:
            raise ValueError("episode_offsets must start at zero")
        if int(self.episode_offsets[-1]) != n_samples:
            raise ValueError("episode_offsets must end at n_samples")

    @property
    def n_samples(self) -> int:
        return int(self.observations.shape[0])

    @property
    def n_episodes(self) -> int:
        return int(self.episode_offsets.size - 1)

    @property
    def n_guesses(self) -> int:
        return int(self.metadata["n_guesses"])

    @property
    def n_answers(self) -> int:
        return int(self.metadata["n_answers"])

    @property
    def observation_dim(self) -> int:
        return int(self.observations.shape[1])

    @property
    def legal_masks(self) -> NDArray[np.bool_]:
        return np.unpackbits(self.legal_masks_packed, axis=1)[:, : self.n_guesses].astype(
            np.bool_, copy=False
        )

    @property
    def candidate_masks(self) -> NDArray[np.bool_]:
        return np.unpackbits(self.candidate_masks_packed, axis=1)[:, : self.n_answers].astype(
            np.bool_, copy=False
        )

    def validate_against(self, table: FeatureTable) -> None:
        if int(self.metadata.get("n_guesses", -1)) != table.n_guesses:
            raise ValueError("BC dataset guess count does not match the game configuration")
        if int(self.metadata.get("n_answers", -1)) != table.n_answers:
            raise ValueError("BC dataset answer count does not match the game configuration")
        if int(self.metadata.get("observation_dim", -1)) != table.observation_dim:
            raise ValueError("BC dataset observation dimension does not match this config")
        if int(self.metadata.get("relation_dim", -1)) != table.relation_dim:
            raise ValueError("BC dataset relation dimension does not match this config")
        if self.metadata.get("observation_version") != table.observation_version:
            raise ValueError("BC dataset uses a different observation version")

    def subset_episodes(self, n_episodes: int) -> ExpertDataset:
        """Return the first ``n_episodes`` episodes of this dataset.

        Episode order follows the answer order recorded during generation, so
        nested budgets (5, 10, 25, ...) share exactly the same demonstrations.
        """
        if n_episodes < 1:
            raise ValueError("n_episodes must be positive")
        if n_episodes > self.n_episodes:
            raise ValueError(
                f"Requested {n_episodes} episodes, but the dataset has {self.n_episodes}"
            )
        stop = int(self.episode_offsets[n_episodes])
        metadata = dict(self.metadata)
        metadata["n_episodes"] = n_episodes
        metadata["n_samples"] = stop
        metadata["answers"] = list(metadata.get("answers", []))[:n_episodes]
        metadata["subset_episodes"] = n_episodes
        return ExpertDataset(
            observations=self.observations[:stop].copy(),
            action_indices=self.action_indices[:stop].copy(),
            legal_masks_packed=self.legal_masks_packed[:stop].copy(),
            candidate_masks_packed=self.candidate_masks_packed[:stop].copy(),
            answer_indices=self.answer_indices[:stop].copy(),
            episode_offsets=self.episode_offsets[: n_episodes + 1].copy(),
            metadata=metadata,
        )

    def save(self, path: str | Path) -> Path:
        destination = Path(path)
        if destination.suffix != ".npz":
            destination = destination.with_name(destination.name + ".npz")
        destination.parent.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(
            destination,
            observations=self.observations,
            action_indices=self.action_indices,
            legal_masks_packed=self.legal_masks_packed,
            candidate_masks_packed=self.candidate_masks_packed,
            answer_indices=self.answer_indices,
            episode_offsets=self.episode_offsets,
            metadata_json=np.array(json.dumps(self.metadata, ensure_ascii=False)),
        )
        return destination

    @classmethod
    def load(cls, path: str | Path, config: GameConfig | None = None) -> ExpertDataset:
        source = Path(path)
        if not source.exists():
            raise FileNotFoundError(f"BC dataset not found: {source}")
        with np.load(source, allow_pickle=False) as data:
            metadata = json.loads(str(data["metadata_json"].item()))
            dataset = cls(
                observations=data["observations"].astype(np.float32, copy=False),
                action_indices=data["action_indices"].astype(np.int32, copy=False),
                legal_masks_packed=data["legal_masks_packed"].astype(np.uint8, copy=False),
                candidate_masks_packed=data["candidate_masks_packed"].astype(np.uint8, copy=False),
                answer_indices=data["answer_indices"].astype(np.int32, copy=False),
                episode_offsets=data["episode_offsets"].astype(np.int32, copy=False),
                metadata=metadata,
            )
        if config is not None:
            if metadata.get("config_fingerprint") != config.dictionary_fingerprint:
                raise ValueError("BC dataset was generated for a different game configuration")
            dataset.validate_against(FeatureTable(config))
        return dataset


def generate_bc_dataset(
    config: GameConfig,
    matrix: PatternMatrix,
    answers: Sequence[str],
    *,
    expert_factory: Callable[[int], Solver],
    table: FeatureTable | None = None,
    split_name: str = "train",
    seed: int = 42,
    progress: Callable[[int, int, int], None] | None = None,
) -> ExpertDataset:
    """Play expert episodes and record every decision.

    Parameters
    ----------
    answers:
        Answers from one split.  The caller is responsible for passing only the
        train split when the resulting dataset will train a model.
    expert_factory:
        Callable taking an episode seed and returning a fresh expert solver.
    """
    answer_list = tuple(answers)
    if not answer_list:
        raise ValueError("At least one answer is required to generate BC data")
    unknown = set(answer_list) - set(config.answer_words)
    if unknown:
        raise ValueError(f"Unknown BC answers: {sorted(unknown)[:5]}")

    table = table if table is not None else FeatureTable(config)
    observations: list[NDArray[np.float32]] = []
    actions: list[int] = []
    legal_masks: list[NDArray[np.uint8]] = []
    candidate_masks: list[NDArray[np.uint8]] = []
    answer_indices: list[int] = []
    episode_offsets: list[int] = [0]
    expert_name = "unknown"

    for episode_index, answer in enumerate(answer_list):
        game = WordleGame(config, matrix)
        state = game.reset(answer)
        expert = expert_factory(episode_seed(seed, episode_index))
        expert_name = getattr(expert, "name", type(expert).__name__)
        answer_index = config.answer_index[answer]

        while True:
            legal_mask = table.legal_action_mask(state)
            guess = expert.select_guess(state)
            action = config.guess_index.get(guess)
            if action is None:
                raise WordleAIError(
                    f"Expert selected a word outside the guess dictionary: {guess!r}"
                )
            if not legal_mask[action]:
                raise WordleAIError(f"Expert selected an illegal action: {guess!r}")

            candidate_mask = table.candidate_mask(state.candidate_indices)
            observations.append(table.encode_observation(state))
            actions.append(action)
            legal_masks.append(np.packbits(legal_mask))
            candidate_masks.append(np.packbits(candidate_mask))
            answer_indices.append(answer_index)

            step = game.step(guess)
            if step.status is not GameStatus.IN_PROGRESS:
                break
            state = game.state
            expert.observe(state)

        episode_offsets.append(len(observations))
        if progress is not None:
            progress(episode_index + 1, len(answer_list), len(observations))

    if not observations:
        raise EmptyActionMaskError("Expert generation produced no samples")

    metadata: dict[str, Any] = {
        "schema": DATASET_SCHEMA,
        "observation_version": table.observation_version,
        "config_name": config.name,
        "config_fingerprint": config.dictionary_fingerprint,
        "dataset_version": config.dataset_version,
        "language_id": config.language.language_id,
        "word_length": config.word_length,
        "padded_word_length": table.padded_length,
        "max_attempts": config.max_attempts,
        "mode": config.mode,
        "rule_set": config.rule_set,
        "n_guesses": config.n_guesses,
        "n_answers": config.n_answers,
        "observation_dim": table.observation_dim,
        "relation_dim": table.relation_dim,
        "split_name": split_name,
        "seed": int(seed),
        "expert_name": expert_name,
        "n_episodes": len(answer_list),
        "n_samples": len(observations),
        "created_at": datetime.now(UTC).isoformat(),
        "answers": list(answer_list),
    }
    return ExpertDataset(
        observations=np.stack(observations, axis=0).astype(np.float32, copy=False),
        action_indices=np.asarray(actions, dtype=np.int32),
        legal_masks_packed=np.stack(legal_masks, axis=0).astype(np.uint8, copy=False),
        candidate_masks_packed=np.stack(candidate_masks, axis=0).astype(np.uint8, copy=False),
        answer_indices=np.asarray(answer_indices, dtype=np.int32),
        episode_offsets=np.asarray(episode_offsets, dtype=np.int32),
        metadata=metadata,
    )


@dataclass(frozen=True)
class BCTrainingConfig:
    epochs: int = 30
    batch_size: int = 32
    learning_rate: float = 1e-3
    weight_decay: float = 1e-4
    grad_clip: float = 1.0
    hidden_size: int = 128
    embedding_size: int = 32
    conv_channels: int = 64
    relation_hidden_size: int = 32
    dropout: float = 0.1
    device: str = "auto"
    amp: bool = True
    early_stopping_patience: int = 7
    max_batches_per_epoch: int | None = None
    seed: int = 42

    def __post_init__(self) -> None:
        if self.epochs < 1:
            raise ValueError("epochs must be positive")
        if self.batch_size < 1:
            raise ValueError("batch_size must be positive")
        if self.learning_rate <= 0.0:
            raise ValueError("learning_rate must be positive")
        if self.weight_decay < 0.0:
            raise ValueError("weight_decay must be non-negative")
        if self.grad_clip <= 0.0:
            raise ValueError("grad_clip must be positive")
        if not 0.0 <= self.dropout < 1.0:
            raise ValueError("dropout must be in [0, 1)")
        if self.early_stopping_patience < 1:
            raise ValueError("early_stopping_patience must be positive")
        if self.max_batches_per_epoch is not None and self.max_batches_per_epoch < 1:
            raise ValueError("max_batches_per_epoch must be positive when provided")

    def to_dict(self) -> dict[str, Any]:
        return {field.name: getattr(self, field.name) for field in fields(self)}

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> BCTrainingConfig:
        allowed = {field.name for field in fields(cls)}
        unknown = set(data) - allowed
        if unknown:
            raise ValueError(f"Unknown BC training keys: {sorted(unknown)}")
        return cls(**data)


def _batch_relation_features(
    table: FeatureTable,
    observations: NDArray[np.float32],
    candidate_masks: NDArray[np.bool_],
) -> NDArray[np.float32]:
    all_guesses = np.arange(table.n_guesses, dtype=np.int64)
    return np.stack(
        [
            table.relation_features_from_observation(observation, candidate_mask, all_guesses)
            for observation, candidate_mask in zip(observations, candidate_masks, strict=True)
        ],
        axis=0,
    )


def _run_epoch(
    model,
    optimizer,
    scaler,
    *,
    table: FeatureTable,
    word_ids,
    observations: NDArray[np.float32],
    actions: NDArray[np.int32],
    legal_masks: NDArray[np.bool_],
    candidate_masks: NDArray[np.bool_],
    batch_size: int,
    rng: np.random.Generator,
    device,
    training: bool,
    amp: bool,
    grad_clip: float,
    max_batches: int | None,
) -> dict[str, float]:
    import torch
    import torch.nn.functional as functional

    n_samples = len(observations)
    indices = rng.permutation(n_samples)
    total_loss = 0.0
    total_correct = 0
    total_top5 = 0
    total_invalid = 0
    total = 0
    batches = 0

    for start in range(0, n_samples, batch_size):
        if max_batches is not None and batches >= max_batches:
            break
        batch_indices = indices[start : start + batch_size]
        batch_observations = observations[batch_indices]
        batch_actions = actions[batch_indices]
        batch_legal = legal_masks[batch_indices]
        batch_candidates = candidate_masks[batch_indices]
        relation_features = _batch_relation_features(table, batch_observations, batch_candidates)

        observation_tensor = torch.as_tensor(batch_observations, dtype=torch.float32, device=device)
        action_tensor = torch.as_tensor(batch_actions, dtype=torch.long, device=device)
        legal_tensor = torch.as_tensor(batch_legal, dtype=torch.bool, device=device)
        relation_tensor = torch.as_tensor(relation_features, dtype=torch.float32, device=device)

        use_amp = amp and device.type == "cuda"
        with torch.set_grad_enabled(training):
            with torch.amp.autocast(device_type=device.type, enabled=use_amp):
                logits = model(observation_tensor, word_ids, relation_tensor, legal_tensor)
                loss = functional.cross_entropy(logits, action_tensor)

            if not bool(torch.isfinite(loss).all()):
                raise RuntimeError(
                    "Non-finite BC loss encountered; reduce the learning rate or disable AMP"
                )

            if training:
                optimizer.zero_grad(set_to_none=True)
                scaler.scale(loss).backward()
                scaler.unscale_(optimizer)
                torch.nn.utils.clip_grad_norm_(model.parameters(), grad_clip)
                scaler.step(optimizer)
                scaler.update()

        with torch.no_grad():
            predictions = logits.argmax(dim=-1)
            correct = (predictions == action_tensor).sum().item()
            top_k = min(5, logits.shape[-1])
            top5 = logits.topk(top_k, dim=-1).indices
            top5_correct = (top5 == action_tensor[:, None]).any(dim=-1).sum().item()
            legal_predictions = legal_tensor.gather(1, predictions[:, None]).squeeze(1)
            invalid = (~legal_predictions).sum().item()

        batch_n = int(action_tensor.shape[0])
        total_loss += float(loss.detach().cpu()) * batch_n
        total_correct += int(correct)
        total_top5 += int(top5_correct)
        total_invalid += int(invalid)
        total += batch_n
        batches += 1

    if total == 0:
        raise ValueError("No BC batches were processed")
    return {
        "loss": total_loss / total,
        "accuracy": total_correct / total,
        "top5_accuracy": total_top5 / total,
        "invalid_action_rate": total_invalid / total,
        "n_samples": float(total),
        "n_batches": float(batches),
    }


def _plot_training_curves(history: list[dict[str, Any]], path: Path) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    epochs = np.arange(1, len(history) + 1)
    figure, axes = plt.subplots(1, 2, figsize=(12.0, 4.5))
    axes[0].plot(epochs, [entry["train"]["loss"] for entry in history], label="train")
    if "validation" in history[0]:
        axes[0].plot(epochs, [entry["validation"]["loss"] for entry in history], label="validation")
    axes[0].set_xlabel("epoch")
    axes[0].set_ylabel("cross-entropy loss")
    axes[0].set_title("BC loss")
    axes[0].legend()
    axes[0].grid(alpha=0.3)

    axes[1].plot(epochs, [entry["train"]["accuracy"] for entry in history], label="train")
    if "validation" in history[0]:
        axes[1].plot(
            epochs,
            [entry["validation"]["accuracy"] for entry in history],
            label="validation",
        )
    axes[1].set_xlabel("epoch")
    axes[1].set_ylabel("top-1 accuracy")
    axes[1].set_ylim(0.0, 1.0)
    axes[1].set_title("Expert-action accuracy")
    axes[1].legend()
    axes[1].grid(alpha=0.3)

    figure.tight_layout()
    path.parent.mkdir(parents=True, exist_ok=True)
    figure.savefig(path, dpi=160)
    plt.close(figure)


def train_multilength_bc(
    datasets: Sequence[tuple[GameConfig, ExpertDataset]],
    output_dir: str | Path,
    *,
    validation_datasets: Sequence[tuple[GameConfig, ExpertDataset]] | None = None,
    training: BCTrainingConfig | None = None,
    tables: Sequence[FeatureTable] | None = None,
    progress: Callable[[int, int, dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    """Train one scorer over several word lengths with a shared padded layout.

    Every dataset must have been generated with a :class:`FeatureTable` whose
    ``padded_length`` equals the maximum supported word length.  The model then
    sees a length-conditioned observation and pad-masked word tokens, so action
    scoring remains dynamic: each configuration keeps its own guess dictionary,
    word ids and legal-action mask.
    """
    import torch

    from environment.action_scoring import (
        CandidateScorer,
        ScorerConfig,
        resolve_device,
        save_scorer,
    )

    if not datasets:
        raise ValueError("At least one (config, dataset) pair is required")
    training = training if training is not None else BCTrainingConfig()
    total_datasets = len(datasets) + (
        len(validation_datasets) if validation_datasets is not None else 0
    )
    if tables is None:
        all_configs = [config for config, _ in datasets]
        if validation_datasets is not None:
            all_configs.extend(config for config, _ in validation_datasets)
        padded_length = max(config.word_length for config in all_configs)
        tables = tuple(FeatureTable(config, padded_length=padded_length) for config in all_configs)
    else:
        tables = tuple(tables)
        if len(tables) == len(datasets) and validation_datasets is not None:
            padded_length = tables[0].padded_length
            length_features = tables[0].length_features
            tables = tables + tuple(
                FeatureTable(
                    config,
                    padded_length=padded_length,
                    length_features=length_features,
                )
                for config, _ in validation_datasets
            )
    if len(tables) != total_datasets:
        raise ValueError("tables must have one entry per training and validation dataset")
    if validation_datasets is not None and not validation_datasets:
        raise ValueError("validation_datasets must not be empty when provided")

    reference = tables[0]
    for table in tables:
        if table.observation_dim != reference.observation_dim:
            raise ValueError("All multi-length tables must share the observation dimension")
        if table.relation_dim != reference.relation_dim:
            raise ValueError("All multi-length tables must share the relation dimension")
        if table.vocabulary_size != reference.vocabulary_size:
            raise ValueError("All multi-length tables must share the vocabulary")
        if table.padded_length != reference.padded_length:
            raise ValueError("All multi-length tables must share the padded length")

    for index, (_, dataset) in enumerate(datasets):
        dataset.validate_against(tables[index])
    if validation_datasets is not None:
        offset = len(datasets)
        for index, (_, dataset) in enumerate(validation_datasets):
            dataset.validate_against(tables[offset + index])

    destination = Path(output_dir)
    destination.mkdir(parents=True, exist_ok=True)
    device = resolve_device(training.device)
    torch.manual_seed(training.seed)
    np.random.seed(training.seed)

    scorer_config = ScorerConfig(
        observation_dim=reference.observation_dim,
        relation_dim=reference.relation_dim,
        vocabulary_size=reference.vocabulary_size,
        word_length=reference.padded_length,
        max_word_length=reference.padded_length,
        hidden_size=training.hidden_size,
        embedding_size=training.embedding_size,
        conv_channels=training.conv_channels,
        relation_hidden_size=training.relation_hidden_size,
        dropout=training.dropout,
    )
    model = CandidateScorer(scorer_config).to(device)
    optimizer = torch.optim.AdamW(
        model.parameters(),
        lr=training.learning_rate,
        weight_decay=training.weight_decay,
    )
    amp_enabled = training.amp and device.type == "cuda"
    scaler = torch.amp.GradScaler("cuda", enabled=amp_enabled)

    train_groups = [
        (
            dataset,
            table,
            torch.as_tensor(table.guess_token_ids, dtype=torch.long, device=device),
            dataset.legal_masks,
            dataset.candidate_masks,
            dataset.action_indices.astype(np.int64),
        )
        for (_, dataset), table in zip(datasets, tables[: len(datasets)], strict=True)
    ]
    validation_groups = []
    if validation_datasets is not None:
        offset = len(datasets)
        validation_groups = [
            (
                dataset,
                table,
                torch.as_tensor(table.guess_token_ids, dtype=torch.long, device=device),
                dataset.legal_masks,
                dataset.candidate_masks,
                dataset.action_indices.astype(np.int64),
            )
            for (_, dataset), table in zip(validation_datasets, tables[offset:], strict=True)
        ]

    rng = np.random.default_rng(training.seed)

    def run_groups(groups, *, training_mode: bool) -> dict[str, float]:
        totals: dict[str, float] = {
            "loss": 0.0,
            "accuracy": 0.0,
            "top5_accuracy": 0.0,
            "invalid_action_rate": 0.0,
            "n_samples": 0.0,
            "n_batches": 0.0,
        }
        for dataset, table, word_ids, legal_masks, candidate_masks, actions in groups:
            metrics = _run_epoch(
                model,
                optimizer,
                scaler,
                table=table,
                word_ids=word_ids,
                observations=dataset.observations,
                actions=actions,
                legal_masks=legal_masks,
                candidate_masks=candidate_masks,
                batch_size=training.batch_size,
                rng=rng,
                device=device,
                training=training_mode,
                amp=amp_enabled,
                grad_clip=training.grad_clip,
                max_batches=training.max_batches_per_epoch,
            )
            weight = metrics["n_samples"]
            totals["loss"] += metrics["loss"] * weight
            totals["accuracy"] += metrics["accuracy"] * weight
            totals["top5_accuracy"] += metrics["top5_accuracy"] * weight
            totals["invalid_action_rate"] += metrics["invalid_action_rate"] * weight
            totals["n_samples"] += weight
            totals["n_batches"] += metrics["n_batches"]
        if totals["n_samples"] == 0:
            raise ValueError("No multi-length BC batches were processed")
        for key in ("loss", "accuracy", "top5_accuracy", "invalid_action_rate"):
            totals[key] /= totals["n_samples"]
        return totals

    history: list[dict[str, Any]] = []
    best_monitor = float("inf")
    best_epoch = 0
    best_state: dict[str, Any] | None = None
    epochs_without_improvement = 0

    for epoch in range(1, training.epochs + 1):
        model.train()
        train_metrics = run_groups(train_groups, training_mode=True)
        entry: dict[str, Any] = {"epoch": epoch, "train": train_metrics}
        monitor = train_metrics["loss"]

        if validation_groups:
            model.eval()
            validation_metrics = run_groups(validation_groups, training_mode=False)
            entry["validation"] = validation_metrics
            monitor = validation_metrics["loss"]

        history.append(entry)
        if monitor < best_monitor:
            best_monitor = monitor
            best_epoch = epoch
            best_state = {
                key: value.detach().cpu().clone() for key, value in model.state_dict().items()
            }
            epochs_without_improvement = 0
        else:
            epochs_without_improvement += 1

        if progress is not None:
            progress(epoch, training.epochs, entry)
        if epochs_without_improvement >= training.early_stopping_patience:
            break

    if best_state is None:
        raise RuntimeError("Multi-length BC training finished without a checkpoint")
    model.load_state_dict(best_state)
    model.eval()

    config_metadata = [
        {
            "name": config.name,
            "fingerprint": config.dictionary_fingerprint,
            "word_length": config.word_length,
            "n_guesses": config.n_guesses,
            "n_answers": config.n_answers,
        }
        for config, _ in datasets
    ]
    metadata = {
        "schema": MULTILENGTH_TRAINING_SCHEMA,
        "configs": config_metadata,
        "word_lengths": [item["word_length"] for item in config_metadata],
        "padded_word_length": reference.padded_length,
        "observation_version": reference.observation_version,
        "scorer_config": scorer_config.to_dict(),
        "training": training.to_dict(),
        "best_epoch": best_epoch,
        "best_monitor_loss": best_monitor,
        "datasets": [dataset.metadata for _, dataset in datasets],
        "validation_datasets": (
            [dataset.metadata for _, dataset in validation_datasets]
            if validation_datasets is not None
            else None
        ),
        "device": str(device),
        "parameters": model.parameter_count(),
    }
    checkpoint_path = save_scorer(
        destination / "bc_model.pt",
        model,
        scorer_config,
        metadata=metadata,
    )
    metrics = {
        **metadata,
        "history": history,
        "checkpoint": str(checkpoint_path),
    }
    (destination / "training_metrics.json").write_text(
        json.dumps(metrics, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    _plot_training_curves(history, destination / "training_curves.png")
    return metrics


def train_bc(
    config: GameConfig,
    dataset: ExpertDataset,
    output_dir: str | Path,
    *,
    validation_dataset: ExpertDataset | None = None,
    training: BCTrainingConfig | None = None,
    table: FeatureTable | None = None,
    init_checkpoint: str | Path | None = None,
    progress: Callable[[int, int, dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    """Train the candidate-conditioned scorer by imitation.

    ``init_checkpoint`` loads an existing scorer (for example the multi-length
    model from stage 5) before the first gradient update.  This is the few-shot
    adaptation path: the architecture and vocabulary must match exactly, and
    only the target-configuration demonstrations drive the updates.
    """
    import torch

    from environment.action_scoring import (
        CandidateScorer,
        ScorerConfig,
        resolve_device,
        save_scorer,
    )

    training = training if training is not None else BCTrainingConfig()
    table = table if table is not None else FeatureTable(config)
    dataset.validate_against(table)
    if validation_dataset is not None:
        validation_dataset.validate_against(table)

    destination = Path(output_dir)
    destination.mkdir(parents=True, exist_ok=True)
    device = resolve_device(training.device)
    torch.manual_seed(training.seed)
    np.random.seed(training.seed)

    scorer_config = ScorerConfig(
        observation_dim=table.observation_dim,
        relation_dim=table.relation_dim,
        vocabulary_size=table.vocabulary_size,
        word_length=table.word_length,
        max_word_length=(
            None if table.observation_version == OBSERVATION_VERSION else table.padded_length
        ),
        hidden_size=training.hidden_size,
        embedding_size=training.embedding_size,
        conv_channels=training.conv_channels,
        relation_hidden_size=training.relation_hidden_size,
        dropout=training.dropout,
    )
    model = CandidateScorer(scorer_config).to(device)
    if init_checkpoint is not None:
        from environment.action_scoring import load_scorer

        source_model, source_config, _source_metadata = load_scorer(
            init_checkpoint, map_location=device
        )
        if source_config != scorer_config:
            raise ValueError(
                "Initial checkpoint architecture does not match the target configuration"
            )
        model.load_state_dict(source_model.state_dict())
    optimizer = torch.optim.AdamW(
        model.parameters(),
        lr=training.learning_rate,
        weight_decay=training.weight_decay,
    )
    amp_enabled = training.amp and device.type == "cuda"
    scaler = torch.amp.GradScaler("cuda", enabled=amp_enabled)
    word_ids = torch.as_tensor(table.guess_token_ids, dtype=torch.long, device=device)

    train_legal = dataset.legal_masks
    train_candidates = dataset.candidate_masks
    train_actions = dataset.action_indices.astype(np.int64)
    validation_legal = validation_dataset.legal_masks if validation_dataset else None
    validation_candidates = validation_dataset.candidate_masks if validation_dataset else None
    validation_actions = (
        validation_dataset.action_indices.astype(np.int64)
        if validation_dataset is not None
        else None
    )

    rng = np.random.default_rng(training.seed)
    history: list[dict[str, Any]] = []
    best_monitor = float("inf")
    best_epoch = 0
    best_state: dict[str, Any] | None = None
    epochs_without_improvement = 0

    for epoch in range(1, training.epochs + 1):
        model.train()
        train_metrics = _run_epoch(
            model,
            optimizer,
            scaler,
            table=table,
            word_ids=word_ids,
            observations=dataset.observations,
            actions=train_actions,
            legal_masks=train_legal,
            candidate_masks=train_candidates,
            batch_size=training.batch_size,
            rng=rng,
            device=device,
            training=True,
            amp=amp_enabled,
            grad_clip=training.grad_clip,
            max_batches=training.max_batches_per_epoch,
        )
        entry: dict[str, Any] = {"epoch": epoch, "train": train_metrics}
        monitor = train_metrics["loss"]

        if validation_dataset is not None:
            model.eval()
            validation_metrics = _run_epoch(
                model,
                optimizer,
                scaler,
                table=table,
                word_ids=word_ids,
                observations=validation_dataset.observations,
                actions=validation_actions,
                legal_masks=validation_legal,
                candidate_masks=validation_candidates,
                batch_size=training.batch_size,
                rng=rng,
                device=device,
                training=False,
                amp=amp_enabled,
                grad_clip=training.grad_clip,
                max_batches=training.max_batches_per_epoch,
            )
            entry["validation"] = validation_metrics
            monitor = validation_metrics["loss"]

        history.append(entry)
        if monitor < best_monitor:
            best_monitor = monitor
            best_epoch = epoch
            best_state = {
                key: value.detach().cpu().clone() for key, value in model.state_dict().items()
            }
            epochs_without_improvement = 0
        else:
            epochs_without_improvement += 1

        if progress is not None:
            progress(epoch, training.epochs, entry)
        if epochs_without_improvement >= training.early_stopping_patience:
            break

    if best_state is None:
        raise RuntimeError("BC training finished without a checkpoint")
    model.load_state_dict(best_state)
    model.eval()

    metadata = {
        "schema": TRAINING_SCHEMA,
        "config_name": config.name,
        "config_fingerprint": config.dictionary_fingerprint,
        "observation_version": table.observation_version,
        "scorer_config": scorer_config.to_dict(),
        "training": training.to_dict(),
        "best_epoch": best_epoch,
        "best_monitor_loss": best_monitor,
        "dataset": dataset.metadata,
        "validation_dataset": validation_dataset.metadata if validation_dataset else None,
        "device": str(device),
        "parameters": model.parameter_count(),
    }
    checkpoint_path = save_scorer(
        destination / "bc_model.pt",
        model,
        scorer_config,
        metadata=metadata,
    )
    metrics = {
        **metadata,
        "history": history,
        "checkpoint": str(checkpoint_path),
    }
    (destination / "training_metrics.json").write_text(
        json.dumps(metrics, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    _plot_training_curves(history, destination / "training_curves.png")
    return metrics

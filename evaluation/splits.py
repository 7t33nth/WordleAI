"""Deterministic answer-level train/validation/test splits."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Literal

import numpy as np

from wordle.errors import ConfigError

if TYPE_CHECKING:  # pragma: no cover - typing only
    from wordle.config import GameConfig

SplitName = Literal["train", "validation", "test"]


@dataclass(frozen=True)
class AnswerSplit:
    """A locked, reproducible split of one configuration's answer dictionary."""

    config_name: str
    dictionary_sha256: str
    seed: int
    ratios: tuple[float, float, float]
    train: tuple[str, ...]
    validation: tuple[str, ...]
    test: tuple[str, ...]

    def __post_init__(self) -> None:
        all_words = self.train + self.validation + self.test
        if len(set(all_words)) != len(all_words):
            raise ConfigError("Split subsets overlap or contain duplicates")
        if not self.train or not self.validation or not self.test:
            raise ConfigError("Every split subset must be non-empty")

    @property
    def n_answers(self) -> int:
        return len(self.train) + len(self.validation) + len(self.test)

    def words(self, name: SplitName) -> tuple[str, ...]:
        if name == "train":
            return self.train
        if name == "validation":
            return self.validation
        if name == "test":
            return self.test
        raise ConfigError(f"Unknown split name: {name!r}")

    def to_dict(self) -> dict:
        return {
            "schema": "wordle-ai/split-v1",
            "config_name": self.config_name,
            "dictionary_sha256": self.dictionary_sha256,
            "seed": self.seed,
            "ratios": {
                "train": self.ratios[0],
                "validation": self.ratios[1],
                "test": self.ratios[2],
            },
            "counts": {
                "train": len(self.train),
                "validation": len(self.validation),
                "test": len(self.test),
            },
            "train": list(self.train),
            "validation": list(self.validation),
            "test": list(self.test),
        }

    @classmethod
    def from_dict(cls, data: dict) -> AnswerSplit:
        ratios = data["ratios"]
        return cls(
            config_name=str(data["config_name"]),
            dictionary_sha256=str(data["dictionary_sha256"]),
            seed=int(data["seed"]),
            ratios=(float(ratios["train"]), float(ratios["validation"]), float(ratios["test"])),
            train=tuple(str(word) for word in data["train"]),
            validation=tuple(str(word) for word in data["validation"]),
            test=tuple(str(word) for word in data["test"]),
        )


def _split_sizes(n_answers: int, ratios: tuple[float, float, float]) -> tuple[int, int, int]:
    if n_answers < 3:
        raise ConfigError("At least three answers are required for a three-way split")
    if any(ratio <= 0.0 for ratio in ratios):
        raise ConfigError("All split ratios must be positive")
    if not np.isclose(sum(ratios), 1.0):
        raise ConfigError(f"Split ratios must sum to 1.0; got {sum(ratios)}")

    n_train = max(1, int(n_answers * ratios[0]))
    n_validation = max(1, int(n_answers * ratios[1]))
    n_test = n_answers - n_train - n_validation
    if n_test < 1:
        # Rebalance deterministically while preserving at least one word per set.
        while n_test < 1:
            if n_train >= n_validation and n_train > 1:
                n_train -= 1
            elif n_validation > 1:
                n_validation -= 1
            else:  # pragma: no cover - guarded by n_answers >= 3
                raise ConfigError("Cannot allocate three non-empty splits")
            n_test = n_answers - n_train - n_validation
    return n_train, n_validation, n_test


def make_answer_split(
    config: GameConfig,
    *,
    seed: int = 42,
    ratios: tuple[float, float, float] = (0.70, 0.15, 0.15),
) -> AnswerSplit:
    """Create a deterministic split; the result must then be saved and locked."""
    words = list(config.answer_words)
    n_train, n_validation, _ = _split_sizes(len(words), ratios)
    rng = np.random.default_rng(seed)
    permutation = rng.permutation(len(words))
    train_indices = permutation[:n_train]
    validation_indices = permutation[n_train : n_train + n_validation]
    test_indices = permutation[n_train + n_validation :]

    def selected(indices) -> tuple[str, ...]:
        return tuple(sorted(words[int(index)] for index in indices))

    return AnswerSplit(
        config_name=config.name,
        dictionary_sha256=config.answers.sha256,
        seed=seed,
        ratios=ratios,
        train=selected(train_indices),
        validation=selected(validation_indices),
        test=selected(test_indices),
    )


def save_split(split: AnswerSplit, path: str | Path) -> Path:
    destination = Path(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(
        json.dumps(split.to_dict(), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    return destination


def load_split(path: str | Path, config: GameConfig | None = None) -> AnswerSplit:
    source = Path(path)
    if not source.exists():
        raise ConfigError(f"Split manifest not found: {source}")
    data = json.loads(source.read_text(encoding="utf-8"))
    split = AnswerSplit.from_dict(data)
    if config is not None:
        if split.config_name != config.name:
            raise ConfigError(f"Split belongs to config {split.config_name!r}, not {config.name!r}")
        if split.dictionary_sha256 != config.answers.sha256:
            raise ConfigError("Split was created for a different answer dictionary version")
        unknown = set(split.train + split.validation + split.test) - set(config.answer_words)
        if unknown:
            raise ConfigError(f"Split contains words absent from the config: {sorted(unknown)[:5]}")
    return split


def default_split_path(config: GameConfig, seed: int = 42) -> Path:
    from wordle.config import default_project_root

    return default_project_root() / "results" / "splits" / f"{config.name}_seed{seed}.json"


def get_or_create_split(
    config: GameConfig,
    *,
    seed: int = 42,
    ratios: tuple[float, float, float] = (0.70, 0.15, 0.15),
    path: str | Path | None = None,
) -> AnswerSplit:
    """Load an existing locked split, or create and save one if absent."""
    destination = Path(path) if path is not None else default_split_path(config, seed)
    if destination.exists():
        loaded = load_split(destination, config)
        if loaded.seed != seed:
            raise ConfigError(
                f"Locked split at {destination} uses seed {loaded.seed}, not requested seed {seed}"
            )
        return loaded
    split = make_answer_split(config, seed=seed, ratios=ratios)
    save_split(split, destination)
    return split

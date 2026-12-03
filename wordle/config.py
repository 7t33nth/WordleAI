"""Language and game configuration objects and YAML loaders."""

from __future__ import annotations

import hashlib
import json
import math
import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from functools import cached_property
from pathlib import Path
from typing import Any

import yaml

from .dictionaries import WordDictionary, load_word_dictionary
from .errors import ConfigError
from .normalize import CASE_POLICIES
from .tokenizer import TOKENIZER_POLICIES, split_units

GAME_MODES = frozenset({"normal", "hard", "strict_candidate"})
RULE_SETS = frozenset({"classic_v1", "hard_v1", "strict_candidate_v1"})
MODE_RULE_SETS = {
    "normal": "classic_v1",
    "hard": "hard_v1",
    "strict_candidate": "strict_candidate_v1",
}


def default_project_root() -> Path:
    """Return the application root, independent of how the package was installed.

    ``WORDLE_PROJECT_ROOT`` is the explicit production contract.  Without it the
    function assumes an editable / source checkout next to the package.
    """
    configured = os.getenv("WORDLE_PROJECT_ROOT", "").strip()
    if configured:
        return Path(configured).expanduser().resolve()
    return Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class LanguageConfig:
    """Language normalization and tokenization policy."""

    language_id: str
    alphabet: tuple[str, ...]
    case_policy: str = "lower"
    tokenizer: str = "grapheme"
    letter_variants: tuple[tuple[str, str], ...] = ()

    def __post_init__(self) -> None:
        if not self.language_id:
            raise ConfigError("language_id must not be empty")
        if not self.alphabet:
            raise ConfigError("alphabet must not be empty")
        if len(set(self.alphabet)) != len(self.alphabet):
            raise ConfigError("alphabet contains duplicate symbols")
        if any(not symbol or symbol.isspace() for symbol in self.alphabet):
            raise ConfigError("alphabet symbols must be non-empty and non-whitespace")
        if self.case_policy not in CASE_POLICIES:
            raise ConfigError(f"Unknown case policy: {self.case_policy!r}")
        if self.tokenizer not in TOKENIZER_POLICIES:
            raise ConfigError(f"Unknown tokenizer policy: {self.tokenizer!r}")

        alphabet_set = set(self.alphabet)
        seen_sources: set[str] = set()
        for source, target in self.letter_variants:
            if not source or not target:
                raise ConfigError("letter variant keys and values must be non-empty")
            if source in seen_sources:
                raise ConfigError(f"Duplicate letter variant source: {source!r}")
            if target not in alphabet_set:
                raise ConfigError(
                    f"Letter variant target {target!r} is outside the configured alphabet"
                )
            seen_sources.add(source)

    @cached_property
    def alphabet_set(self) -> frozenset[str]:
        return frozenset(self.alphabet)

    @cached_property
    def alphabet_index(self) -> dict[str, int]:
        return {symbol: index for index, symbol in enumerate(self.alphabet)}

    @cached_property
    def variant_map(self) -> Mapping[str, str]:
        return dict(self.letter_variants)


@dataclass(frozen=True)
class GameConfig:
    """A complete, validated game configuration."""

    name: str
    language: LanguageConfig
    word_length: int
    max_attempts: int
    mode: str
    answers: WordDictionary
    guesses: WordDictionary
    rule_set: str = "classic_v1"
    allow_repeat_guesses: bool = False
    answer_prior: tuple[float, ...] | None = None
    dataset_version: str = ""
    source_path: str | None = None
    metadata: Mapping[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if not self.name:
            raise ConfigError("Game config name must not be empty")
        if self.word_length < 1:
            raise ConfigError("word_length must be positive")
        if self.max_attempts < 1:
            raise ConfigError("max_attempts must be positive")
        if self.mode not in GAME_MODES:
            raise ConfigError(f"Unknown game mode: {self.mode!r}")
        if self.rule_set not in RULE_SETS:
            raise ConfigError(f"Unknown rule set: {self.rule_set!r}")
        expected_rule_set = MODE_RULE_SETS[self.mode]
        if self.rule_set != expected_rule_set:
            raise ConfigError(
                f"Mode {self.mode!r} requires rule set {expected_rule_set!r}; got {self.rule_set!r}"
            )

        if self.answers.role != "answer" or self.guesses.role != "guess":
            raise ConfigError("Dictionary roles are swapped or invalid")
        if self.answers.language_id != self.language.language_id:
            raise ConfigError("Answer dictionary language does not match the configuration")
        if self.guesses.language_id != self.language.language_id:
            raise ConfigError("Guess dictionary language does not match the configuration")
        if self.answers.word_length != self.word_length:
            raise ConfigError("Answer dictionary length does not match word_length")
        if self.guesses.word_length != self.word_length:
            raise ConfigError("Guess dictionary length does not match word_length")

        answer_words = set(self.answers.words)
        guess_words = set(self.guesses.words)
        missing = answer_words - guess_words
        if missing:
            examples = ", ".join(sorted(missing)[:5])
            raise ConfigError(
                "Answer dictionary must be a subset of the guess dictionary; "
                f"{len(missing)} missing words (examples: {examples})"
            )

        if self.answer_prior is not None:
            if len(self.answer_prior) != len(self.answers):
                raise ConfigError("answer_prior length must match the answer dictionary")
            if any(not math.isfinite(p) or p < 0.0 for p in self.answer_prior):
                raise ConfigError("answer_prior values must be finite and non-negative")
            total = sum(self.answer_prior)
            if not math.isclose(total, 1.0, rel_tol=1e-9, abs_tol=1e-9):
                raise ConfigError(f"answer_prior must sum to 1.0; got {total}")

    @cached_property
    def answer_index(self) -> dict[str, int]:
        return self.answers._index

    @cached_property
    def guess_index(self) -> dict[str, int]:
        return self.guesses._index

    @cached_property
    def answer_words(self) -> tuple[str, ...]:
        return self.answers.words

    @cached_property
    def guess_words(self) -> tuple[str, ...]:
        return self.guesses.words

    @property
    def n_answers(self) -> int:
        return len(self.answers)

    @property
    def n_guesses(self) -> int:
        return len(self.guesses)

    @cached_property
    def answer_units(self) -> tuple[tuple[str, ...], ...]:
        return tuple(self.split_word(word) for word in self.answer_words)

    @cached_property
    def guess_units(self) -> tuple[tuple[str, ...], ...]:
        return tuple(self.split_word(word) for word in self.guess_words)

    def split_word(self, word: str) -> tuple[str, ...]:
        """Split a normalized dictionary word into game units."""
        return split_units(word, self.language.tokenizer)

    @cached_property
    def dictionary_fingerprint(self) -> str:
        """Stable fingerprint of everything that affects pattern-matrix content.

        Mode and rule set are deliberately excluded: they change legal actions,
        not the precomputed feedback table.  Keeping them out lets Normal, Hard
        and Strict configurations share one matrix instead of duplicating tens
        of megabytes per mode.
        """
        payload = {
            "language_id": self.language.language_id,
            "alphabet": list(self.language.alphabet),
            "case_policy": self.language.case_policy,
            "tokenizer": self.language.tokenizer,
            "letter_variants": [list(pair) for pair in self.language.letter_variants],
            "word_length": self.word_length,
            "answers_sha256": self.answers.sha256,
            "guesses_sha256": self.guesses.sha256,
            "n_answers": len(self.answers),
            "n_guesses": len(self.guesses),
        }
        encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
        return hashlib.sha256(encoded).hexdigest()

    def describe(self) -> str:
        return (
            f"{self.name}: language={self.language.language_id}, "
            f"length={self.word_length}, mode={self.mode}, "
            f"answers={len(self.answers)}, guesses={len(self.guesses)}, "
            f"max_attempts={self.max_attempts}"
        )


def _read_yaml(path: Path) -> dict[str, Any]:
    if not path.exists():
        raise ConfigError(f"Configuration file not found: {path}")
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:
        raise ConfigError(f"Invalid YAML in {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise ConfigError(f"Configuration must be a mapping: {path}")
    return data


def _require(data: Mapping[str, Any], key: str, path: Path) -> Any:
    if key not in data:
        raise ConfigError(f"Missing required key {key!r} in {path}")
    return data[key]


def _parse_language_data(data: Mapping[str, Any], path: Path) -> LanguageConfig:
    language_id = str(_require(data, "language_id", path))
    alphabet_raw = str(_require(data, "alphabet", path))
    tokenizer = str(data.get("tokenizer", "grapheme"))
    alphabet = split_units(alphabet_raw, tokenizer)
    variants_raw = data.get("letter_variants") or {}
    if not isinstance(variants_raw, dict):
        raise ConfigError(f"letter_variants must be a mapping in {path}")
    variants = tuple((str(source), str(target)) for source, target in variants_raw.items())
    return LanguageConfig(
        language_id=language_id,
        alphabet=alphabet,
        case_policy=str(data.get("case_policy", "lower")),
        tokenizer=tokenizer,
        letter_variants=variants,
    )


def load_language_config(path: str | Path) -> LanguageConfig:
    source = Path(path)
    return _parse_language_data(_read_yaml(source), source)


def _resolve(root: Path, value: str | Path) -> Path:
    candidate = Path(value)
    return candidate if candidate.is_absolute() else root / candidate


def _verify_loaded_hash(dictionary: WordDictionary, expected: str | None, label: str) -> None:
    if expected and dictionary.sha256 != expected:
        raise ConfigError(f"{label} hash mismatch: expected {expected}, got {dictionary.sha256}")


def load_game_config(
    path: str | Path,
    *,
    project_root: str | Path | None = None,
) -> GameConfig:
    """Load a fully validated game configuration from YAML.

    Relative paths in game configs are resolved against ``project_root``
    (the repository root by default). Dictionary file names inside a manifest
    are resolved against the manifest's directory.
    """
    source = Path(path).resolve()
    root = Path(project_root).resolve() if project_root is not None else default_project_root()
    data = _read_yaml(source)

    language_path = _resolve(root, str(_require(data, "language", source)))
    language = load_language_config(language_path)

    word_length = int(_require(data, "word_length", source))
    max_attempts = int(_require(data, "max_attempts", source))
    mode = str(_require(data, "mode", source))
    name = str(_require(data, "name", source))

    manifest_path = _resolve(root, str(_require(data, "manifest", source)))
    manifest = _read_yaml(manifest_path)
    entries = manifest.get("entries")
    if not isinstance(entries, dict) or str(word_length) not in entries:
        raise ConfigError(f"Manifest {manifest_path} has no entry for word length {word_length}")
    entry = entries[str(word_length)]
    if not isinstance(entry, dict):
        raise ConfigError(f"Invalid manifest entry for length {word_length} in {manifest_path}")

    dataset_version = str(manifest.get("version", ""))
    configured_version = data.get("dictionary_version")
    if configured_version is not None and str(configured_version) != dataset_version:
        raise ConfigError(
            f"Game config expects dictionary version {configured_version!r}, "
            f"but manifest declares {dataset_version!r}"
        )

    answers_path = manifest_path.parent / str(_require(entry, "answers_file", manifest_path))
    guesses_path = manifest_path.parent / str(_require(entry, "guesses_file", manifest_path))

    answers = load_word_dictionary(
        answers_path,
        language,
        role="answer",
        word_length=word_length,
        version=dataset_version,
    )
    guesses = load_word_dictionary(
        guesses_path,
        language,
        role="guess",
        word_length=word_length,
        version=dataset_version,
    )

    if "answer_count" in entry and int(entry["answer_count"]) != len(answers):
        raise ConfigError(
            f"Manifest answer_count={entry['answer_count']} does not match "
            f"the loaded {len(answers)} answers"
        )
    if "guess_count" in entry and int(entry["guess_count"]) != len(guesses):
        raise ConfigError(
            f"Manifest guess_count={entry['guess_count']} does not match "
            f"the loaded {len(guesses)} guesses"
        )

    _verify_loaded_hash(answers, entry.get("answers_sha256"), "Answer dictionary")
    _verify_loaded_hash(guesses, entry.get("guesses_sha256"), "Guess dictionary")

    prior_raw = data.get("answer_prior")
    prior: tuple[float, ...] | None = None
    if prior_raw is not None:
        if not isinstance(prior_raw, list):
            raise ConfigError("answer_prior must be a list of probabilities")
        prior = tuple(float(value) for value in prior_raw)

    return GameConfig(
        name=name,
        language=language,
        word_length=word_length,
        max_attempts=max_attempts,
        mode=mode,
        answers=answers,
        guesses=guesses,
        rule_set=str(data.get("rule_set", "classic_v1")),
        allow_repeat_guesses=bool(data.get("allow_repeat_guesses", False)),
        answer_prior=prior,
        dataset_version=dataset_version,
        source_path=str(source),
        metadata={
            "manifest_path": str(manifest_path),
            "manifest": manifest,
        },
    )

"""Persistent cache for pattern matrices.

The cache key covers the pattern algorithm version, language normalization,
tokenizer, game rules, dictionary hashes and word order (order is part of the
canonical dictionary hash), pattern encoding and storage dtype.
"""

from __future__ import annotations

import hashlib
import json
import os
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

from .config import GameConfig, default_project_root
from .errors import CacheError, ConfigError
from .patterns import PATTERN_VERSION, PatternMatrix, pattern_dtype

CACHE_SCHEMA_VERSION = 1


def default_cache_dir() -> Path:
    return default_project_root() / "data" / "cache"


def matrix_cache_key(config: GameConfig) -> str:
    payload = {
        "schema": CACHE_SCHEMA_VERSION,
        "pattern_version": PATTERN_VERSION,
        "dictionary_fingerprint": config.dictionary_fingerprint,
        "word_length": config.word_length,
        "pattern_dtype": str(pattern_dtype(config.word_length)),
        "guess_count": config.n_guesses,
        "answer_count": config.n_answers,
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _metadata_path(cache_dir: Path, key: str) -> Path:
    return cache_dir / f"pattern_matrix_{key}.json"


def _array_path(cache_dir: Path, key: str) -> Path:
    return cache_dir / f"pattern_matrix_{key}.npy"


def load_or_build_matrix(
    config: GameConfig,
    *,
    cache_dir: str | Path | None = None,
    progress: Callable[[int, int], None] | None = None,
    use_cache: bool = True,
) -> PatternMatrix:
    """Load a valid cached matrix or build and cache it.

    A malformed or stale cache is ignored and rebuilt. Set ``use_cache=False``
    to force a fresh build.
    """
    key = matrix_cache_key(config)
    directory = Path(cache_dir) if cache_dir is not None else None
    if directory is not None and use_cache:
        cached = _try_load_cached(config, directory, key)
        if cached is not None:
            return cached

    matrix = PatternMatrix.from_config(config, progress=progress)
    if directory is not None:
        _save_cache(matrix, directory, key)
    return matrix


def _try_load_cached(config: GameConfig, cache_dir: Path, key: str) -> PatternMatrix | None:
    metadata_path = _metadata_path(cache_dir, key)
    array_path = _array_path(cache_dir, key)
    if not metadata_path.exists() or not array_path.exists():
        return None

    try:
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        if metadata.get("cache_key") != key:
            return None
        if metadata.get("pattern_version") != PATTERN_VERSION:
            return None
        if metadata.get("dtype") != str(pattern_dtype(config.word_length)):
            return None
        if metadata.get("shape") != [config.n_guesses, config.n_answers]:
            return None
        array = np.load(array_path, allow_pickle=False)
    except (OSError, ValueError, EOFError, json.JSONDecodeError):
        return None

    try:
        matrix = PatternMatrix(
            array=array,
            guess_words=config.guess_words,
            answer_words=config.answer_words,
            word_length=config.word_length,
            dictionary_fingerprint=config.dictionary_fingerprint,
        )
    except (CacheError, ConfigError):
        return None
    if (
        metadata.get("content_sha256")
        and metadata["content_sha256"] != matrix.content_fingerprint()
    ):
        return None
    return matrix


def _save_cache(matrix: PatternMatrix, cache_dir: Path, key: str) -> None:
    cache_dir.mkdir(parents=True, exist_ok=True)
    array_path = _array_path(cache_dir, key)
    metadata_path = _metadata_path(cache_dir, key)

    temp_array = array_path.with_name(array_path.name + ".tmp.npy")
    temp_metadata = metadata_path.with_name(metadata_path.name + ".tmp")
    np.save(temp_array, matrix.array, allow_pickle=False)
    metadata = {
        "cache_key": key,
        "schema": CACHE_SCHEMA_VERSION,
        "pattern_version": matrix.pattern_version,
        "dictionary_fingerprint": matrix.dictionary_fingerprint,
        "word_length": matrix.word_length,
        "shape": [matrix.n_guesses, matrix.n_answers],
        "dtype": str(matrix.array.dtype),
        "n_patterns": matrix.n_patterns,
        "memory_bytes": matrix.memory_bytes,
        "content_sha256": matrix.content_fingerprint(),
        "created_at": datetime.now(UTC).isoformat(),
        "guess_words_sha256": hashlib.sha256(
            "\n".join(matrix.guess_words).encode("utf-8")
        ).hexdigest(),
        "answer_words_sha256": hashlib.sha256(
            "\n".join(matrix.answer_words).encode("utf-8")
        ).hexdigest(),
    }
    temp_metadata.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    os.replace(temp_array, array_path)
    os.replace(temp_metadata, metadata_path)


def clear_cache(cache_dir: str | Path | None = None) -> int:
    """Delete cached pattern matrix files and return the number removed."""
    directory = Path(cache_dir) if cache_dir is not None else default_cache_dir()
    if not directory.exists():
        return 0
    removed = 0
    for pattern in ("pattern_matrix_*.npy", "pattern_matrix_*.json"):
        for path in directory.glob(pattern):
            path.unlink()
            removed += 1
    return removed

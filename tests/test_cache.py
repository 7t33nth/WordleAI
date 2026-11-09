"""Pattern-matrix cache tests."""

from __future__ import annotations

import json

import numpy as np

from wordle.cache import clear_cache, load_or_build_matrix, matrix_cache_key
from wordle.patterns import PatternMatrix


def test_cache_roundtrip(small_config, tmp_path):
    cache_dir = tmp_path / "cache"
    first = load_or_build_matrix(small_config, cache_dir=cache_dir)
    assert list(cache_dir.glob("pattern_matrix_*.npy"))
    second = load_or_build_matrix(small_config, cache_dir=cache_dir)
    assert np.array_equal(first.array, second.array)
    assert first.content_fingerprint() == second.content_fingerprint()


def test_cache_key_depends_on_dictionary(small_config, tmp_path):
    from tests.conftest import build_small_config

    _, other = build_small_config(tmp_path / "other", answers=("crane", "slate", "trace"))
    assert matrix_cache_key(small_config) != matrix_cache_key(other)


def test_corrupted_cache_is_rebuilt(small_config, tmp_path):
    cache_dir = tmp_path / "cache"
    first = load_or_build_matrix(small_config, cache_dir=cache_dir)
    key = matrix_cache_key(small_config)
    array_path = cache_dir / f"pattern_matrix_{key}.npy"
    array_path.write_bytes(b"not a numpy file")
    second = load_or_build_matrix(small_config, cache_dir=cache_dir)
    assert np.array_equal(first.array, second.array)


def test_metadata_mismatch_is_rebuilt(small_config, tmp_path):
    cache_dir = tmp_path / "cache"
    load_or_build_matrix(small_config, cache_dir=cache_dir)
    key = matrix_cache_key(small_config)
    metadata_path = cache_dir / f"pattern_matrix_{key}.json"
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    metadata["shape"] = [1, 1]
    metadata_path.write_text(json.dumps(metadata), encoding="utf-8")
    matrix = load_or_build_matrix(small_config, cache_dir=cache_dir)
    assert isinstance(matrix, PatternMatrix)
    assert matrix.array.shape == (small_config.n_guesses, small_config.n_answers)


def test_clear_cache(small_config, tmp_path):
    cache_dir = tmp_path / "cache"
    load_or_build_matrix(small_config, cache_dir=cache_dir)
    assert clear_cache(cache_dir) >= 2
    assert not list(cache_dir.glob("pattern_matrix_*"))

"""Pattern encoding, reference examples and matrix consistency."""

from __future__ import annotations

import numpy as np
import pytest

from wordle.errors import ConfigError
from wordle.patterns import (
    GREEN,
    build_pattern_matrix,
    compute_pattern,
    decode_pattern,
    encode_signals,
    parse_pattern,
    pattern_dtype,
    pattern_str,
)


@pytest.mark.parametrize(
    ("guess", "answer", "expected"),
    [
        ("crane", "crane", "22222"),
        ("speed", "abide", "00101"),
        ("allee", "eagle", "11012"),
        ("llama", "label", "21100"),
    ],
)
def test_reference_patterns(guess, answer, expected):
    assert pattern_str(compute_pattern(guess, answer), 5) == expected


def test_pattern_encoding_roundtrip():
    for length in (1, 2, 3, 5):
        for code in range(3**length):
            signals = decode_pattern(code, length)
            assert encode_signals(signals) == code
            assert parse_pattern(pattern_str(code, length)) == code


def test_pattern_parse_validation():
    assert parse_pattern("00101") == 90
    with pytest.raises(ValueError):
        parse_pattern("")
    with pytest.raises(ValueError):
        parse_pattern("0123")
    with pytest.raises(ValueError):
        decode_pattern(-1, 5)
    with pytest.raises(ValueError):
        decode_pattern(3**5, 5)
    with pytest.raises(ValueError):
        encode_signals([0, 9])


def test_pattern_dtype_boundaries():
    assert pattern_dtype(5) == np.dtype(np.uint8)
    assert pattern_dtype(6) == np.dtype(np.uint16)
    assert pattern_dtype(11) == np.dtype(np.uint32)
    assert pattern_dtype(1) == np.dtype(np.uint8)
    with pytest.raises(ConfigError):
        pattern_dtype(0)
    with pytest.raises(ConfigError):
        pattern_dtype(41)


def test_matrix_matches_reference_for_all_pairs(small_config, small_matrix):
    assert small_matrix.array.shape == (len(small_config.guesses), len(small_config.answers))
    for guess_index, guess in enumerate(small_config.guess_words):
        for answer_index, answer in enumerate(small_config.answer_words):
            assert int(small_matrix.array[guess_index, answer_index]) == compute_pattern(
                guess, answer
            )


def test_matrix_filter_matches_reference_grouping(small_config, small_matrix):
    guess = "crane"
    expected_groups: dict[int, set[int]] = {}
    for answer_index, answer in enumerate(small_config.answer_words):
        expected_groups.setdefault(compute_pattern(guess, answer), set()).add(answer_index)

    all_indices = np.arange(len(small_config.answers), dtype=np.int32)
    for pattern, expected in expected_groups.items():
        filtered = small_matrix.filter_candidates(guess, pattern, all_indices)
        assert set(int(index) for index in filtered) == expected


def test_matrix_rejects_inconsistent_lengths():
    with pytest.raises(ValueError):
        build_pattern_matrix(["crane"], ["slate", "traces"])
    with pytest.raises(ValueError):
        build_pattern_matrix([], ["crane"])


def test_matrix_dtype_and_immutability(small_config, small_matrix):
    assert small_matrix.array.dtype == pattern_dtype(small_config.word_length)
    assert not small_matrix.array.flags.writeable
    with pytest.raises(ValueError):
        small_matrix.array[0, 0] = 3


def test_all_green_code_is_last_pattern():
    assert compute_pattern("crane", "crane") == 3**5 - 1
    assert decode_pattern(3**5 - 1, 5) == (GREEN,) * 5

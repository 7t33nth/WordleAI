"""Action-mask and mode tests."""

from __future__ import annotations

import numpy as np
import pytest

from tests.conftest import build_small_config
from wordle.errors import ConfigError
from wordle.game import WordleGame
from wordle.modes import legal_action_mask
from wordle.patterns import PatternMatrix


def test_normal_mode_allows_all_unused_guesses(small_config, small_matrix):
    game = WordleGame(small_config, small_matrix)
    state = game.reset("crane")
    assert set(state.legal_guesses) == set(small_config.guess_words)
    game.step("slate")
    state = game.state
    assert "slate" not in state.legal_guesses
    assert set(state.legal_guesses) == set(small_config.guess_words) - {"slate"}


def test_strict_candidate_mode_limits_actions_to_candidates(tmp_path):
    _, config = build_small_config(
        tmp_path, mode="strict_candidate", rule_set="strict_candidate_v1"
    )
    matrix = PatternMatrix.from_config(config)
    game = WordleGame(config, matrix)
    state = game.reset("crane")
    assert set(state.legal_guesses) == set(config.answer_words)

    game.step("slate")
    state = game.state
    assert set(state.legal_guesses) == set(state.candidate_words)
    assert "aahed" not in state.legal_guesses


def test_hard_mode_fails_explicitly_until_implemented(tmp_path):
    _, config = build_small_config(tmp_path, mode="hard", rule_set="hard_v1")
    matrix = PatternMatrix.from_config(config)
    game = WordleGame(config, matrix)
    with pytest.raises(ConfigError, match="stage 7"):
        game.reset("crane")


def test_mask_shape_and_used_words(small_config, small_matrix):
    game = WordleGame(small_config, small_matrix)
    state = game.reset("crane")
    mask = legal_action_mask(
        small_config,
        state.record_pairs,
        state.candidate_indices,
        {"slate"},
    )
    assert mask.shape == (small_config.n_guesses,)
    assert mask.dtype == np.bool_
    assert not mask[small_config.guess_index["slate"]]
    assert int(mask.sum()) == small_config.n_guesses - 1

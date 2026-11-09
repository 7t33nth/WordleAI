"""Game loop, candidate filtering and legality tests."""

from __future__ import annotations

from dataclasses import replace

import numpy as np
import pytest

from wordle.errors import GameOverError, IllegalGuessError, WordleAIError, WordValidationError
from wordle.game import GameStatus, WordleGame
from wordle.patterns import compute_pattern


def _start(config, matrix, answer="crane"):
    game = WordleGame(config, matrix)
    state = game.reset(answer)
    return game, state


def test_reset_and_immediate_win(small_config, small_matrix):
    game, state = _start(small_config, small_matrix)
    assert state.n_candidates == len(small_config.answers)
    assert state.remaining_attempts == small_config.max_attempts
    assert state.attempts_used == 0
    assert state.status is GameStatus.IN_PROGRESS

    result = game.step("CRANE")
    assert result.status is GameStatus.WON
    assert result.record.pattern_str == "22222"
    assert result.record.candidates_after == 1
    assert game.status is GameStatus.WON
    assert game.guesses == ("crane",)


def test_candidate_filtering_matches_full_pattern(small_config, small_matrix):
    game, _ = _start(small_config, small_matrix, answer="crane")
    game.step("slate")
    expected = {
        answer
        for answer in small_config.answer_words
        if compute_pattern("slate", answer) == compute_pattern("slate", "crane")
    }
    assert set(game.state.candidate_words) == expected
    assert set(game.state.candidate_words) <= set(small_config.answer_words)


def test_invalid_answer_and_guess(small_config, small_matrix):
    game = WordleGame(small_config, small_matrix)
    with pytest.raises(WordleAIError, match="Answer"):
        game.reset("zzzzz")
    with pytest.raises(WordValidationError):
        game.reset("cran")

    game, _ = _start(small_config, small_matrix)
    with pytest.raises(WordValidationError):
        game.step("cran")
    with pytest.raises(IllegalGuessError, match="guess dictionary"):
        game.step("zzzzz")


def test_repeat_guess_is_forbidden_by_default(small_config, small_matrix):
    game, _ = _start(small_config, small_matrix)
    game.step("slate")
    with pytest.raises(IllegalGuessError, match="Repeated"):
        game.step("slate")


def test_repeat_guess_can_be_enabled(small_config, small_matrix):
    config = replace(small_config, allow_repeat_guesses=True)
    game = WordleGame(config, small_matrix)
    game.reset("crane")
    game.step("slate")
    result = game.step("slate")
    assert result.record.word == "slate"


def test_loss_after_attempt_limit(small_config, small_matrix):
    config = replace(small_config, max_attempts=2)
    game = WordleGame(config, small_matrix)
    game.reset("crane")
    first = game.step("slate")
    assert first.status is GameStatus.IN_PROGRESS
    second = game.step("trace")
    assert second.status is GameStatus.LOST
    assert game.status is GameStatus.LOST
    with pytest.raises(GameOverError):
        game.step("eagle")


def test_step_before_reset_fails(small_config, small_matrix):
    game = WordleGame(small_config, small_matrix)
    with pytest.raises(WordleAIError, match="not been started"):
        game.step("crane")
    with pytest.raises(WordleAIError, match="not been started"):
        _ = game.state


def test_state_does_not_expose_hidden_answer(small_config, small_matrix):
    _game, state = _start(small_config, small_matrix, answer="crane")
    assert not hasattr(state, "answer")
    assert "crane" not in state.__dict__
    assert not state.candidate_indices.flags.writeable
    assert not state.legal_guess_indices.flags.writeable


def test_matrix_consistency_is_checked(small_config, small_matrix, tmp_path):
    # Build a second config with a different answer list, then pass the old
    # matrix: the game must reject the mismatch.
    from tests.conftest import build_small_config

    _, other_config = build_small_config(tmp_path, answers=("crane", "slate", "trace"))
    with pytest.raises(WordleAIError, match="matrix"):
        WordleGame(other_config, small_matrix)


def test_state_snapshots_are_stable(small_config, small_matrix):
    game, state = _start(small_config, small_matrix)
    before = state.candidate_indices.copy()
    game.step("slate")
    assert np.array_equal(state.candidate_indices, before)
    assert state.n_candidates == len(small_config.answers)

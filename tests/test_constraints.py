"""Tests for derived letter constraints and candidate consistency."""

from __future__ import annotations

import pytest

from wordle.constraints import derive_constraints, matches_hard_constraints
from wordle.errors import WordleAIError
from wordle.game import WordleGame
from wordle.patterns import compute_pattern, parse_pattern


def test_repeated_letter_constraints_from_allee(small_config):
    language = small_config.language
    from wordle.patterns import pattern_str

    pattern = compute_pattern("allee", "eagle")
    assert pattern_str(pattern, 5) == "11012"
    constraints = derive_constraints([("allee", pattern)], language, 5)

    assert constraints.green[4] == "e"
    assert "a" in constraints.yellow_banned[0]
    assert "l" in constraints.yellow_banned[1]
    assert "e" in constraints.yellow_banned[3]
    assert constraints.min_count("e") == 2
    assert constraints.min_count("a") == 1
    assert constraints.min_count("l") == 1
    assert matches_hard_constraints("eagle", constraints, language)
    assert not matches_hard_constraints("allee", constraints, language)


def test_grey_copy_creates_upper_bound(small_config):
    pattern = compute_pattern("speed", "abide")
    constraints = derive_constraints([("speed", pattern)], small_config.language, 5)
    assert constraints.min_count("e") == 1
    assert constraints.max_count("e") == 1
    assert constraints.min_count("d") == 1
    assert constraints.max_count("d") is None
    assert constraints.max_count("s") == 0


def test_all_grey_letters_are_not_required(small_config):
    pattern = parse_pattern("00000")
    constraints = derive_constraints([("zzzzz", pattern)], small_config.language, 5)
    assert constraints.min_count("z") == 0
    assert constraints.max_count("z") == 0


def test_conflicting_green_constraints_are_rejected(small_config):
    with pytest.raises(WordleAIError, match="Inconsistent green"):
        derive_constraints(
            [("crane", parse_pattern("20000")), ("slate", parse_pattern("20000"))],
            small_config.language,
            5,
        )


def test_all_remaining_candidates_satisfy_hard_constraints(small_config, small_matrix):
    for answer in ("crane", "eagle", "label"):
        game = WordleGame(small_config, small_matrix)
        state = game.reset(answer)
        for guess in ("slate", "trace"):
            if state.is_over:
                break
            game.step(guess)
            state = game.state
        constraints = state.constraints
        for candidate in state.candidate_words:
            assert matches_hard_constraints(candidate, constraints, small_config.language)

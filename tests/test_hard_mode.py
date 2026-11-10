"""Unit tests for the versioned ``hard_v1`` game mode."""

from __future__ import annotations

import numpy as np
import pytest

from tests.conftest import build_small_config
from wordle.constraints import derive_constraints, matches_hard_constraints
from wordle.errors import IllegalGuessError
from wordle.game import WordleGame
from wordle.modes import legal_action_mask
from wordle.patterns import PatternMatrix, parse_pattern

HARD_ANSWERS = ("allee", "crane", "eagle", "label", "llama", "slate", "speed", "trace")
HARD_EXTRA_GUESSES = (
    "aahed",
    "arise",
    "belle",
    "eager",
    "eerie",
    "geese",
    "level",
    "pride",
    "raise",
    "roast",
    "serai",
    "taser",
)


@pytest.fixture(scope="module")
def hard_config(tmp_path_factory: pytest.TempPathFactory):
    root = tmp_path_factory.mktemp("wordle_hard_project")
    _, config = build_small_config(
        root,
        answers=HARD_ANSWERS,
        guesses=HARD_ANSWERS + HARD_EXTRA_GUESSES,
        mode="hard",
        rule_set="hard_v1",
        version="hard_test_v1",
    )
    return config


@pytest.fixture(scope="module")
def hard_matrix(hard_config):
    return PatternMatrix.from_config(hard_config)


def _mask(config, records, used_guesses=()):
    candidate_indices = np.arange(config.n_answers, dtype=np.int32)
    return legal_action_mask(config, records, candidate_indices, used_guesses)


def _allowed_words(config, records, used_guesses=()):
    mask = _mask(config, records, used_guesses)
    return {config.guess_words[int(index)] for index in np.flatnonzero(mask)}


def test_green_letters_are_fixed(hard_config):
    # slate -> "02000": l is green at position 1; s/a/t/e are grey.
    records = [("slate", parse_pattern("02000"))]
    allowed = _allowed_words(hard_config, records, used_guesses={"slate"})

    assert "allee" in allowed  # a l l e e
    assert "llama" in allowed  # l l a m a
    assert "trace" not in allowed
    assert "label" not in allowed
    assert "slate" not in allowed  # used


def test_yellow_letter_must_be_present(hard_config):
    # crane -> "01000": r is yellow at position 1.
    records = [("crane", parse_pattern("01000"))]
    allowed = _allowed_words(hard_config, records)

    assert "roast" in allowed
    assert "serai" in allowed
    assert "speed" not in allowed
    assert "eagle" not in allowed


def test_yellow_letter_is_banned_from_its_previous_position(hard_config):
    records = [("crane", parse_pattern("01000"))]
    allowed = _allowed_words(hard_config, records)

    assert "trace" not in allowed  # r at position 1
    assert "pride" not in allowed  # r at position 1
    assert "arise" not in allowed  # r at position 1
    assert "taser" in allowed  # r at position 4


def test_repeated_green_and_yellow_copies_impose_minimum_counts(hard_config):
    # geese -> "02002": e is green at positions 1 and 4, so at least two e's
    # must remain.  The grey e at position 2 is an upper bound of two copies,
    # which Hard Mode does not add to the action mask.
    records = [("geese", parse_pattern("02002"))]
    allowed = _allowed_words(hard_config, records, used_guesses={"geese"})

    assert "eerie" in allowed  # e e r i e; three e's, upper bound is ignored
    assert "serai" not in allowed  # only one e
    assert "speed" not in allowed  # e at positions 2/3, not 1/4

    constraints = derive_constraints(records, hard_config.language, hard_config.word_length)
    assert constraints.min_count("e") == 2
    assert constraints.max_count("e") == 2


def test_yellow_multiplicity_and_grey_upper_bound(hard_config):
    # eerie -> "01100": e is yellow at position 1, r is yellow at position 2,
    # and a grey e also appears at positions 0 and 4.  The grey copy is an upper
    # bound for candidate filtering, not a Hard Mode action-mask ban.
    records = [("eerie", parse_pattern("01100"))]
    constraints = derive_constraints(records, hard_config.language, hard_config.word_length)
    assert constraints.min_count("e") == 1
    assert constraints.max_count("e") == 1

    allowed = _allowed_words(hard_config, records)
    assert "raise" in allowed  # r at 0, e at 4
    assert "eager" in allowed  # two e's; upper bound is not an action-mask rule
    assert "serai" not in allowed  # e at 1 and r at 2 are both banned
    assert "eerie" not in allowed  # used


def test_all_green_pattern_and_empty_action_set(hard_config):
    records = [("eerie", parse_pattern("22222"))]
    assert _allowed_words(hard_config, records) == {"eerie"}

    allowed = _allowed_words(hard_config, records, used_guesses={"eerie"})
    assert allowed == set()
    mask = _mask(hard_config, records, {"eerie"})
    assert mask.shape == (hard_config.n_guesses,)
    assert not mask.any()


def test_guess_that_is_not_a_possible_answer_is_allowed(hard_config):
    assert "roast" not in hard_config.answers
    records = [("crane", parse_pattern("01000"))]
    assert "roast" in _allowed_words(hard_config, records)


def test_repeat_policy_is_independent_of_hard_constraints(hard_config, tmp_path):
    records: list[tuple[str, int]] = []
    assert "roast" not in _allowed_words(hard_config, records, used_guesses={"roast"})

    _, repeat_config = build_small_config(
        tmp_path,
        answers=HARD_ANSWERS,
        guesses=HARD_ANSWERS + HARD_EXTRA_GUESSES,
        mode="hard",
        rule_set="hard_v1",
        allow_repeat_guesses=True,
        version="hard_repeat_test_v1",
    )
    assert "roast" in _allowed_words(repeat_config, records, used_guesses={"roast"})


def test_mask_matches_independent_reference_check(hard_config):
    record_sets = [
        [("crane", parse_pattern("01000"))],
        [("slate", parse_pattern("02000"))],
        [("geese", parse_pattern("02002"))],
        [("eerie", parse_pattern("01100"))],
        [
            ("crane", parse_pattern("01000")),
            ("taser", parse_pattern("00002")),
        ],
    ]
    candidate_indices = np.arange(hard_config.n_answers, dtype=np.int32)
    for records in record_sets:
        constraints = derive_constraints(records, hard_config.language, hard_config.word_length)
        expected = np.array(
            [
                matches_hard_constraints(word, constraints, hard_config.language)
                for word in hard_config.guess_words
            ],
            dtype=np.bool_,
        )
        actual = legal_action_mask(hard_config, records, candidate_indices)
        np.testing.assert_array_equal(actual, expected)


def test_game_rejects_illegal_hard_mode_guess(hard_config, hard_matrix):
    game = WordleGame(hard_config, hard_matrix)
    state = game.reset("crane")
    game.step("slate")
    state = game.state

    # crane -> slate reveals a at 2 and e at 4.  Both crane and trace satisfy
    # those obligations, while label does not.
    assert "crane" in state.legal_guesses
    assert "trace" in state.legal_guesses
    assert "label" not in state.legal_guesses
    with pytest.raises(IllegalGuessError, match="not legal"):
        game.step("label")

    result = game.step("crane")
    assert result.status.value == "won"

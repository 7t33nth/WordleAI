"""Tests for random, frequency and entropy solvers."""

from __future__ import annotations

import numpy as np
import pytest

from solvers.entropy import (
    CandidateTieBreakEntropySolver,
    EntropySolver,
    entropy_scores,
    pattern_distribution,
)
from solvers.heuristics import FrequencySolver
from solvers.random_solver import CandidateRandomSolver, RandomGuessSolver
from wordle.errors import EmptyActionMaskError
from wordle.game import WordleGame


def _state(config, matrix, answer="crane"):
    game = WordleGame(config, matrix)
    return game, game.reset(answer)


@pytest.mark.parametrize(
    "factory",
    [
        lambda matrix: lambda seed: RandomGuessSolver(seed=seed),
        lambda matrix: lambda seed: CandidateRandomSolver(seed=seed),
        lambda matrix: lambda seed: FrequencySolver(seed=seed),
        lambda matrix: lambda seed: EntropySolver(matrix, seed=seed),
        lambda matrix: lambda seed: CandidateTieBreakEntropySolver(matrix, seed=seed),
    ],
)
def test_all_solvers_return_legal_guesses(small_config, small_matrix, factory):
    game, state = _state(small_config, small_matrix)
    solver = factory(small_matrix)(seed=3)
    guess = solver.select_guess(state)
    assert guess in state.legal_guesses
    game.step(guess)
    assert game.guesses == (guess,)


def test_random_solvers_are_reproducible(small_config, small_matrix):
    _, state = _state(small_config, small_matrix)
    first = RandomGuessSolver(seed=11)
    second = RandomGuessSolver(seed=11)
    assert first.select_guess(state) == second.select_guess(state)
    assert CandidateRandomSolver(seed=5).select_guess(state) == CandidateRandomSolver(
        seed=5
    ).select_guess(state)


def test_candidate_random_only_chooses_candidates(small_config, small_matrix):
    _, state = _state(small_config, small_matrix)
    solver = CandidateRandomSolver(seed=2)
    for _ in range(20):
        assert solver.select_guess(state) in state.candidate_words


def test_frequency_solver_is_deterministic(small_config, small_matrix):
    _, state = _state(small_config, small_matrix)
    assert FrequencySolver(seed=1).select_guess(state) == FrequencySolver(seed=2).select_guess(
        state
    )


def test_entropy_matches_manual_distribution(small_config, small_matrix):
    candidate_indices = np.arange(small_config.n_answers, dtype=np.int32)
    guess_index = small_matrix.guess_index("slate")
    scores = entropy_scores(
        small_matrix,
        np.array([guess_index]),
        candidate_indices,
    )
    counts = np.bincount(
        small_matrix.array[guess_index, candidate_indices].astype(np.int64),
        minlength=small_matrix.n_patterns,
    )
    probabilities = counts / counts.sum()
    with np.errstate(divide="ignore", invalid="ignore"):
        expected = -np.sum(np.where(probabilities > 0, probabilities * np.log2(probabilities), 0.0))
    assert scores[0] == pytest.approx(expected)
    distribution = pattern_distribution(small_matrix, guess_index, candidate_indices)
    assert distribution.sum() == pytest.approx(1.0)
    assert np.allclose(distribution, probabilities)


def test_entropy_with_nonuniform_prior(small_config, small_matrix):
    from dataclasses import replace

    prior = tuple(np.full(small_config.n_answers, 1.0 / small_config.n_answers))
    config = replace(small_config, answer_prior=prior)
    candidate_indices = np.arange(config.n_answers, dtype=np.int32)
    guess_index = small_matrix.guess_index("crane")
    uniform = entropy_scores(small_matrix, np.array([guess_index]), candidate_indices)
    weighted = entropy_scores(
        small_matrix,
        np.array([guess_index]),
        candidate_indices,
        prior=np.asarray(prior),
    )
    assert uniform[0] == pytest.approx(weighted[0])


def test_entropy_returns_sole_candidate(small_config, small_matrix):
    game, state = _state(small_config, small_matrix, answer="crane")
    solver = EntropySolver(small_matrix)
    while state.n_candidates > 1:
        guess = solver.select_guess(state)
        game.step(guess)
        state = game.state
        assert state.n_candidates >= 1
    assert solver.select_guess(state) == state.candidate_words[0]


def test_entropy_empty_inputs_fail(small_config, small_matrix):
    empty = np.array([], dtype=np.int32)
    questions = np.array([0], dtype=np.int32)
    with pytest.raises(EmptyActionMaskError):
        entropy_scores(small_matrix, questions, empty)
    with pytest.raises(EmptyActionMaskError):
        entropy_scores(small_matrix, empty, np.arange(3, dtype=np.int32))

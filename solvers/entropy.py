"""B3/B4: greedy entropy solvers based on pattern distributions."""

from __future__ import annotations

import numpy as np
from numpy.typing import NDArray

from wordle.errors import EmptyActionMaskError
from wordle.game import GameStateView
from wordle.patterns import PatternMatrix

from .base import Solver


def entropy_scores(
    matrix: PatternMatrix,
    guess_indices: NDArray[np.integer],
    candidate_indices: NDArray[np.integer],
    *,
    prior: NDArray[np.floating] | None = None,
    chunk_size: int = 256,
) -> NDArray[np.float64]:
    """Compute ``H(g | C)`` for every guess in ``guess_indices``.

    The distribution is over pattern groups restricted to the current candidate
    set. With a uniform prior this is the classic greedy-entropy score; a
    non-uniform answer prior is applied as group-probability weights.
    """
    n_guesses = len(guess_indices)
    n_candidates = len(candidate_indices)
    if n_candidates == 0:
        raise EmptyActionMaskError("Cannot score entropy with an empty candidate set")
    if n_guesses == 0:
        raise EmptyActionMaskError("Cannot score entropy with an empty guess set")

    if prior is None:
        weights = np.full(n_candidates, 1.0 / n_candidates, dtype=np.float64)
    else:
        weights = np.asarray(prior, dtype=np.float64)[candidate_indices].copy()
        weights /= weights.sum()

    n_patterns = matrix.n_patterns
    result = np.empty(n_guesses, dtype=np.float64)

    for start in range(0, n_guesses, chunk_size):
        stop = min(start + chunk_size, n_guesses)
        chunk = guess_indices[start:stop]
        m = len(chunk)
        sub = matrix.array[np.ix_(chunk, candidate_indices)].astype(np.int64, copy=False)
        flat = sub + (np.arange(m, dtype=np.int64) * n_patterns)[:, np.newaxis]
        counts = np.bincount(
            flat.ravel(),
            weights=np.tile(weights, m),
            minlength=m * n_patterns,
        ).reshape(m, n_patterns)
        probabilities = counts / weights.sum()
        with np.errstate(divide="ignore", invalid="ignore"):
            terms = np.where(probabilities > 0.0, probabilities * np.log2(probabilities), 0.0)
        result[start:stop] = -terms.sum(axis=1)

    return result


def pattern_distribution(
    matrix: PatternMatrix,
    guess_index: int,
    candidate_indices: NDArray[np.integer],
    *,
    prior: NDArray[np.floating] | None = None,
) -> NDArray[np.float64]:
    """Return the pattern probability vector for one guess."""
    n_candidates = len(candidate_indices)
    if n_candidates == 0:
        raise EmptyActionMaskError("Cannot build a distribution for an empty candidate set")
    if prior is None:
        weights = np.full(n_candidates, 1.0 / n_candidates, dtype=np.float64)
    else:
        weights = np.asarray(prior, dtype=np.float64)[candidate_indices].copy()
        weights /= weights.sum()

    patterns = matrix.array[guess_index, candidate_indices].astype(np.int64, copy=False)
    counts = np.bincount(patterns, weights=weights, minlength=matrix.n_patterns)
    return counts


class EntropySolver(Solver):
    """B3: greedy maximum-entropy guess with deterministic lexical tie-break."""

    name = "b3_greedy_entropy"
    prefer_candidates = False

    def __init__(
        self,
        matrix: PatternMatrix,
        seed: int | None = None,
        *,
        prefer_candidates: bool | None = None,
    ) -> None:
        super().__init__(seed=seed)
        self.matrix = matrix
        if prefer_candidates is not None:
            self.prefer_candidates = prefer_candidates
        self._candidate_guess_indices = np.array(
            [matrix.guess_index(word) for word in matrix.answer_words], dtype=np.int64
        )
        self.last_scores: NDArray[np.float64] | None = None
        self.last_entropy: float | None = None

    def _entropy(self, state: GameStateView) -> NDArray[np.float64]:
        prior = state.config.answer_prior
        prior_array = np.asarray(prior, dtype=np.float64) if prior is not None else None
        return entropy_scores(
            self.matrix,
            state.legal_guess_indices,
            state.candidate_indices,
            prior=prior_array,
        )

    def select_guess(self, state: GameStateView) -> str:
        if state.candidate_indices.size == 0:
            raise EmptyActionMaskError("The candidate set is empty")
        if state.legal_guess_indices.size == 0:
            raise EmptyActionMaskError("No legal guesses are available")

        # If exactly one answer remains, guessing anything else cannot win now.
        if state.candidate_indices.size == 1:
            candidate_word = state.config.answer_words[int(state.candidate_indices[0])]
            candidate_guess_index = state.config.guess_index.get(candidate_word)
            if (
                candidate_guess_index is not None
                and candidate_guess_index in state.legal_guess_indices
            ):
                self.last_entropy = 0.0
                return candidate_word

        scores = self._entropy(state)
        self.last_scores = scores
        guess_indices = state.legal_guess_indices
        words = np.array([state.config.guess_words[int(i)] for i in guess_indices], dtype=str)

        if self.prefer_candidates:
            candidate_flag = np.zeros(state.config.n_guesses, dtype=np.bool_)
            candidate_flag[self._candidate_guess_indices[state.candidate_indices]] = True
            flags = ~candidate_flag[guess_indices]
            order = np.lexsort((words, flags, -scores))
        else:
            order = np.lexsort((words, -scores))

        best_position = int(order[0])
        self.last_entropy = float(scores[best_position])
        return state.config.guess_words[int(guess_indices[best_position])]


class CandidateTieBreakEntropySolver(EntropySolver):
    """B4: greedy entropy with a tie-break toward possible answers."""

    name = "b4_entropy_candidate_tiebreak"
    prefer_candidates = True

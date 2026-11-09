"""Random baselines B0 and B1."""

from __future__ import annotations

from wordle.errors import EmptyActionMaskError
from wordle.game import GameStateView

from .base import Solver


class RandomGuessSolver(Solver):
    """B0: uniform random legal word from the guess dictionary."""

    name = "b0_random_guess"

    def select_guess(self, state: GameStateView) -> str:
        legal = state.legal_guess_indices
        if legal.size == 0:
            raise EmptyActionMaskError("No legal guesses are available")
        index = int(legal[int(self.rng.integers(legal.size))])
        return state.config.guess_words[index]


class CandidateRandomSolver(Solver):
    """B1: uniform random candidate from the current answer set."""

    name = "b1_random_candidate"

    def select_guess(self, state: GameStateView) -> str:
        if state.candidate_indices.size == 0:
            raise EmptyActionMaskError("No candidate answers are available")

        legal = set(int(index) for index in state.legal_guess_indices)
        candidate_guess_indices = [
            state.config.guess_index[state.config.answer_words[int(answer_index)]]
            for answer_index in state.candidate_indices
        ]
        legal_candidates = [index for index in candidate_guess_indices if index in legal]
        if not legal_candidates:
            # Defensive fallback: a candidate should always be legal, but the
            # game must never crash on an empty action set.
            if not legal:
                raise EmptyActionMaskError("No legal guesses are available")
            index = int(state.legal_guess_indices[int(self.rng.integers(len(legal)))])
            return state.config.guess_words[index]

        index = legal_candidates[int(self.rng.integers(len(legal_candidates)))]
        return state.config.guess_words[index]

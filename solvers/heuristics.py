"""B2: frequency heuristic over candidate letters and positions."""

from __future__ import annotations

from collections import Counter

from wordle.errors import EmptyActionMaskError
from wordle.game import GameStateView

from .base import Solver


class FrequencySolver(Solver):
    """Score guesses by candidate letter and positional frequencies.

    Fixed formula (documented before evaluation):

    ``score(w) = sum(letter_freq[c] for unique c in w)
                 + 0.25 * sum(position_freq[p][w[p]])``

    Frequencies are normalized by the number of candidates so scores are
    comparable between turns. Repeated letters receive the letter-frequency
    bonus only once, which prevents artificial inflation from duplicates.
    Positional information is still counted per position.
    """

    name = "b2_frequency"

    def select_guess(self, state: GameStateView) -> str:
        candidate_words = state.candidate_words
        if not candidate_words:
            legal = state.legal_guesses
            if not legal:
                raise EmptyActionMaskError("No legal guesses are available")
            return legal[0]

        n_candidates = len(candidate_words)
        letter_counts: Counter[str] = Counter()
        position_counts: list[Counter[str]] = [Counter() for _ in range(state.config.word_length)]
        for answer_index in state.candidate_indices:
            units = state.config.answer_units[int(answer_index)]
            letter_counts.update(set(units))
            for position, unit in enumerate(units):
                position_counts[position][unit] += 1

        letter_freq = {letter: count / n_candidates for letter, count in letter_counts.items()}
        position_freq = [
            {letter: count / n_candidates for letter, count in counter.items()}
            for counter in position_counts
        ]
        candidate_set = set(candidate_words)

        best_word: str | None = None
        best_key: tuple[float, bool, str] | None = None
        for guess_index in state.legal_guess_indices:
            index = int(guess_index)
            word = state.config.guess_words[index]
            units = state.config.guess_units[index]
            score = sum(letter_freq.get(unit, 0.0) for unit in set(units))
            score += 0.25 * sum(
                position_freq[position].get(unit, 0.0) for position, unit in enumerate(units)
            )
            # Higher score, then prefer a remaining candidate, then lexical order.
            key = (-score, word not in candidate_set, word)
            if best_key is None or key < best_key:
                best_key = key
                best_word = word

        if best_word is None:
            legal = state.legal_guesses
            if not legal:
                raise EmptyActionMaskError("No legal guesses are available")
            best_word = legal[0]
        return best_word

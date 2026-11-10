"""Game mode specifications and legal-action masks.

Modes implemented in the current stage:

* ``normal`` - any guess from the guess dictionary that has not been used;
* ``hard`` - ``hard_v1`` obligations: confirmed greens stay fixed, yellow
  letters must be reused but not on their previous position, and confirmed
  green/yellow multiplicities impose lower bounds;
* ``strict_candidate`` - a stricter experimental mode where the guess must also
  remain a possible answer.

Hard Mode is intentionally distinct from strict-candidate mode.  A guess that
is legal in Hard Mode does not have to remain a possible answer.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import TYPE_CHECKING

import numpy as np
from numpy.typing import NDArray

from .constraints import derive_constraints, matches_hard_constraints_units
from .errors import ConfigError
from .patterns import GREY, decode_pattern

if TYPE_CHECKING:  # pragma: no cover - typing only
    from .config import GameConfig


def legal_action_mask(
    config: GameConfig,
    records: Iterable[tuple[str, int]],
    candidate_indices: NDArray[np.integer],
    used_guesses: Iterable[str] = (),
) -> NDArray[np.bool_]:
    """Return a boolean mask over the guess dictionary for the current state."""
    mask = np.ones(config.n_guesses, dtype=np.bool_)

    if not config.allow_repeat_guesses:
        for word in used_guesses:
            index = config.guess_index.get(word)
            if index is not None:
                mask[index] = False

    if config.mode == "normal":
        return mask

    if config.mode == "strict_candidate":
        allowed = np.zeros(config.n_guesses, dtype=np.bool_)
        candidate_words = [config.answer_words[int(index)] for index in candidate_indices]
        for word in candidate_words:
            index = config.guess_index.get(word)
            if index is not None:
                allowed[index] = True
        return mask & allowed

    if config.mode == "hard":
        constraints = derive_constraints(records, config.language, config.word_length)
        allowed = np.zeros(config.n_guesses, dtype=np.bool_)
        for index, units in enumerate(config.guess_units):
            if matches_hard_constraints_units(units, constraints):
                allowed[index] = True
        return mask & allowed

    raise ConfigError(f"Unknown game mode: {config.mode!r}")


def legal_guess_indices(
    config: GameConfig,
    records: Iterable[tuple[str, int]],
    candidate_indices: NDArray[np.integer],
    used_guesses: Iterable[str] = (),
) -> NDArray[np.integer]:
    mask = legal_action_mask(config, records, candidate_indices, used_guesses)
    return np.flatnonzero(mask)


def describe_mode(mode: str) -> str:
    descriptions = {
        "normal": "Normal Mode: any unused guess is allowed.",
        "hard": "Hard Mode (hard_v1): revealed green/yellow hints must be reused.",
        "strict_candidate": ("Strict candidate mode: every guess must remain a possible answer."),
    }
    if mode not in descriptions:
        raise ConfigError(f"Unknown game mode: {mode!r}")
    return descriptions[mode]


def pattern_is_all_green(pattern: int, word_length: int) -> bool:
    return pattern == 3**word_length - 1


def pattern_signals(pattern: int, word_length: int) -> tuple[int, ...]:
    return decode_pattern(pattern, word_length)


def has_any_grey(pattern: int, word_length: int) -> bool:
    return any(signal == GREY for signal in decode_pattern(pattern, word_length))

"""Action-mask helpers shared by the environment, scorers and PPO."""

from __future__ import annotations

from typing import TYPE_CHECKING

import numpy as np
from numpy.typing import NDArray

from wordle.errors import EmptyActionMaskError, IllegalGuessError

if TYPE_CHECKING:  # pragma: no cover - typing only
    from wordle.game import GameStateView


def state_action_mask(state: GameStateView) -> NDArray[np.bool_]:
    """Boolean mask over the full guess dictionary for ``state``."""
    mask = np.zeros(state.config.n_guesses, dtype=np.bool_)
    mask[state.legal_guess_indices] = True
    return mask


def legal_action_indices(mask: NDArray[np.bool_]) -> NDArray[np.int64]:
    return np.flatnonzero(mask).astype(np.int64, copy=False)


def validate_mask(mask: NDArray[np.bool_], n_actions: int) -> None:
    if mask.shape != (n_actions,):
        raise ValueError(f"Action mask has shape {mask.shape}; expected ({n_actions},)")
    if not mask.any():
        raise EmptyActionMaskError("The action mask contains no legal actions")


def require_legal_action(mask: NDArray[np.bool_], action: int) -> None:
    validate_mask(mask, mask.size)
    if action < 0 or action >= mask.size or not mask[action]:
        raise IllegalGuessError(f"Action {action!r} is not legal in the current state")


def mask_statistics(mask: NDArray[np.bool_]) -> dict[str, float | int]:
    total = int(mask.size)
    legal = int(mask.sum())
    return {
        "total_actions": total,
        "legal_actions": legal,
        "legal_fraction": legal / total if total else 0.0,
    }

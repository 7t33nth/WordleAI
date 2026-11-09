"""Common solver interface."""

from __future__ import annotations

from abc import ABC, abstractmethod

import numpy as np

from wordle.game import GameStateView


class Solver(ABC):
    """A strategy that selects legal guesses from a solver-visible state."""

    name: str = "solver"

    def __init__(self, seed: int | None = None) -> None:
        self.seed = seed
        self.rng = np.random.default_rng(seed)

    @abstractmethod
    def select_guess(self, state: GameStateView) -> str:
        """Return a legal guess for the current state."""

    def observe(self, state: GameStateView) -> None:  # noqa: B027 - optional hook
        """Optional hook called after each game state transition."""

    def reset(self, seed: int | None = None) -> None:
        """Reset stochastic state between episodes."""
        if seed is not None:
            self.seed = seed
            self.rng = np.random.default_rng(seed)

    def __repr__(self) -> str:
        return f"{type(self).__name__}(seed={self.seed!r})"

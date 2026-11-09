"""Solver interfaces and algorithmic baselines."""

from __future__ import annotations

from .base import Solver
from .entropy import EntropySolver, entropy_scores
from .heuristics import FrequencySolver
from .random_solver import CandidateRandomSolver, RandomGuessSolver

__all__ = [
    "CandidateRandomSolver",
    "EntropySolver",
    "FrequencySolver",
    "RandomGuessSolver",
    "Solver",
    "entropy_scores",
]

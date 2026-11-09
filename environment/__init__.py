"""Gymnasium environment, observations, masks and candidate-conditioned scorer.

Submodules are imported explicitly so that the base (non-ML) installation does
not require Gymnasium or PyTorch merely by importing the package:

* :mod:`environment.observations` - NumPy-only feature and observation encoding;
* :mod:`environment.masks` - NumPy-only action-mask helpers;
* :mod:`environment.gym_env` - Gymnasium environment (requires ``gymnasium``);
* :mod:`environment.action_scoring` - PyTorch scorer (requires ``torch``).
"""

from __future__ import annotations

__all__ = [
    "action_scoring",
    "gym_env",
    "masks",
    "observations",
]

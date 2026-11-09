"""Confidence intervals for benchmark metrics."""

from __future__ import annotations

from collections.abc import Sequence
from statistics import NormalDist

import numpy as np


def wilson_interval(
    successes: int,
    n: int,
    *,
    confidence: float = 0.95,
) -> tuple[float, float]:
    """Wilson score interval for a binomial proportion."""
    if n <= 0:
        raise ValueError("n must be positive")
    if not 0 <= successes <= n:
        raise ValueError("successes must be between 0 and n")
    if not 0.0 < confidence < 1.0:
        raise ValueError("confidence must be between 0 and 1")

    z = NormalDist().inv_cdf(1.0 - (1.0 - confidence) / 2.0)
    p_hat = successes / n
    denominator = 1.0 + z * z / n
    center = (p_hat + z * z / (2.0 * n)) / denominator
    margin = z * np.sqrt((p_hat * (1.0 - p_hat) + z * z / (4.0 * n)) / n) / denominator
    return float(max(0.0, center - margin)), float(min(1.0, center + margin))


def bootstrap_mean_ci(
    values: Sequence[float],
    *,
    n_boot: int = 2000,
    confidence: float = 0.95,
    seed: int = 42,
) -> tuple[float, float, float]:
    """Bootstrap percentile interval for the mean.

    Returns ``(estimate, lower, upper)``.
    """
    data = np.asarray(values, dtype=np.float64)
    if data.size == 0:
        raise ValueError("values must be non-empty")
    if n_boot < 1:
        raise ValueError("n_boot must be positive")
    rng = np.random.default_rng(seed)
    samples = rng.choice(data, size=(n_boot, data.size), replace=True)
    means = samples.mean(axis=1)
    alpha = (1.0 - confidence) / 2.0
    lower, upper = np.quantile(means, [alpha, 1.0 - alpha])
    return float(data.mean()), float(lower), float(upper)


def paired_bootstrap_diff(
    first: Sequence[float],
    second: Sequence[float],
    *,
    n_boot: int = 2000,
    confidence: float = 0.95,
    seed: int = 42,
) -> tuple[float, float, float]:
    """Bootstrap interval for the paired mean difference ``first - second``."""
    a = np.asarray(first, dtype=np.float64)
    b = np.asarray(second, dtype=np.float64)
    if a.shape != b.shape:
        raise ValueError("Paired samples must have the same length")
    if a.size == 0:
        raise ValueError("Paired samples must be non-empty")
    differences = a - b
    return bootstrap_mean_ci(
        differences,
        n_boot=n_boot,
        confidence=confidence,
        seed=seed,
    )

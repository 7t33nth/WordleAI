"""Gameplay, latency and throughput metrics."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import asdict, dataclass

import numpy as np

from .protocol import BenchmarkResult, EpisodeResult


@dataclass(frozen=True)
class Metrics:
    n_episodes: int
    wins: int
    losses: int
    win_rate: float
    mean_attempts_on_wins: float | None
    mean_attempts_with_failure_penalty: float
    median_attempts_with_failure_penalty: float
    worst_attempts: int
    attempt_distribution: dict[str, int]
    latency_median_ms: float
    latency_p95_ms: float
    throughput_episodes_per_s: float
    total_duration_s: float

    def to_dict(self) -> dict:
        return asdict(self)


def _metrics_from_episodes(
    episodes: Sequence[EpisodeResult],
    *,
    max_attempts: int,
    duration_s: float,
) -> Metrics:
    if not episodes:
        raise ValueError("At least one episode is required")

    attempts = np.array([episode.attempts for episode in episodes], dtype=np.float64)
    solved = np.array([episode.solved for episode in episodes], dtype=np.bool_)
    wins = int(solved.sum())
    losses = len(episodes) - wins
    failure_penalty = np.where(solved, attempts, float(max_attempts + 1))

    # Solved games are bucketed by their winning attempt; failed games are
    # counted only in "failed".  Counting a failed game in both the maximum
    # attempt bucket and "failed" would double-count it.
    distribution: dict[str, int] = {str(attempt): 0 for attempt in range(1, max_attempts + 1)}
    distribution["failed"] = 0
    for episode in episodes:
        key = str(episode.attempts) if episode.solved else "failed"
        distribution[key] += 1

    latencies = np.concatenate(
        [np.asarray(episode.decision_latencies_s, dtype=np.float64) for episode in episodes]
    )
    latency_ms = latencies * 1000.0

    return Metrics(
        n_episodes=len(episodes),
        wins=wins,
        losses=losses,
        win_rate=wins / len(episodes),
        mean_attempts_on_wins=float(attempts[solved].mean()) if wins else None,
        mean_attempts_with_failure_penalty=float(failure_penalty.mean()),
        median_attempts_with_failure_penalty=float(np.median(failure_penalty)),
        worst_attempts=int(attempts.max()),
        attempt_distribution=distribution,
        latency_median_ms=float(np.median(latency_ms)) if latency_ms.size else 0.0,
        latency_p95_ms=float(np.percentile(latency_ms, 95)) if latency_ms.size else 0.0,
        throughput_episodes_per_s=(len(episodes) / duration_s) if duration_s > 0 else 0.0,
        total_duration_s=float(duration_s),
    )


def compute_metrics(result: BenchmarkResult) -> Metrics:
    return _metrics_from_episodes(
        result.episodes,
        max_attempts=result.max_attempts,
        duration_s=result.duration_s,
    )


def compute_group_metrics(runs: Iterable[BenchmarkResult]) -> Metrics:
    """Aggregate episodes across seeds/runs of the same solver."""
    run_list = list(runs)
    if not run_list:
        raise ValueError("At least one run is required")
    max_attempts_values = {run.max_attempts for run in run_list}
    if len(max_attempts_values) != 1:
        raise ValueError("Runs use different max_attempts values")
    episodes = [episode for run in run_list for episode in run.episodes]
    return _metrics_from_episodes(
        episodes,
        max_attempts=run_list[0].max_attempts,
        duration_s=sum(run.duration_s for run in run_list),
    )


def mean_candidates_by_step(
    episodes: Sequence[EpisodeResult],
    *,
    n_initial: int,
    max_attempts: int,
) -> tuple[float, ...]:
    """Mean remaining candidates after each turn, averaged over reached episodes."""
    values: list[float] = [float(n_initial)]
    for step in range(max_attempts):
        observed = [
            episode.candidates_after[step]
            for episode in episodes
            if len(episode.candidates_after) > step
        ]
        if not observed:
            break
        values.append(float(np.mean(observed)))
    return tuple(values)

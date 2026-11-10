"""Reusable diagnostics for behavioural analysis of Wordle solvers.

The module is deliberately NumPy-only (apart from the shared game core) so
that the same code can be used from scripts, notebooks and tests without
loading PyTorch or Stable-Baselines3.
"""

from __future__ import annotations

import math
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from typing import TYPE_CHECKING

import numpy as np
from numpy.typing import NDArray

from solvers.entropy import entropy_scores
from wordle.game import GameStatus
from wordle.modes import legal_action_mask

from .confidence import bootstrap_mean_ci, paired_bootstrap_diff
from .protocol import BenchmarkResult, EpisodeResult

if TYPE_CHECKING:  # pragma: no cover - typing only
    from wordle.config import GameConfig
    from wordle.patterns import PatternMatrix


@dataclass(frozen=True)
class StepDiagnostic:
    """What a solver did in one decision, from the visible state only."""

    step: int
    guess: str
    candidates_before: int
    candidates_after: int
    remaining_attempts: int
    chosen_entropy: float
    max_entropy: float
    entropy_rank: int
    n_legal_actions: int
    is_candidate: bool
    answer_still_possible: bool


@dataclass(frozen=True)
class EpisodeDiagnostic:
    answer: str
    solved: bool
    attempts: int
    steps: tuple[StepDiagnostic, ...]
    final_candidates: int
    answer_in_final_candidates: bool
    final_guess_was_candidate: bool | None

    @property
    def entropy_ratio(self) -> float:
        ratios = [
            step.chosen_entropy / step.max_entropy
            for step in self.steps
            if step.max_entropy > 0.0
        ]
        return float(np.mean(ratios)) if ratios else 1.0

    @property
    def top1_entropy_steps(self) -> int:
        return sum(1 for step in self.steps if step.entropy_rank == 0)

    @property
    def candidate_guesses(self) -> int:
        return sum(1 for step in self.steps if step.is_candidate)


def replay_episode_diagnostics(
    config: GameConfig,
    matrix: PatternMatrix,
    episode: EpisodeResult,
    *,
    entropy_cache: dict[tuple[bytes, bytes], NDArray[np.float64]] | None = None,
    cache_limit: int = 256,
) -> EpisodeDiagnostic:
    """Reconstruct per-step statistics without using the hidden answer.

    Candidate sets are rebuilt from the recorded guess/pattern sequence, which
    is exactly the information a solver had at decision time.  Entropy scores
    are recomputed from the shared pattern matrix.  An optional small cache
    avoids recomputing identical states (especially the opening position, which
    is shared by every episode of a benchmark).
    """
    if episode.attempts != len(episode.guesses):
        raise ValueError("Episode attempt count does not match its guess list")
    if len(episode.guesses) != len(episode.patterns):
        raise ValueError("Episode guesses and patterns have different lengths")

    prior = config.answer_prior
    prior_array = np.asarray(prior, dtype=np.float64) if prior is not None else None
    candidate_indices: NDArray[np.integer] = np.arange(config.n_answers, dtype=np.int32)
    records: list[tuple[str, int]] = []
    answer_index = config.answer_index[episode.answer]
    diagnostics: list[StepDiagnostic] = []

    for step_index, (guess, pattern_text) in enumerate(
        zip(episode.guesses, episode.patterns, strict=True)
    ):
        pattern = 0
        for position, signal in enumerate(pattern_text):
            pattern += int(signal) * (3**position)
        mask = legal_action_mask(
            config, records, candidate_indices, set(episode.guesses[:step_index])
        )
        legal_indices = np.flatnonzero(mask)
        guess_index = config.guess_index[guess]
        candidates_before_set = {int(index) for index in candidate_indices}
        candidates_before = int(candidate_indices.size)
        cache_key = None
        scores = None
        if entropy_cache is not None:
            cache_key = (candidate_indices.tobytes(), legal_indices.tobytes())
            scores = entropy_cache.get(cache_key)
        if scores is None:
            scores = entropy_scores(
                matrix,
                legal_indices,
                candidate_indices,
                prior=prior_array,
            )
            if entropy_cache is not None and cache_key is not None:
                if len(entropy_cache) >= cache_limit:
                    entropy_cache.clear()
                entropy_cache[cache_key] = scores
        position = int(np.flatnonzero(legal_indices == guess_index)[0])
        chosen = float(scores[position])
        maximum = float(scores.max()) if scores.size else 0.0
        rank = int((scores > chosen).sum())
        candidate_indices = matrix.filter_candidates(guess, pattern, candidate_indices)
        after = int(candidate_indices.size)
        diagnostics.append(
            StepDiagnostic(
                step=step_index + 1,
                guess=guess,
                candidates_before=candidates_before,
                candidates_after=after,
                remaining_attempts=config.max_attempts - step_index,
                chosen_entropy=chosen,
                max_entropy=maximum,
                entropy_rank=rank,
                n_legal_actions=int(legal_indices.size),
                is_candidate=guess_index in candidates_before_set,
                answer_still_possible=answer_index in candidates_before_set,
            )
        )
        records.append((guess, pattern))

    final_guess = config.answer_index.get(episode.guesses[-1]) if episode.guesses else None
    return EpisodeDiagnostic(
        answer=episode.answer,
        solved=episode.solved,
        attempts=episode.attempts,
        steps=tuple(diagnostics),
        final_candidates=int(candidate_indices.size),
        answer_in_final_candidates=bool(answer_index in candidate_indices),
        final_guess_was_candidate=(None if final_guess is None else diagnostics[-1].is_candidate),
    )


def summarize_diagnostics(
    diagnostics: Iterable[EpisodeDiagnostic],
) -> dict[str, float | int | dict[str, int]]:
    items = list(diagnostics)
    if not items:
        raise ValueError("At least one episode diagnostic is required")
    steps = [step for item in items for step in item.steps]
    losses = [item for item in items if not item.solved]
    final_candidates = [item.final_candidates for item in items]
    losses_with_one_candidate = sum(1 for item in losses if item.final_candidates == 1)
    answer_survived = sum(1 for item in losses if item.answer_in_final_candidates)
    never_candidate = sum(1 for item in items if item.candidate_guesses == 0)
    first_guesses = Counter(item.steps[0].guess for item in items if item.steps)
    entropy_ratios = [step.chosen_entropy / step.max_entropy for step in steps if step.max_entropy]
    return {
        "n_episodes": len(items),
        "n_losses": len(losses),
        "mean_entropy_ratio": float(np.mean(entropy_ratios)) if entropy_ratios else 1.0,
        "top1_entropy_share": float(
            np.mean([step.entropy_rank == 0 for step in steps])
        )
        if steps
        else 0.0,
        "candidate_guess_share": float(np.mean([step.is_candidate for step in steps]))
        if steps
        else 0.0,
        "mean_candidates_before": float(np.mean([step.candidates_before for step in steps]))
        if steps
        else 0.0,
        "mean_candidates_after": float(np.mean([step.candidates_after for step in steps]))
        if steps
        else 0.0,
        "final_candidates_mean": float(np.mean(final_candidates)),
        "final_candidates_median": float(np.median(final_candidates)),
        "losses_with_one_final_candidate": losses_with_one_candidate,
        "losses_with_one_final_candidate_share": (
            losses_with_one_candidate / len(losses) if losses else 0.0
        ),
        "losses_with_answer_still_candidate": answer_survived,
        "losses_with_answer_still_candidate_share": (
            answer_survived / len(losses) if losses else 0.0
        ),
        "episodes_without_candidate_guess": never_candidate,
        "episodes_without_candidate_guess_share": never_candidate / len(items),
        "first_guess_counts": dict(first_guesses.most_common(10)),
    }


def _episode_map(result: BenchmarkResult) -> dict[str, EpisodeResult]:
    return {episode.answer: episode for episode in result.episodes}


def paired_episode_comparison(
    first: BenchmarkResult,
    second: BenchmarkResult,
    *,
    n_boot: int = 4000,
    seed: int = 42,
) -> dict[str, float | int | list[float]]:
    """Compare two solvers answer-by-answer on exactly the same episodes."""
    if first.answers != second.answers:
        raise ValueError("Paired solvers were not evaluated on the same answer list")
    first_map = _episode_map(first)
    second_map = _episode_map(second)
    if set(first_map) != set(second_map):
        raise ValueError("Paired solvers have different episode sets")

    penalty_first: list[int] = []
    penalty_second: list[int] = []
    differences: list[int] = []
    wins_first = 0
    wins_second = 0
    for answer in first.answers:
        a = first_map[answer]
        b = second_map[answer]
        pa = a.attempts if a.solved else first.max_attempts + 1
        pb = b.attempts if b.solved else second.max_attempts + 1
        penalty_first.append(pa)
        penalty_second.append(pb)
        differences.append(pa - pb)
        wins_first += int(a.solved)
        wins_second += int(b.solved)

    estimate, low, high = bootstrap_mean_ci(differences, n_boot=n_boot, seed=seed)
    return {
        "n_episodes": len(first.answers),
        "first": first.solver_name,
        "second": second.solver_name,
        "wins_first": wins_first,
        "wins_second": wins_second,
        "win_rate_difference": (wins_first - wins_second) / len(first.answers),
        "mean_attempts_first": float(np.mean(penalty_first)),
        "mean_attempts_second": float(np.mean(penalty_second)),
        "mean_paired_difference": estimate,
        "mean_paired_difference_ci95": [low, high],
        "first_better_episodes": sum(1 for value in differences if value < 0),
        "tied_episodes": sum(1 for value in differences if value == 0),
        "second_better_episodes": sum(1 for value in differences if value > 0),
    }


def first_divergence(first: BenchmarkResult, second: BenchmarkResult) -> dict[str, float | int]:
    """How often two solvers choose the same guesses, and where they diverge."""
    if first.answers != second.answers:
        raise ValueError("Solvers were not evaluated on the same answer list")
    first_map = _episode_map(first)
    second_map = _episode_map(second)
    divergence_steps: list[int] = []
    same_full_trajectory = 0
    same_first_guess = 0
    for answer in first.answers:
        a = first_map[answer]
        b = second_map[answer]
        if a.guesses and b.guesses and a.guesses[0] == b.guesses[0]:
            same_first_guess += 1
        if a.guesses == b.guesses:
            same_full_trajectory += 1
            continue
        for step, (left, right) in enumerate(zip(a.guesses, b.guesses, strict=False), start=1):
            if left != right:
                divergence_steps.append(step)
                break
        else:
            divergence_steps.append(min(len(a.guesses), len(b.guesses)) + 1)
    return {
        "n_episodes": len(first.answers),
        "same_first_guess": same_first_guess,
        "same_first_guess_share": same_first_guess / len(first.answers),
        "same_full_trajectory": same_full_trajectory,
        "same_full_trajectory_share": same_full_trajectory / len(first.answers),
        "mean_first_divergence_step": float(np.mean(divergence_steps))
        if divergence_steps
        else math.nan,
    }


def latency_summary(result: BenchmarkResult) -> dict[str, float | int]:
    latencies = np.array(
        [latency for episode in result.episodes for latency in episode.decision_latencies_s],
        dtype=np.float64,
    )
    if latencies.size == 0:
        raise ValueError("Benchmark result has no recorded decision latencies")
    milliseconds = latencies * 1000.0
    return {
        "n_decisions": int(milliseconds.size),
        "median_ms": float(np.median(milliseconds)),
        "mean_ms": float(milliseconds.mean()),
        "p90_ms": float(np.percentile(milliseconds, 90)),
        "p95_ms": float(np.percentile(milliseconds, 95)),
        "p99_ms": float(np.percentile(milliseconds, 99)),
        "max_ms": float(milliseconds.max()),
        "throughput_episodes_per_s": float(result.n_episodes / result.duration_s)
        if result.duration_s > 0
        else 0.0,
    }


def attempt_distribution(result: BenchmarkResult) -> dict[str, int]:
    distribution = {str(attempt): 0 for attempt in range(1, result.max_attempts + 1)}
    distribution["failed"] = 0
    for episode in result.episodes:
        key = str(episode.attempts) if episode.solved else "failed"
        distribution[key] = distribution.get(key, 0) + 1
    return distribution


def solver_attempts(result: BenchmarkResult) -> NDArray[np.int64]:
    """Failure-penalized attempt count per episode, in ``answers`` order."""
    return np.array(
        [
            episode.attempts if episode.solved else result.max_attempts + 1
            for episode in result.episodes
        ],
        dtype=np.int64,
    )


def paired_difference_vector(first: BenchmarkResult, second: BenchmarkResult) -> NDArray[np.int64]:
    """Answer-aligned attempt differences ``first - second``."""
    if first.answers != second.answers:
        raise ValueError("Solvers were not evaluated on the same answer list")
    return solver_attempts(first) - solver_attempts(second)


def paired_bootstrap_attempt_difference(
    first: BenchmarkResult,
    second: BenchmarkResult,
    *,
    n_boot: int = 4000,
    seed: int = 42,
) -> tuple[float, float, float]:
    return paired_bootstrap_diff(
        solver_attempts(first),
        solver_attempts(second),
        n_boot=n_boot,
        seed=seed,
    )


def status_count(result: BenchmarkResult) -> dict[str, int]:
    counts = Counter(episode.status for episode in result.episodes)
    counts.setdefault(GameStatus.WON.value, 0)
    counts.setdefault(GameStatus.LOST.value, 0)
    return dict(counts)

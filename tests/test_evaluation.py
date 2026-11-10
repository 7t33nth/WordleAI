"""Evaluation tests: splits, metrics, confidence intervals and reports."""

from __future__ import annotations

import json

import pytest

from evaluation.confidence import bootstrap_mean_ci, paired_bootstrap_diff, wilson_interval
from evaluation.metrics import compute_group_metrics, mean_candidates_by_step
from evaluation.protocol import (
    BenchmarkResult,
    EpisodeResult,
    benchmark_solver,
    load_results,
    run_episode,
    save_results,
)
from evaluation.report import generate_report
from evaluation.splits import (
    get_or_create_split,
    load_split,
    make_answer_split,
    save_split,
)
from solvers.entropy import EntropySolver
from solvers.random_solver import CandidateRandomSolver
from wordle.errors import ConfigError


def _episode(answer="crane", attempts=3, solved=True, latency=0.01):
    return EpisodeResult(
        answer=answer,
        solved=solved,
        attempts=attempts,
        status="won" if solved else "lost",
        guesses=("slate",) * attempts,
        patterns=("00100",) * attempts,
        candidates_after=tuple(max(1, 8 - step) for step in range(attempts)),
        decision_latencies_s=(latency,) * attempts,
    )


def test_split_is_deterministic_and_disjoint(real_config):
    first = make_answer_split(real_config, seed=42)
    second = make_answer_split(real_config, seed=42)
    assert first == second
    assert len(first.train) == 1620
    assert len(first.validation) == 347
    assert len(first.test) == 348
    all_words = first.train + first.validation + first.test
    assert len(all_words) == real_config.n_answers
    assert len(set(all_words)) == len(all_words)
    assert set(all_words) == set(real_config.answer_words)


def test_split_roundtrip_and_locking(real_config, tmp_path):
    split = make_answer_split(real_config, seed=7)
    path = tmp_path / "split.json"
    save_split(split, path)
    loaded = load_split(path, real_config)
    assert loaded == split

    # An existing split is loaded, never silently regenerated.
    locked = get_or_create_split(real_config, seed=7, path=path)
    assert locked == split

    other = make_answer_split(real_config, seed=8)
    assert other != split
    path.write_text(json.dumps(other.to_dict()), encoding="utf-8")
    with pytest.raises(ConfigError, match="Locked split"):
        get_or_create_split(real_config, seed=7, path=path)


def test_split_rejects_wrong_config(real_config, small_config, tmp_path):
    split = make_answer_split(small_config, seed=1)
    path = tmp_path / "split.json"
    save_split(split, path)
    with pytest.raises(ConfigError):
        load_split(path, real_config)


def test_metrics_on_synthetic_episodes():
    episodes = [
        _episode("crane", attempts=3, solved=True),
        _episode("slate", attempts=6, solved=False),
    ]
    result = BenchmarkResult(
        solver_name="toy",
        config_name="toy",
        config_fingerprint="x",
        dataset_version="v",
        language_id="en",
        word_length=5,
        max_attempts=6,
        n_answers=8,
        mode="normal",
        split_name="test",
        seed=1,
        answers=("crane", "slate"),
        episodes=tuple(episodes),
        duration_s=2.0,
        generated_at="2026-01-01T00:00:00+00:00",
    )
    metrics = compute_group_metrics([result])
    assert metrics.n_episodes == 2
    assert metrics.wins == 1
    assert metrics.win_rate == 0.5
    assert metrics.mean_attempts_on_wins == 3.0
    assert metrics.mean_attempts_with_failure_penalty == 5.0
    assert metrics.median_attempts_with_failure_penalty == 5.0
    assert metrics.worst_attempts == 6
    assert metrics.attempt_distribution["3"] == 1
    # The failed game used six attempts but must not also appear in the "6" bucket.
    assert metrics.attempt_distribution["6"] == 0
    assert metrics.attempt_distribution["failed"] == 1
    assert metrics.latency_median_ms == pytest.approx(10.0)
    assert metrics.throughput_episodes_per_s == 1.0


def test_wilson_interval_known_values():
    low, high = wilson_interval(0, 10)
    assert low == pytest.approx(0.0, abs=1e-12)
    assert high == pytest.approx(0.2775, abs=1e-3)
    low, high = wilson_interval(10, 10)
    assert low == pytest.approx(0.7225, abs=1e-3)
    assert high == pytest.approx(1.0, abs=1e-12)
    low, high = wilson_interval(5, 10)
    assert low < 0.5 < high


def test_bootstrap_and_paired_difference():
    estimate, low, high = bootstrap_mean_ci([1, 2, 3, 4], n_boot=500, seed=1)
    assert estimate == 2.5
    assert low <= estimate <= high
    estimate, low, high = paired_bootstrap_diff([2, 3, 4], [1, 1, 1], n_boot=500, seed=1)
    assert estimate == pytest.approx(2.0)
    assert low <= estimate <= high


def test_run_episode_and_benchmark(small_config, small_matrix):
    episode = run_episode(
        small_config,
        CandidateRandomSolver(seed=1),
        "crane",
        small_matrix,
    )
    assert episode.attempts >= 1
    assert episode.attempts <= small_config.max_attempts
    assert len(episode.guesses) == episode.attempts
    assert len(episode.patterns) == episode.attempts
    assert episode.status in {"won", "lost"}

    answers = small_config.answer_words[:3]
    result = benchmark_solver(
        small_config,
        "b3",
        lambda seed: EntropySolver(small_matrix, seed=seed),
        answers,
        small_matrix,
        split_name="test",
        seed=42,
    )
    assert result.n_episodes == 3
    assert result.answers == answers
    assert result.win_rate == pytest.approx(result.wins / 3)
    assert result.config_fingerprint == small_config.dictionary_fingerprint


def test_save_and_load_results(tmp_path, small_config, small_matrix):
    result = benchmark_solver(
        small_config,
        "b1",
        lambda seed: CandidateRandomSolver(seed=seed),
        small_config.answer_words[:2],
        small_matrix,
        seed=3,
    )
    path = save_results([result], tmp_path / "results.json")
    loaded = load_results(path)
    assert loaded == (result,)


def test_candidate_reduction_series():
    episodes = [
        _episode("crane", attempts=3),
        _episode("slate", attempts=1),
    ]
    series = mean_candidates_by_step(episodes, n_initial=8, max_attempts=6)
    assert series[0] == 8.0
    assert len(series) >= 2


def test_report_generation(tmp_path, small_config, small_matrix):
    answers = small_config.answer_words[:3]
    results = [
        benchmark_solver(
            small_config,
            "b0_random_guess",
            lambda seed: CandidateRandomSolver(seed=seed),
            answers,
            small_matrix,
            seed=5,
        ),
        benchmark_solver(
            small_config,
            "b3_greedy_entropy",
            lambda seed: EntropySolver(small_matrix, seed=seed),
            answers,
            small_matrix,
            seed=5,
        ),
    ]
    output = tmp_path / "report"
    summary = generate_report(results, output, title="Test report")
    assert summary.exists()
    assert (output / "metrics.json").exists()
    assert (output / "episodes.csv").exists()
    for name in (
        "attempts_distribution.png",
        "win_rate_ci.png",
        "mean_attempts.png",
        "candidates_remaining.png",
    ):
        path = output / name
        assert path.exists() and path.stat().st_size > 0
    payload = json.loads((output / "metrics.json").read_text(encoding="utf-8"))
    assert len(payload["solvers"]) == 2
    assert "Win rate" in summary.read_text(encoding="utf-8")

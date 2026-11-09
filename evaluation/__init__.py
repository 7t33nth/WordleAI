"""Evaluation protocol, metrics and reporting."""

from __future__ import annotations

from .confidence import bootstrap_mean_ci, paired_bootstrap_diff, wilson_interval
from .metrics import Metrics, compute_metrics
from .protocol import (
    BenchmarkResult,
    EpisodeResult,
    benchmark_solver,
    load_results,
    run_episode,
    save_results,
)
from .report import generate_report
from .splits import AnswerSplit, get_or_create_split, load_split, make_answer_split, save_split

__all__ = [
    "AnswerSplit",
    "BenchmarkResult",
    "EpisodeResult",
    "Metrics",
    "benchmark_solver",
    "bootstrap_mean_ci",
    "compute_metrics",
    "generate_report",
    "get_or_create_split",
    "load_results",
    "load_split",
    "make_answer_split",
    "paired_bootstrap_diff",
    "run_episode",
    "save_results",
    "save_split",
    "wilson_interval",
]

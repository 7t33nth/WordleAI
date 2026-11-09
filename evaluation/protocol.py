"""Reproducible episode and benchmark execution."""

from __future__ import annotations

import json
import time
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING

import numpy as np

from wordle.errors import WordleAIError
from wordle.game import GameStatus, WordleGame
from wordle.patterns import PatternMatrix

if TYPE_CHECKING:  # pragma: no cover - typing only
    from solvers.base import Solver
    from wordle.config import GameConfig


SolverFactory = Callable[[int], "Solver"]
ProgressCallback = Callable[[int, int, "EpisodeResult"], None]


@dataclass(frozen=True)
class EpisodeResult:
    answer: str
    solved: bool
    attempts: int
    status: str
    guesses: tuple[str, ...]
    patterns: tuple[str, ...]
    candidates_after: tuple[int, ...]
    decision_latencies_s: tuple[float, ...]

    @property
    def final_candidates(self) -> int | None:
        return self.candidates_after[-1] if self.candidates_after else None

    def to_dict(self) -> dict:
        return {
            "answer": self.answer,
            "solved": self.solved,
            "attempts": self.attempts,
            "status": self.status,
            "guesses": list(self.guesses),
            "patterns": list(self.patterns),
            "candidates_after": list(self.candidates_after),
            "decision_latencies_s": list(self.decision_latencies_s),
        }

    @classmethod
    def from_dict(cls, data: dict) -> EpisodeResult:
        return cls(
            answer=str(data["answer"]),
            solved=bool(data["solved"]),
            attempts=int(data["attempts"]),
            status=str(data["status"]),
            guesses=tuple(str(item) for item in data["guesses"]),
            patterns=tuple(str(item) for item in data["patterns"]),
            candidates_after=tuple(int(item) for item in data["candidates_after"]),
            decision_latencies_s=tuple(float(item) for item in data["decision_latencies_s"]),
        )


@dataclass(frozen=True)
class BenchmarkResult:
    solver_name: str
    config_name: str
    config_fingerprint: str
    dataset_version: str
    language_id: str
    word_length: int
    max_attempts: int
    n_answers: int
    mode: str
    split_name: str
    seed: int
    answers: tuple[str, ...]
    episodes: tuple[EpisodeResult, ...]
    duration_s: float
    generated_at: str

    @property
    def n_episodes(self) -> int:
        return len(self.episodes)

    @property
    def wins(self) -> int:
        return sum(1 for episode in self.episodes if episode.solved)

    @property
    def win_rate(self) -> float:
        return self.wins / self.n_episodes if self.n_episodes else 0.0

    def to_dict(self) -> dict:
        return {
            "schema": "wordle-ai/benchmark-v1",
            "solver_name": self.solver_name,
            "config_name": self.config_name,
            "config_fingerprint": self.config_fingerprint,
            "dataset_version": self.dataset_version,
            "language_id": self.language_id,
            "word_length": self.word_length,
            "max_attempts": self.max_attempts,
            "n_answers": self.n_answers,
            "mode": self.mode,
            "split_name": self.split_name,
            "seed": self.seed,
            "duration_s": self.duration_s,
            "generated_at": self.generated_at,
            "answers": list(self.answers),
            "episodes": [episode.to_dict() for episode in self.episodes],
        }

    @classmethod
    def from_dict(cls, data: dict) -> BenchmarkResult:
        return cls(
            solver_name=str(data["solver_name"]),
            config_name=str(data["config_name"]),
            config_fingerprint=str(data["config_fingerprint"]),
            dataset_version=str(data["dataset_version"]),
            language_id=str(data["language_id"]),
            word_length=int(data["word_length"]),
            max_attempts=int(data["max_attempts"]),
            n_answers=int(data["n_answers"]),
            mode=str(data["mode"]),
            split_name=str(data["split_name"]),
            seed=int(data["seed"]),
            answers=tuple(str(word) for word in data["answers"]),
            episodes=tuple(EpisodeResult.from_dict(item) for item in data["episodes"]),
            duration_s=float(data["duration_s"]),
            generated_at=str(data["generated_at"]),
        )


def episode_seed(base_seed: int, episode_index: int) -> int:
    """Derive a stable, solver-independent seed for one episode."""
    state = np.random.SeedSequence([int(base_seed), int(episode_index)]).generate_state(1)
    return int(state[0])


def run_episode(
    config: GameConfig,
    solver: Solver,
    answer: str,
    matrix: PatternMatrix,
) -> EpisodeResult:
    """Play one complete game with a solver and record the trajectory."""
    game = WordleGame(config, matrix)
    state = game.reset(answer)
    latencies: list[float] = []
    guesses: list[str] = []
    patterns: list[str] = []
    candidates_after: list[int] = []
    status = GameStatus.IN_PROGRESS

    while status is GameStatus.IN_PROGRESS:
        start = time.perf_counter()
        guess = solver.select_guess(state)
        latencies.append(time.perf_counter() - start)
        step = game.step(guess)
        guesses.append(step.record.word)
        patterns.append(step.record.pattern_str)
        candidates_after.append(step.record.candidates_after)
        status = step.status
        if status is GameStatus.IN_PROGRESS:
            state = game.state
            solver.observe(state)
        if len(guesses) > config.max_attempts:
            raise WordleAIError("Game exceeded max_attempts without reaching a terminal state")

    return EpisodeResult(
        answer=game.answer,
        solved=status is GameStatus.WON,
        attempts=len(guesses),
        status=status.value,
        guesses=tuple(guesses),
        patterns=tuple(patterns),
        candidates_after=tuple(candidates_after),
        decision_latencies_s=tuple(latencies),
    )


def benchmark_solver(
    config: GameConfig,
    solver_name: str,
    solver_factory: SolverFactory,
    answers: Iterable[str],
    matrix: PatternMatrix,
    *,
    split_name: str = "test",
    seed: int = 42,
    progress: ProgressCallback | None = None,
) -> BenchmarkResult:
    """Evaluate one solver on a fixed answer set with one base seed."""
    answer_list = tuple(answers)
    if not answer_list:
        raise ValueError("At least one answer is required for a benchmark")
    unknown = set(answer_list) - set(config.answer_words)
    if unknown:
        raise ValueError(f"Benchmark answers are not in the config: {sorted(unknown)[:5]}")

    started = time.perf_counter()
    episodes: list[EpisodeResult] = []
    for index, answer in enumerate(answer_list):
        solver = solver_factory(episode_seed(seed, index))
        episode = run_episode(config, solver, answer, matrix)
        episodes.append(episode)
        if progress is not None:
            progress(index + 1, len(answer_list), episode)
    duration = time.perf_counter() - started

    return BenchmarkResult(
        solver_name=solver_name,
        config_name=config.name,
        config_fingerprint=config.dictionary_fingerprint,
        dataset_version=config.dataset_version,
        language_id=config.language.language_id,
        word_length=config.word_length,
        max_attempts=config.max_attempts,
        n_answers=config.n_answers,
        mode=config.mode,
        split_name=split_name,
        seed=int(seed),
        answers=answer_list,
        episodes=tuple(episodes),
        duration_s=duration,
        generated_at=datetime.now(UTC).isoformat(),
    )


def save_results(results: Iterable[BenchmarkResult], path: str | Path) -> Path:
    destination = Path(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "schema": "wordle-ai/results-v1",
        "runs": [result.to_dict() for result in results],
    }
    destination.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    return destination


def load_results(path: str | Path) -> tuple[BenchmarkResult, ...]:
    source = Path(path)
    data = json.loads(source.read_text(encoding="utf-8"))
    return tuple(BenchmarkResult.from_dict(item) for item in data["runs"])


def group_runs_by_solver(
    results: Iterable[BenchmarkResult],
) -> Mapping[str, tuple[BenchmarkResult, ...]]:
    grouped: dict[str, list[BenchmarkResult]] = {}
    for result in results:
        grouped.setdefault(result.solver_name, []).append(result)
    return {name: tuple(runs) for name, runs in grouped.items()}

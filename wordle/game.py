"""Game loop, state and candidate filtering."""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

import numpy as np
from numpy.typing import NDArray

from .config import GameConfig
from .constraints import LetterConstraints, derive_constraints
from .errors import GameOverError, IllegalGuessError, WordleAIError
from .modes import legal_action_mask, pattern_is_all_green
from .normalize import normalize_word
from .patterns import PatternMatrix, pattern_str


class GameStatus(StrEnum):
    IN_PROGRESS = "in_progress"
    WON = "won"
    LOST = "lost"


@dataclass(frozen=True)
class GuessRecord:
    word: str
    pattern: int
    pattern_str: str
    candidates_before: int
    candidates_after: int


@dataclass(frozen=True)
class StepResult:
    record: GuessRecord
    status: GameStatus
    remaining_attempts: int


@dataclass(frozen=True)
class GameStateView:
    """Solver-visible state. It intentionally contains no hidden answer."""

    config: GameConfig
    remaining_attempts: int
    records: tuple[GuessRecord, ...]
    candidate_indices: NDArray[np.integer]
    legal_guess_indices: NDArray[np.integer]
    used_guesses: frozenset[str]
    status: GameStatus

    def __post_init__(self) -> None:
        for field_name in ("candidate_indices", "legal_guess_indices"):
            array = getattr(self, field_name)
            array.setflags(write=False)

    @property
    def attempts_used(self) -> int:
        return len(self.records)

    @property
    def n_candidates(self) -> int:
        return int(self.candidate_indices.size)

    @property
    def candidate_words(self) -> tuple[str, ...]:
        return tuple(self.config.answer_words[int(i)] for i in self.candidate_indices)

    @property
    def legal_guesses(self) -> tuple[str, ...]:
        return tuple(self.config.guess_words[int(i)] for i in self.legal_guess_indices)

    @property
    def is_over(self) -> bool:
        return self.status is not GameStatus.IN_PROGRESS

    @property
    def record_pairs(self) -> tuple[tuple[str, int], ...]:
        return tuple((record.word, record.pattern) for record in self.records)

    @property
    def constraints(self) -> LetterConstraints:
        return derive_constraints(self.record_pairs, self.config.language, self.config.word_length)


class WordleGame:
    """A single game instance with a shared, precomputed pattern matrix."""

    def __init__(self, config: GameConfig, matrix: PatternMatrix | None = None) -> None:
        self.config = config
        self.matrix = matrix if matrix is not None else PatternMatrix.from_config(config)
        if self.matrix.guess_words != config.guess_words:
            raise WordleAIError("Pattern matrix guess order does not match the game config")
        if self.matrix.answer_words != config.answer_words:
            raise WordleAIError("Pattern matrix answer order does not match the game config")
        if self.matrix.word_length != config.word_length:
            raise WordleAIError("Pattern matrix length does not match the game config")

        self._answer: str | None = None
        self._records: list[GuessRecord] = []
        self._candidate_indices: NDArray[np.integer] | None = None
        self._used_guesses: set[str] = set()
        self._status: GameStatus | None = None

    @property
    def started(self) -> bool:
        return self._status is not None

    @property
    def answer(self) -> str:
        if self._answer is None:
            raise WordleAIError("Game has not been started")
        return self._answer

    @property
    def status(self) -> GameStatus:
        if self._status is None:
            raise WordleAIError("Game has not been started")
        return self._status

    @property
    def remaining_attempts(self) -> int:
        return self.config.max_attempts - len(self._records)

    @property
    def guesses(self) -> tuple[str, ...]:
        return tuple(record.word for record in self._records)

    @property
    def state(self) -> GameStateView:
        if self._status is None or self._candidate_indices is None:
            raise WordleAIError("Game has not been started")
        candidate_indices = self._candidate_indices.copy()
        mask = legal_action_mask(
            self.config,
            self.record_pairs,
            candidate_indices,
            self._used_guesses,
        )
        return GameStateView(
            config=self.config,
            remaining_attempts=self.remaining_attempts,
            records=tuple(self._records),
            candidate_indices=candidate_indices,
            legal_guess_indices=np.flatnonzero(mask),
            used_guesses=frozenset(self._used_guesses),
            status=self._status,
        )

    @property
    def record_pairs(self) -> tuple[tuple[str, int], ...]:
        return tuple((record.word, record.pattern) for record in self._records)

    def reset(self, answer: str) -> GameStateView:
        """Start a new game with a hidden answer from the answer dictionary."""
        normalized = normalize_word(
            answer,
            self.config.language,
            expected_length=self.config.word_length,
            context="answer",
        )
        if normalized not in self.config.answers:
            raise WordleAIError(
                f"Answer {normalized!r} is not in the {self.config.dataset_version!r} "
                f"answer dictionary ({self.config.n_answers} words)"
            )

        self._answer = normalized
        self._records = []
        self._candidate_indices = np.arange(self.config.n_answers, dtype=np.int32)
        self._used_guesses = set()
        self._status = GameStatus.IN_PROGRESS
        return self.state

    def step(self, guess: str) -> StepResult:
        """Submit a guess, validate mode legality, and update the game state."""
        if self._status is None:
            raise WordleAIError("Game has not been started")
        if self._status is not GameStatus.IN_PROGRESS:
            raise GameOverError(f"Game is already finished ({self._status.value})")
        if self._candidate_indices is None or self._answer is None:
            raise WordleAIError("Internal game state is incomplete")

        normalized = normalize_word(
            guess,
            self.config.language,
            expected_length=self.config.word_length,
            context="guess",
        )
        guess_index = self.config.guess_index.get(normalized)
        if guess_index is None:
            raise IllegalGuessError(
                f"Guess {normalized!r} is not in the guess dictionary "
                f"({self.config.n_guesses} words)"
            )

        mask = legal_action_mask(
            self.config,
            self.record_pairs,
            self._candidate_indices,
            self._used_guesses,
        )
        if not mask[guess_index]:
            if normalized in self._used_guesses and not self.config.allow_repeat_guesses:
                raise IllegalGuessError(f"Repeated guess {normalized!r} is not allowed")
            raise IllegalGuessError(
                f"Guess {normalized!r} is not legal in {self.config.mode!r} mode"
            )

        candidates_before = int(self._candidate_indices.size)
        pattern = int(self.matrix.pattern_between(normalized, self._answer))
        self._candidate_indices = self.matrix.filter_candidates(
            normalized, pattern, self._candidate_indices
        )
        record = GuessRecord(
            word=normalized,
            pattern=pattern,
            pattern_str=pattern_str(pattern, self.config.word_length),
            candidates_before=candidates_before,
            candidates_after=int(self._candidate_indices.size),
        )
        self._records.append(record)
        self._used_guesses.add(normalized)

        if pattern_is_all_green(pattern, self.config.word_length):
            self._status = GameStatus.WON
        elif len(self._records) >= self.config.max_attempts:
            self._status = GameStatus.LOST

        return StepResult(
            record=record,
            status=self._status,
            remaining_attempts=self.remaining_attempts,
        )

"""Pydantic request/response models for the product API."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

GameStatusLiteral = Literal["in_progress", "won", "lost"]


class ConfigOut(BaseModel):
    name: str
    language: str
    word_length: int
    mode: str
    max_attempts: int
    n_answers: int
    n_guesses: int
    alphabet: list[str]
    allow_repeat_guesses: bool
    rule_set: str
    letter_variants: dict[str, str] = Field(default_factory=dict)


class GuessOut(BaseModel):
    word: str
    pattern: str
    signals: list[int]
    candidates_before: int
    candidates_after: int


class GameStateOut(BaseModel):
    session_id: str
    config: ConfigOut
    status: GameStatusLiteral
    attempts_used: int
    remaining_attempts: int
    max_attempts: int
    guesses: list[GuessOut]
    answer: str | None = None
    assisted: bool = False
    ai_played: bool = False
    created_at: str | None = None
    updated_at: str | None = None
    session_token: str | None = None


class LanguageGroupOut(BaseModel):
    id: str
    lengths: dict[int, list[ConfigOut]]


class CatalogOut(BaseModel):
    languages: list[LanguageGroupOut]
    errors: list[str] = Field(default_factory=list)


class CreateGameRequest(BaseModel):
    config: str = Field(min_length=1, max_length=64)


class GuessRequest(BaseModel):
    guess: str = Field(min_length=1, max_length=32)


class HintOut(BaseModel):
    word: str
    entropy: float | None
    candidates: int
    legal_guesses: int
    assisted: bool = True
    solver: str = "bc"
    model_label: str = "BC — trained behavioral-cloning agent"
    # Set when the hint came from the B4 backup because BC was unavailable.
    fallback_reason: str | None = None


class HintResponse(BaseModel):
    hint: HintOut
    state: GameStateOut


class SolverInfoOut(BaseModel):
    key: str
    label: str
    kind: Literal["algorithm", "learned", "experimental"]
    role: Literal["primary", "baseline", "experimental"] = "baseline"
    available: bool
    reason: str | None = None


class AISolveRequest(BaseModel):
    config: str = Field(min_length=1, max_length=64)
    solver: str = Field(default="b4", min_length=1, max_length=32)
    seed: int | None = Field(default=None, ge=0, le=2**31 - 1)


class AIStepOut(BaseModel):
    guess: str
    pattern: str
    signals: list[int]
    candidates_before: int
    candidates_after: int
    legal_actions_before: int
    remaining_attempts: int
    entropy: float | None = None


class AISolveOut(BaseModel):
    config: ConfigOut
    solver: str
    role: str = "primary"
    model: str = "bc"
    model_label: str = "BC — trained behavioral-cloning agent"
    seed: int
    answer: str
    status: GameStatusLiteral
    solved: bool
    attempts: int
    duration_s: float
    candidates_initial: int
    steps: list[AIStepOut]


class BenchmarkRequest(BaseModel):
    config: str = Field(min_length=1, max_length=64)
    solvers: list[str] = Field(default_factory=lambda: ["b4", "b3", "b2"], max_length=6)
    episodes: int = Field(default=10, ge=1, le=50)
    seed: int = Field(default=42, ge=0, le=2**31 - 1)

    @field_validator("solvers")
    @classmethod
    def _unique_solvers(cls, value: list[str]) -> list[str]:
        cleaned = list(dict.fromkeys(value))
        if not cleaned:
            raise ValueError("At least one solver is required")
        return cleaned


class BenchmarkSolverOut(BaseModel):
    solver: str
    games: int
    wins: int
    win_rate: float
    avg_attempts: float
    distribution: list[int]
    error: str | None = None


class BenchmarkOut(BaseModel):
    config: ConfigOut
    seed: int
    episodes: int
    results: list[BenchmarkSolverOut]


class FeedbackIn(BaseModel):
    word: str = Field(min_length=1, max_length=32)
    signals: list[int] = Field(min_length=1, max_length=32)

    @field_validator("signals")
    @classmethod
    def _signals_in_range(cls, value: list[int]) -> list[int]:
        if any(signal not in (0, 1, 2) for signal in value):
            raise ValueError("signals must contain only 0, 1 and 2")
        return value


class AnalyzeRequest(BaseModel):
    config: str = Field(min_length=1, max_length=64)
    guesses: list[FeedbackIn] = Field(default_factory=list, max_length=20)
    include_hint: bool = True
    # The active game of this player; if the board matches it, the game is
    # marked as played with a hint.  The token travels in X-Session-Token.
    session_id: str | None = Field(default=None, max_length=64)


class AnalyzeRecordOut(BaseModel):
    word: str
    pattern: str
    candidates_before: int
    candidates_after: int


class AnalyzeOut(BaseModel):
    config: ConfigOut
    records: list[AnalyzeRecordOut]
    candidates: list[str]
    candidates_total: int
    legal_guesses: int
    hint: HintOut | None = None
    hint_unavailable_reason: str | None = None
    # True when the answer list had no candidates and the full guess list was used.
    extended_dictionary: bool = False
    # True when this board matched the player's unfinished game and marked it assisted.
    marked_game_assisted: bool = False


class BCModelOut(BaseModel):
    config: str
    available: bool
    reason: str | None = None
    checkpoint: str | None = None
    parameters: int | None = None
    architecture: dict[str, Any] = Field(default_factory=dict)
    training: dict[str, Any] = Field(default_factory=dict)
    best_epoch: int | None = None
    best_monitor_loss: float | None = None
    observation_version: str | None = None


class BCOut(BaseModel):
    primary: str = "bc"
    torch_available: bool
    models: list[BCModelOut]


class OverviewOut(BaseModel):
    solvers: list[SolverInfoOut]
    config_count: int
    notes: list[str]

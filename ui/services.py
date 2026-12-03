"""Framework-independent application services for the WordleAI UI.

The interface only orchestrates the shared core: configuration loading,
normalization, dictionaries, the pattern matrix, game rules and solvers.  No
Wordle rule is reimplemented here.  This module deliberately does not import
Streamlit, so the service layer can be tested without the optional UI stack.
"""

from __future__ import annotations

import importlib.util
import random
import threading
import time
from collections import OrderedDict
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from numpy.typing import NDArray

from solvers.base import Solver
from solvers.entropy import CandidateTieBreakEntropySolver, EntropySolver
from solvers.heuristics import FrequencySolver
from solvers.random_solver import CandidateRandomSolver, RandomGuessSolver
from wordle.cache import default_cache_dir, load_or_build_matrix
from wordle.config import GameConfig, default_project_root, load_game_config
from wordle.errors import IllegalGuessError, WordleAIError
from wordle.game import GameStateView, GameStatus, GuessRecord, StepResult, WordleGame
from wordle.modes import legal_action_mask
from wordle.normalize import normalize_word
from wordle.patterns import PatternMatrix, encode_signals, pattern_str

# Optional checkpoints are intentionally explicit: a UI option is offered only
# when the checkpoint exists and passes the core compatibility checks.
BC_CHECKPOINTS: dict[str, str] = {
    "en_5_normal": "models/bc_en5/bc_model.pt",
    "en_5_hard": "models/bc_en5_hard_subset/bc_model.pt",
    "ru_5_normal": "models/bc_ru5/bc_model.pt",
}

SOLVER_LABELS: tuple[tuple[str, str], ...] = (
    ("b4", "B4 — entropy + candidate tie-break"),
    ("b3", "B3 — greedy entropy"),
    ("b2", "B2 — frequency heuristic"),
    ("b1", "B1 — random candidate"),
    ("b0", "B0 — random guess"),
    ("bc", "BC — learned candidate scorer (if available)"),
)

MODE_LABELS = {
    "normal": "Normal Mode",
    "hard": "Hard Mode (hard_v1, custom rules)",
    "strict_candidate": "Strict candidate (experimental)",
}


@dataclass(frozen=True)
class ConfigCatalog:
    """Validated game configurations and load errors from ``configs/games``."""

    configs: tuple[GameConfig, ...]
    errors: tuple[str, ...] = ()

    def by_name(self, name: str) -> GameConfig:
        for config in self.configs:
            if config.name == name:
                return config
        raise KeyError(name)

    def languages(self) -> tuple[str, ...]:
        return tuple(sorted({config.language.language_id for config in self.configs}))

    def lengths(self, language_id: str) -> tuple[int, ...]:
        return tuple(
            sorted(
                {
                    config.word_length
                    for config in self.configs
                    if config.language.language_id == language_id
                }
            )
        )

    def options(self, language_id: str, word_length: int) -> tuple[GameConfig, ...]:
        return tuple(
            config
            for config in self.configs
            if config.language.language_id == language_id and config.word_length == word_length
        )


_CATALOGS: dict[Path, ConfigCatalog] = {}
_CATALOGS_LOCK = threading.RLock()

_MATRICES: OrderedDict[str, PatternMatrix] = OrderedDict()
_MATRIX_LOCKS: dict[str, threading.Lock] = {}
_MATRIX_GUARD = threading.RLock()
_MATRIX_CACHE_SIZE = 4
_MATRIX_CACHE_MAX_BYTES = 256 * 1024 * 1024


def configure_matrix_cache(*, max_entries: int = 4, max_bytes: int = 256 * 1024 * 1024) -> None:
    """Bound the process-local matrix cache (LRU + byte budget)."""
    global _MATRIX_CACHE_SIZE, _MATRIX_CACHE_MAX_BYTES
    with _MATRIX_GUARD:
        _MATRIX_CACHE_SIZE = max(1, int(max_entries))
        _MATRIX_CACHE_MAX_BYTES = max(32 * 1024 * 1024, int(max_bytes))
        _evict_matrices_locked()


def load_catalog(
    root: str | Path | None = None,
    *,
    force: bool = False,
) -> ConfigCatalog:
    """Load and validate every game config once per project root."""
    project_root = Path(root).resolve() if root is not None else default_project_root()
    with _CATALOGS_LOCK:
        if not force and project_root in _CATALOGS:
            return _CATALOGS[project_root]

        configs: list[GameConfig] = []
        errors: list[str] = []
        for path in sorted((project_root / "configs" / "games").glob("*.yaml")):
            try:
                configs.append(load_game_config(path, project_root=project_root))
            except WordleAIError as exc:
                errors.append(f"{path.name}: {exc}")
        catalog = ConfigCatalog(tuple(configs), tuple(errors))
        _CATALOGS[project_root] = catalog
        return catalog


def get_config(name: str, root: str | Path | None = None) -> GameConfig:
    return load_catalog(root).by_name(name)


def _evict_matrices_locked() -> None:
    while len(_MATRICES) > 1 and (
        len(_MATRICES) > _MATRIX_CACHE_SIZE
        or sum(matrix.memory_bytes for matrix in _MATRICES.values()) > _MATRIX_CACHE_MAX_BYTES
    ):
        _MATRICES.popitem(last=False)


def get_matrix(config: GameConfig) -> PatternMatrix:
    """Return the cached pattern matrix, building it on first use.

    The cache is a byte-bounded LRU and each key has a single-flight lock, so
    concurrent requests for the same matrix do not build it twice.
    """
    key = f"{config.name}:{config.dictionary_fingerprint}"
    with _MATRIX_GUARD:
        cached = _MATRICES.get(key)
        if cached is not None:
            _MATRICES.move_to_end(key)
            return cached
        lock = _MATRIX_LOCKS.setdefault(key, threading.Lock())

    with lock:
        with _MATRIX_GUARD:
            cached = _MATRICES.get(key)
            if cached is not None:
                _MATRICES.move_to_end(key)
                return cached

        matrix = load_or_build_matrix(config, cache_dir=default_cache_dir())
        with _MATRIX_GUARD:
            _MATRICES[key] = matrix
            _MATRICES.move_to_end(key)
            _MATRIX_LOCKS.pop(key, None)
            _evict_matrices_locked()
        return matrix


def clear_runtime_cache() -> None:
    """Drop process-local config/matrix/checkpoint caches (used by tests)."""
    with _CATALOGS_LOCK:
        _CATALOGS.clear()
    with _MATRIX_GUARD:
        _MATRICES.clear()
        _MATRIX_LOCKS.clear()
    with _BC_STATUS_LOCK:
        _BC_STATUS.clear()


@dataclass(frozen=True)
class Hint:
    word: str
    n_candidates: int
    n_legal: int
    entropy: float | None
    explanation: str


def _make_hint(solver: Solver, state: GameStateView) -> Hint:
    word = solver.select_guess(state)
    entropy = getattr(solver, "last_entropy", None)
    if entropy is None:
        explanation = (
            f"Выбрано слово {word!r}. Осталось {state.n_candidates} кандидатов "
            f"и {state.legal_guess_indices.size} допустимых догадок."
        )
    else:
        explanation = (
            f"Выбрано слово {word!r}: ожидаемая информация {entropy:.3f} бит. "
            f"Осталось {state.n_candidates} кандидатов и "
            f"{state.legal_guess_indices.size} допустимых догадок."
        )
    return Hint(
        word=word,
        n_candidates=state.n_candidates,
        n_legal=int(state.legal_guess_indices.size),
        entropy=float(entropy) if entropy is not None else None,
        explanation=explanation,
    )


@dataclass
class PlaySession:
    """A human game against a hidden answer from the answer dictionary."""

    config: GameConfig
    matrix: PatternMatrix
    game: WordleGame = field(init=False)
    answer: str = field(init=False)

    def __post_init__(self) -> None:
        self.new_game()

    def new_game(self, answer: str | None = None, seed: int | None = None) -> None:
        if answer is None:
            rng = random.Random(seed)
            answer = rng.choice(self.config.answer_words)
        self.game = WordleGame(self.config, self.matrix)
        self.game.reset(answer)
        self.answer = answer

    @property
    def state(self) -> GameStateView:
        return self.game.state

    @property
    def records(self) -> tuple[GuessRecord, ...]:
        return self.game.state.records

    @property
    def status(self) -> GameStatus:
        return self.game.status

    def submit(self, guess: str) -> StepResult:
        return self.game.step(guess)

    def hint(self) -> Hint:
        return _make_hint(CandidateTieBreakEntropySolver(self.matrix), self.game.state)

    def reveal_answer(self) -> str:
        """Answer is shown only after the game is over."""
        if self.game.status is GameStatus.IN_PROGRESS:
            return "Слово скрыто до окончания партии."
        return self.answer


@dataclass
class AssistantSession:
    """Manual external-game feedback without a hidden answer."""

    config: GameConfig
    matrix: PatternMatrix
    _records: list[GuessRecord] = field(default_factory=list)
    _candidates: NDArray[np.int64] = field(init=False)
    _used: set[str] = field(default_factory=set)

    def __post_init__(self) -> None:
        self.reset()

    def reset(self) -> None:
        self._records = []
        self._candidates = np.arange(self.config.n_answers, dtype=np.int64)
        self._used = set()

    @property
    def records(self) -> tuple[GuessRecord, ...]:
        return tuple(self._records)

    @property
    def candidate_indices(self) -> NDArray[np.int64]:
        return self._candidates.copy()

    @property
    def candidate_words(self) -> tuple[str, ...]:
        return tuple(self.config.answer_words[int(index)] for index in self._candidates)

    @property
    def used_guesses(self) -> frozenset[str]:
        return frozenset(self._used)

    @property
    def state(self) -> GameStateView:
        mask = legal_action_mask(
            self.config,
            self.record_pairs,
            self._candidates,
            self._used,
        )
        return GameStateView(
            config=self.config,
            remaining_attempts=self.config.max_attempts - len(self._records),
            records=tuple(self._records),
            candidate_indices=self._candidates.copy(),
            legal_guess_indices=np.flatnonzero(mask),
            used_guesses=frozenset(self._used),
            status=GameStatus.IN_PROGRESS,
        )

    @property
    def record_pairs(self) -> tuple[tuple[str, int], ...]:
        return tuple((record.word, record.pattern) for record in self._records)

    def add_feedback(self, guess: str, signals: Sequence[int]) -> GuessRecord:
        """Validate a guess/pattern pair and update candidates via the core."""
        if len(signals) != self.config.word_length:
            raise IllegalGuessError(
                f"Паттерн должен содержать {self.config.word_length} сигналов, "
                f"получено {len(signals)}."
            )
        if any(int(signal) not in (0, 1, 2) for signal in signals):
            raise IllegalGuessError(
                "Паттерн может содержать только 0 (серый), 1 (жёлтый), 2 (зелёный)."
            )

        normalized = normalize_word(
            guess,
            self.config.language,
            expected_length=self.config.word_length,
            context="guess",
        )
        guess_index = self.config.guess_index.get(normalized)
        if guess_index is None:
            raise IllegalGuessError(
                f"Слово {normalized!r} отсутствует в Guess dictionary "
                f"({self.config.n_guesses} слов)."
            )
        if normalized in self._used and not self.config.allow_repeat_guesses:
            raise IllegalGuessError(f"Повторная догадка {normalized!r} запрещена.")

        mask = legal_action_mask(
            self.config,
            self.record_pairs,
            self._candidates,
            self._used,
        )
        if not mask[guess_index]:
            raise IllegalGuessError(
                f"Догадка {normalized!r} недопустима в режиме {self.config.mode!r}."
            )

        pattern = encode_signals(signals)
        candidates_before = int(self._candidates.size)
        filtered = self.matrix.filter_candidates(normalized, pattern, self._candidates)
        if filtered.size == 0:
            raise IllegalGuessError(
                "Такой паттерн несовместим с текущими кандидатами. "
                "Проверьте цвета или начните заново."
            )

        record = GuessRecord(
            word=normalized,
            pattern=pattern,
            pattern_str=pattern_str(pattern, self.config.word_length),
            candidates_before=candidates_before,
            candidates_after=int(filtered.size),
        )
        self._records.append(record)
        self._candidates = filtered
        self._used.add(normalized)
        return record

    def undo(self) -> None:
        if not self._records:
            return
        self._records.pop()
        self._used = {record.word for record in self._records}
        candidates = np.arange(self.config.n_answers, dtype=np.int64)
        for record in self._records:
            candidates = self.matrix.filter_candidates(record.word, record.pattern, candidates)
        self._candidates = candidates

    def hint(self) -> Hint:
        return _make_hint(CandidateTieBreakEntropySolver(self.matrix), self.state)


@dataclass(frozen=True)
class CheckpointStatus:
    available: bool
    reason: str | None = None


_BC_STATUS: dict[tuple[str, int, int], CheckpointStatus] = {}
_BC_STATUS_LOCK = threading.RLock()


def _validate_checkpoint(config: GameConfig, path: Path) -> CheckpointStatus:
    if importlib.util.find_spec("torch") is None:
        return CheckpointStatus(
            False,
            "PyTorch is not installed on this server, so behavioral cloning is unavailable.",
        )
    try:
        from solvers.policy import CandidateScorerSolver

        CandidateScorerSolver.from_checkpoint(config, path, device="cpu")
    except Exception as exc:  # any load failure must be reported, not raised
        return CheckpointStatus(
            False,
            f"The behavioral-cloning checkpoint is corrupt or incompatible: "
            f"{type(exc).__name__}: {exc}",
        )
    return CheckpointStatus(True, None)


def checkpoint_status(config: GameConfig, root: str | Path | None = None) -> CheckpointStatus:
    """Validate that a BC checkpoint exists *and* can actually be loaded."""
    checkpoint = BC_CHECKPOINTS.get(config.name)
    if checkpoint is None:
        return CheckpointStatus(
            False,
            "No behavioral-cloning checkpoint is registered for this configuration.",
        )
    project_root = Path(root) if root is not None else default_project_root()
    path = project_root / checkpoint
    try:
        stat = path.stat()
    except OSError:
        return CheckpointStatus(
            False,
            "The behavioral-cloning checkpoint is not deployed on this server.",
        )
    if not path.is_file() or stat.st_size == 0:
        return CheckpointStatus(
            False,
            "The behavioral-cloning checkpoint is missing or empty.",
        )

    cache_key = (str(path.resolve()), stat.st_mtime_ns, stat.st_size)
    with _BC_STATUS_LOCK:
        cached = _BC_STATUS.get(cache_key)
        if cached is not None:
            return cached

    status = _validate_checkpoint(config, path)
    with _BC_STATUS_LOCK:
        _BC_STATUS[cache_key] = status
    return status


def available_solvers(
    config: GameConfig, root: str | Path | None = None
) -> tuple[tuple[str, str], ...]:
    """Return solver choices that are actually usable for this config."""
    has_bc = checkpoint_status(config, root).available
    return tuple((key, label) for key, label in SOLVER_LABELS if key != "bc" or has_bc)


def create_solver(
    config: GameConfig,
    matrix: PatternMatrix,
    key: str,
    *,
    seed: int | None = 42,
    root: str | Path | None = None,
) -> Solver:
    if key == "b4":
        return CandidateTieBreakEntropySolver(matrix, seed=seed)
    if key == "b3":
        return EntropySolver(matrix, seed=seed)
    if key == "b2":
        return FrequencySolver(seed=seed)
    if key == "b1":
        return CandidateRandomSolver(seed=seed)
    if key == "b0":
        return RandomGuessSolver(seed=seed)
    if key == "bc":
        checkpoint = BC_CHECKPOINTS.get(config.name)
        if checkpoint is None:
            raise ValueError(f"No BC checkpoint is registered for {config.name!r}")
        project_root = Path(root) if root is not None else default_project_root()
        from solvers.policy import CandidateScorerSolver

        return CandidateScorerSolver.from_checkpoint(
            config,
            project_root / checkpoint,
            device="cpu",
            deterministic=True,
            seed=seed,
        )
    raise ValueError(f"Unknown solver key: {key!r}")


@dataclass(frozen=True)
class AIStep:
    guess: str
    pattern: int
    pattern_str: str
    candidates_before: int
    candidates_after: int
    legal_actions_before: int
    remaining_attempts: int
    entropy: float | None = None


@dataclass(frozen=True)
class AISolveResult:
    answer: str
    solver_key: str
    steps: tuple[AIStep, ...]
    status: GameStatus
    candidates_initial: int
    duration_s: float

    @property
    def solved(self) -> bool:
        return self.status is GameStatus.WON


def run_ai_game(
    config: GameConfig,
    matrix: PatternMatrix,
    answer: str,
    solver_key: str,
    *,
    seed: int | None = 42,
    root: str | Path | None = None,
) -> AISolveResult:
    """Let a solver play one complete game; rules stay in :class:`WordleGame`."""
    game = WordleGame(config, matrix)
    initial = game.reset(answer)
    solver = create_solver(config, matrix, solver_key, seed=seed, root=root)
    steps: list[AIStep] = []
    started = time.perf_counter()
    while game.status not in (GameStatus.WON, GameStatus.LOST):
        state = game.state
        guess = solver.select_guess(state)
        entropy = getattr(solver, "last_entropy", None)
        step = game.step(guess)
        steps.append(
            AIStep(
                guess=step.record.word,
                pattern=step.record.pattern,
                pattern_str=step.record.pattern_str,
                candidates_before=step.record.candidates_before,
                candidates_after=step.record.candidates_after,
                legal_actions_before=int(state.legal_guess_indices.size),
                remaining_attempts=step.remaining_attempts,
                entropy=float(entropy) if entropy is not None else None,
            )
        )
    return AISolveResult(
        answer=answer,
        solver_key=solver_key,
        steps=tuple(steps),
        status=game.status,
        candidates_initial=initial.n_candidates,
        duration_s=time.perf_counter() - started,
    )

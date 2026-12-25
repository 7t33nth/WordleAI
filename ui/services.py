"""Framework-independent application services for the WordleAI UI.

The interface only orchestrates the shared core: configuration loading,
normalization, dictionaries, the pattern matrix, game rules and solvers.  No
Wordle rule is reimplemented here.  This module deliberately does not import
Streamlit, so the service layer can be tested without the optional UI stack.
"""

from __future__ import annotations

import contextlib
import ctypes
import gc
import importlib.util
import os
import random
import threading
import time
from collections import OrderedDict
from collections.abc import Sequence
from dataclasses import dataclass, field, replace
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
from wordle.patterns import PatternMatrix, encode_signals, pattern_dtype, pattern_str
from wordle.torch_runtime import import_torch

# Trained behavioral-cloning checkpoints shipped with the product.  A BC option
# is offered only when the checkpoint exists *and* passes the compatibility and
# real-inference checks below; there is no hidden fallback to a B* solver.
BC_CHECKPOINTS: dict[str, str] = {
    "en_4_normal": "models/bc_multilength/bc_model.pt",
    "en_5_normal": "models/bc_en5/bc_model.pt",
    "en_5_hard": "models/bc_en5_hard_subset/bc_model.pt",
    "en_6_normal": "models/bc_multilength/bc_model.pt",
    "en_7_normal": "models/transfer_en7/fewshot_50/bc_model.pt",
    "ru_5_normal": "models/bc_ru5/bc_model.pt",
}

SOLVER_LABELS: tuple[tuple[str, str], ...] = (
    ("bc", "BC — trained behavioral-cloning agent"),
    ("b4", "B4 — entropy + candidate tie-break"),
    ("b3", "B3 — greedy entropy"),
    ("b2", "B2 — frequency heuristic"),
    ("b1", "B1 — random candidate"),
    ("b0", "B0 — random guess"),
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


def release_memory() -> None:
    """Collect garbage and hand freed heap pages back to the OS (glibc only).

    NumPy and PyTorch free large buffers into the allocator's arenas, which keeps
    them in the process RSS.  On a 512 MB instance that held memory is what gets
    the container killed, so it is returned after anything big is dropped.
    """
    gc.collect()
    with contextlib.suppress(OSError, AttributeError):
        ctypes.CDLL("libc.so.6").malloc_trim(0)


def _evict_matrices_locked(incoming_bytes: int = 0, incoming_entries: int = 0) -> None:
    """Drop least-recently-used matrices until the cache fits its limits.

    ``incoming_*`` reserve room for a matrix that is about to be built, so the
    old ones are released before the new one is allocated and the peak stays
    near the budget instead of old + new.
    """
    while _MATRICES and (
        len(_MATRICES) + incoming_entries > _MATRIX_CACHE_SIZE
        or sum(matrix.memory_bytes for matrix in _MATRICES.values()) + incoming_bytes
        > _MATRIX_CACHE_MAX_BYTES
    ):
        if (
            incoming_entries == 0
            and len(_MATRICES) == 1
            and next(iter(_MATRICES.values())).memory_bytes <= _MATRIX_CACHE_MAX_BYTES
        ):
            break  # never evict the matrix that was just stored
        _MATRICES.popitem(last=False)
    if incoming_entries:
        release_memory()


def _estimated_matrix_bytes(config: GameConfig) -> int:
    """Size of the pattern matrix: one cell per (guess, answer) pair."""
    itemsize = pattern_dtype(config.word_length).itemsize
    return len(config.guess_words) * len(config.answer_words) * itemsize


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

        with _MATRIX_GUARD:
            _evict_matrices_locked(_estimated_matrix_bytes(config), 1)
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
        _BC_INFO.clear()
        _BC_SOLVERS.clear()
        _BC_META.clear()
        _BC_KEY_LOCKS.clear()


@dataclass(frozen=True)
class Hint:
    word: str
    n_candidates: int
    n_legal: int
    entropy: float | None
    explanation: str
    # Set when the hint came from the B4 backup because BC was unavailable.
    fallback_reason: str | None = None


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
    root: str | Path | None = None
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
        return hint_with_fallback(self.config, self.game.state, self.root).hint

    def reveal_answer(self) -> str:
        """Answer is shown only after the game is over."""
        if self.game.status is GameStatus.IN_PROGRESS:
            return "Слово скрыто до окончания партии."
        return self.answer


class IncompatiblePatternError(IllegalGuessError):
    """The colours leave no word in the answer list (the answer may be missing from it)."""


@dataclass
class AssistantSession:
    """Manual external-game feedback without a hidden answer."""

    config: GameConfig
    matrix: PatternMatrix
    root: str | Path | None = None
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
            raise IncompatiblePatternError(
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
        return hint_with_fallback(self.config, self.state, self.root).hint


class BCUnavailableError(RuntimeError):
    """Raised when behavioral cloning is requested but cannot be used.

    Callers must surface :attr:`reason` to the user instead of silently falling
    back to a B* baseline: the product's AI agent is the trained BC model.
    """

    def __init__(self, config_name: str, reason: str) -> None:
        super().__init__(reason)
        self.config_name = config_name
        self.reason = reason


@dataclass(frozen=True)
class CheckpointStatus:
    available: bool
    reason: str | None = None
    checkpoint: str | None = None
    parameters: int | None = None


@dataclass(frozen=True)
class BCModelInfo:
    """User-facing description of the trained agent for one configuration."""

    config_name: str
    available: bool
    reason: str | None = None
    checkpoint: str | None = None
    parameters: int | None = None
    architecture: dict[str, object] = field(default_factory=dict)
    training: dict[str, object] = field(default_factory=dict)
    best_epoch: int | None = None
    best_monitor_loss: float | None = None
    observation_version: str | None = None


_BC_STATUS: dict[tuple[str, int, int, str], CheckpointStatus] = {}
# Built solvers hold the model plus its feature tables, so only the most
# recently used configurations stay in memory.  _BC_INFO describes exactly the
# cached solvers and is evicted together with them.
_BC_CACHE_MAX = 2
_BC_INFO: OrderedDict[tuple[str, int, int, str], BCModelInfo] = OrderedDict()
_BC_SOLVERS: OrderedDict[tuple[str, int, int, str], tuple[object, threading.Lock]] = OrderedDict()
# Metadata read straight from a checkpoint without building a solver.  Tiny, so unbounded.
_BC_META: dict[tuple[str, int, int, str], BCModelInfo] = {}
_BC_STATUS_LOCK = threading.RLock()
# One lock per checkpoint key: building or verifying a model takes seconds, so
# it must not run under the global lock that every other BC call needs.
_BC_KEY_LOCKS: dict[tuple[str, int, int, str], threading.Lock] = {}
_BC_UNVERIFIED_REASON = "The behavioral-cloning checkpoint has not been verified yet."


def _bc_cache_put_locked(
    key: tuple[str, int, int, str],
    entry: tuple[object, threading.Lock],
    info: BCModelInfo | None = None,
) -> None:
    """Insert a solver as most recently used and evict beyond ``_BC_CACHE_MAX``."""
    _BC_SOLVERS[key] = entry
    _BC_SOLVERS.move_to_end(key)
    if info is not None:
        _BC_INFO[key] = info
        _BC_INFO.move_to_end(key)
    evicted = False
    while len(_BC_SOLVERS) > _BC_CACHE_MAX:
        old, _ = _BC_SOLVERS.popitem(last=False)
        _BC_INFO.pop(old, None)
        evicted = True
    if evicted:
        release_memory()


def _bc_key_lock(key: tuple[str, int, int, str]) -> threading.Lock:
    with _BC_STATUS_LOCK:
        lock = _BC_KEY_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _BC_KEY_LOCKS[key] = lock
        return lock


def _torch_available() -> bool:
    return importlib.util.find_spec("torch") is not None


def torch_available() -> bool:
    """Whether the optional PyTorch runtime needed by BC is installed."""
    return _torch_available()


def _resolve_checkpoint(
    config: GameConfig, root: str | Path | None
) -> tuple[str | None, Path | None]:
    relative = BC_CHECKPOINTS.get(config.name)
    if relative is None:
        return None, None
    project_root = Path(root) if root is not None else default_project_root()
    return relative, project_root / relative


def _cache_key(path: Path, stat: os.stat_result, config: GameConfig) -> tuple[str, int, int, str]:
    return (str(path.resolve()), stat.st_mtime_ns, stat.st_size, config.name)


def _metadata_entry(metadata: dict, config: GameConfig) -> dict | None:
    if metadata.get("config_name") == config.name:
        return metadata
    for entry in metadata.get("configs") or ():
        if isinstance(entry, dict) and entry.get("name") == config.name:
            return entry
    return None


def _metadata_mismatch(entry: dict, config: GameConfig) -> str | None:
    """Compare checkpoint metadata with the live config without requiring hashes.

    Fingerprints are intentionally not compared: they embed dictionary bytes and
    change across harmless packaging updates.  The structural counts and a real
    inference smoke test are the compatibility contract.
    """
    expected_language = config.language.language_id
    metadata_language = entry.get("language_id") or entry.get("language")
    if metadata_language is not None and metadata_language != expected_language:
        return (
            f"The checkpoint was trained for language {metadata_language!r}, "
            f"not {expected_language!r}."
        )
    checks = (
        ("word_length", config.word_length),
        ("n_guesses", config.n_guesses),
        ("n_answers", config.n_answers),
        ("max_attempts", config.max_attempts),
    )
    for key, expected in checks:
        if key in entry and entry[key] is not None and int(entry[key]) != int(expected):
            return (
                f"The checkpoint metadata has {key}={entry[key]!r}, but this "
                f"configuration expects {expected!r}."
            )
    return None


def _smoke_state(config: GameConfig) -> GameStateView:
    """Build a legal initial state without building the full pattern matrix."""
    legal = np.arange(min(config.n_guesses, 256), dtype=np.int64)
    return GameStateView(
        config=config,
        remaining_attempts=config.max_attempts,
        records=(),
        candidate_indices=np.arange(config.n_answers, dtype=np.int64),
        legal_guess_indices=legal,
        used_guesses=frozenset(),
        status=GameStatus.IN_PROGRESS,
    )


def _smoke_test(solver, config: GameConfig) -> str:
    word = solver.select_guess(_smoke_state(config))
    if word not in config.guess_index:
        raise ValueError(f"The model returned {word!r}, which is not a legal guess.")
    if len(word) != config.word_length:
        raise ValueError(
            f"The model returned {word!r} with length {len(word)}, expected {config.word_length}."
        )
    return word


def _build_bc_solver(config: GameConfig, path: Path):
    from solvers.policy import CandidateScorerSolver

    return CandidateScorerSolver.from_checkpoint(
        config,
        path,
        device="cpu",
        deterministic=True,
        seed=42,
    )


def _validate_checkpoint(
    config: GameConfig,
    path: Path,
    relative: str,
) -> tuple[CheckpointStatus, BCModelInfo, object | None]:
    if not _torch_available():
        reason = (
            "PyTorch is not installed on this server, so the trained behavioral-"
            "cloning agent is unavailable."
        )
        return (
            CheckpointStatus(False, reason, relative),
            BCModelInfo(
                config_name=config.name, available=False, reason=reason, checkpoint=relative
            ),
            None,
        )
    try:
        torch = import_torch()

        payload = torch.load(Path(path), map_location="cpu", weights_only=False)
    except Exception as exc:  # a corrupt optional model must be reported, not raised
        reason = (
            "The behavioral-cloning checkpoint is corrupt or unreadable: "
            f"{type(exc).__name__}: {exc}"
        )
        return (
            CheckpointStatus(False, reason, relative),
            BCModelInfo(
                config_name=config.name, available=False, reason=reason, checkpoint=relative
            ),
            None,
        )

    metadata = dict(payload.get("metadata") or {})
    entry = _metadata_entry(metadata, config)
    if entry is None:
        reason = (
            "The deployed behavioral-cloning checkpoint was not trained for this configuration."
        )
        return (
            CheckpointStatus(False, reason, relative),
            BCModelInfo(
                config_name=config.name, available=False, reason=reason, checkpoint=relative
            ),
            None,
        )
    mismatch = _metadata_mismatch(entry, config)
    if mismatch is not None:
        return (
            CheckpointStatus(False, mismatch, relative),
            BCModelInfo(
                config_name=config.name, available=False, reason=mismatch, checkpoint=relative
            ),
            None,
        )

    try:
        solver = _build_bc_solver(config, path)
        _smoke_test(solver, config)
    except Exception as exc:
        reason = (
            "The behavioral-cloning checkpoint failed a real inference check: "
            f"{type(exc).__name__}: {exc}"
        )
        return (
            CheckpointStatus(False, reason, relative),
            BCModelInfo(
                config_name=config.name, available=False, reason=reason, checkpoint=relative
            ),
            None,
        )

    parameters = None
    counter = getattr(solver.model, "parameter_count", None)
    if callable(counter):
        try:
            parameters = int(counter())
        except Exception:
            parameters = None
    architecture = dict(payload.get("scorer_config") or {})
    training = dict(metadata.get("training") or {})
    info = BCModelInfo(
        config_name=config.name,
        available=True,
        checkpoint=relative,
        parameters=parameters,
        architecture=architecture,
        training=training,
        best_epoch=metadata.get("best_epoch"),
        best_monitor_loss=metadata.get("best_monitor_loss"),
        observation_version=metadata.get("observation_version") or entry.get("observation_version"),
    )
    return CheckpointStatus(True, None, relative, parameters), info, solver


def _inspect_checkpoint(config: GameConfig, path: Path, relative: str) -> BCModelInfo:
    """Describe a checkpoint from its stored metadata, without building a solver.

    This reads the small checkpoint file and checks that it was trained for
    ``config``.  It does not construct the feature tables or run inference, so
    ``available`` here means "registered and consistent"; the real inference check
    happens the first time the model is used.
    """

    def unavailable(reason: str) -> BCModelInfo:
        return BCModelInfo(
            config_name=config.name, available=False, reason=reason, checkpoint=relative
        )

    if not _torch_available():
        return unavailable(
            "PyTorch is not installed on this server, so the trained behavioral-"
            "cloning agent is unavailable."
        )
    try:
        payload = import_torch().load(Path(path), map_location="cpu", weights_only=False)
        metadata = dict(payload.get("metadata") or {})
        state_dict = payload.get("state_dict") or {}
        parameters = int(sum(int(value.numel()) for value in state_dict.values()))
        architecture = dict(payload.get("scorer_config") or {})
    except Exception as exc:  # a corrupt optional model must be reported, not raised
        return unavailable(
            "The behavioral-cloning checkpoint is corrupt or unreadable: "
            f"{type(exc).__name__}: {exc}"
        )
    del payload, state_dict
    entry = _metadata_entry(metadata, config)
    if entry is None:
        return unavailable(
            "The deployed behavioral-cloning checkpoint was not trained for this configuration."
        )
    mismatch = _metadata_mismatch(entry, config)
    if mismatch is not None:
        return unavailable(mismatch)
    return BCModelInfo(
        config_name=config.name,
        available=True,
        checkpoint=relative,
        parameters=parameters or None,
        architecture=architecture,
        training=dict(metadata.get("training") or {}),
        best_epoch=metadata.get("best_epoch"),
        best_monitor_loss=metadata.get("best_monitor_loss"),
        observation_version=metadata.get("observation_version") or entry.get("observation_version"),
    )


def checkpoint_status(
    config: GameConfig,
    root: str | Path | None = None,
    *,
    verify: bool = True,
) -> CheckpointStatus:
    """Check whether a usable BC checkpoint is deployed for ``config``.

    ``verify=False`` never loads the model.  It reports a checkpoint as
    available only when a full load/inference check has already succeeded in
    this process; otherwise it says the checkpoint is not verified yet.
    """
    relative, path = _resolve_checkpoint(config, root)
    if relative is None or path is None:
        return CheckpointStatus(
            False,
            "No behavioral-cloning checkpoint is registered for this configuration.",
        )
    try:
        stat = path.stat()
    except OSError:
        return CheckpointStatus(
            False,
            "The behavioral-cloning checkpoint is not deployed on this server.",
            relative,
        )
    if not path.is_file() or stat.st_size == 0:
        return CheckpointStatus(
            False,
            "The behavioral-cloning checkpoint is missing or empty.",
            relative,
        )

    key = _cache_key(path, stat, config)
    with _BC_STATUS_LOCK:
        cached = _BC_STATUS.get(key)
        if cached is not None:
            return cached

    if not verify:
        if not _torch_available():
            return CheckpointStatus(
                False,
                "PyTorch is not installed on this server, so behavioral cloning is unavailable.",
                relative,
            )
        return CheckpointStatus(False, _BC_UNVERIFIED_REASON, relative)

    with _bc_key_lock(key):
        with _BC_STATUS_LOCK:
            cached = _BC_STATUS.get(key)
            if cached is not None:
                return cached
        # Heavy work runs without the global lock; only this checkpoint waits.
        status, info, solver = _validate_checkpoint(config, path, relative)
        with _BC_STATUS_LOCK:
            _BC_STATUS[key] = status
            if solver is not None:
                _bc_cache_put_locked(key, (solver, threading.Lock()), info)
            else:
                _BC_INFO.pop(key, None)
                _BC_META[key] = info
        return status


def bc_model_info(
    config: GameConfig,
    root: str | Path | None = None,
    *,
    verify: bool = True,
    metadata: bool = False,
) -> BCModelInfo:
    """Return metadata about the trained agent.

    ``verify=True`` builds the solver and runs an inference check.  With
    ``verify=False, metadata=True`` the model is described from the checkpoint
    file alone (no solver is built, nothing is kept in the solver cache).
    """
    relative, path = _resolve_checkpoint(config, root)
    if relative is None or path is None:
        return BCModelInfo(
            config_name=config.name,
            available=False,
            reason="No behavioral-cloning checkpoint is registered for this configuration.",
        )
    if metadata and not verify:
        status = checkpoint_status(config, root, verify=False)
        if status.reason in (None, _BC_UNVERIFIED_REASON):
            stat = path.stat()
            key = _cache_key(path, stat, config)
            with _BC_STATUS_LOCK:
                info = _BC_INFO.get(key) or _BC_META.get(key)
            if info is None:
                info = _inspect_checkpoint(config, path, relative)
                with _BC_STATUS_LOCK:
                    _BC_META[key] = info
            return info
        return BCModelInfo(
            config_name=config.name,
            available=False,
            reason=status.reason,
            checkpoint=relative,
        )
    status = checkpoint_status(config, root, verify=verify)
    if not status.available:
        return BCModelInfo(
            config_name=config.name,
            available=False,
            reason=status.reason,
            checkpoint=relative,
        )
    if path.is_file():
        stat = path.stat()
        with _BC_STATUS_LOCK:
            info = _BC_INFO.get(_cache_key(path, stat, config))
        if info is not None:
            return info
    return BCModelInfo(
        config_name=config.name,
        available=True,
        checkpoint=relative,
        parameters=status.parameters,
    )


def bc_registry(
    root: str | Path | None = None,
    *,
    verify: bool = False,
    metadata: bool = False,
) -> tuple[BCModelInfo, ...]:
    """Describe every registered BC configuration, in catalog order."""
    catalog = load_catalog(root)
    return tuple(
        bc_model_info(config, root, verify=verify, metadata=metadata)
        for config in catalog.configs
        if config.name in BC_CHECKPOINTS
    )


def bc_ready_summary(root: str | Path | None = None) -> dict[str, object]:
    """Cheap BC health summary for ``/api/ready``; it never loads a model.

    ``available`` counts only checkpoints already verified in this process;
    ``unverified`` counts those that have not been checked yet.
    """
    infos = bc_registry(root, verify=False)
    return {
        "torch": _torch_available(),
        "registered": len(infos),
        "available": sum(1 for info in infos if info.available),
        "unverified": sum(1 for info in infos if info.reason == _BC_UNVERIFIED_REASON),
    }


def bc_solver(config: GameConfig, root: str | Path | None = None):
    """Return the process-cached, verified BC solver for ``config``.

    Raises :class:`BCUnavailableError` with a user-facing reason when no usable
    checkpoint is deployed.  The caller must not substitute a baseline solver.
    """
    relative, path = _resolve_checkpoint(config, root)
    if relative is None or path is None:
        raise BCUnavailableError(
            config.name,
            "No behavioral-cloning checkpoint is registered for this configuration.",
        )
    status = checkpoint_status(config, root)
    if not status.available or path is None:
        raise BCUnavailableError(
            config.name,
            status.reason or "The behavioral-cloning agent is unavailable.",
        )
    try:
        stat = path.stat()
    except OSError as exc:
        raise BCUnavailableError(
            config.name,
            "The behavioral-cloning checkpoint is not deployed on this server.",
        ) from exc
    key = _cache_key(path, stat, config)
    with _BC_STATUS_LOCK:
        entry = _BC_SOLVERS.get(key)
        if entry is not None:
            _BC_SOLVERS.move_to_end(key)
            if key in _BC_INFO:
                _BC_INFO.move_to_end(key)
            return entry
    with _bc_key_lock(key):
        with _BC_STATUS_LOCK:
            entry = _BC_SOLVERS.get(key)
        if entry is None:
            solver = _build_bc_solver(config, path)
            _smoke_test(solver, config)
            entry = (solver, threading.Lock())
            with _BC_STATUS_LOCK:
                _bc_cache_put_locked(key, entry)
        return entry


def bc_select_guess(
    config: GameConfig,
    state: GameStateView,
    root: str | Path | None = None,
) -> str:
    """Select a guess with the trained BC agent under a per-model lock."""
    solver, lock = bc_solver(config, root)
    with lock:
        return solver.select_guess(state)  # type: ignore[attr-defined]


@dataclass(frozen=True)
class HintResult:
    """A hint plus which solver produced it.

    ``solver`` is ``"bc"`` normally.  When the trained agent is unavailable the
    hint comes from the B4 entropy baseline and ``fallback_reason`` says why, so
    the player can be told.
    """

    hint: Hint
    solver: str
    fallback_reason: str | None = None


def hint_with_fallback(
    config: GameConfig,
    state: GameStateView,
    root: str | Path | None = None,
) -> HintResult:
    """BC hint; while BC is unavailable, a clearly labelled B4 hint instead."""
    try:
        return HintResult(bc_hint(config, state, root), "bc")
    except BCUnavailableError as exc:
        solver = CandidateTieBreakEntropySolver(get_matrix(config), seed=42)
        hint = replace(_make_hint(solver, state), fallback_reason=exc.reason)
        return HintResult(hint, "b4", exc.reason)


def bc_hint(
    config: GameConfig,
    state: GameStateView,
    root: str | Path | None = None,
) -> Hint:
    word = bc_select_guess(config, state, root)
    explanation = (
        f"BC (trained behavioral cloning) выбрала слово {word!r}. "
        f"Осталось {state.n_candidates} кандидатов и "
        f"{state.legal_guess_indices.size} допустимых догадок."
    )
    return Hint(
        word=word,
        n_candidates=state.n_candidates,
        n_legal=int(state.legal_guess_indices.size),
        entropy=None,
        explanation=explanation,
    )


def available_solvers(
    config: GameConfig, root: str | Path | None = None
) -> tuple[tuple[str, str], ...]:
    """Return solver choices that are actually usable for this config."""
    has_bc = checkpoint_status(config, root).available
    return tuple((key, label) for key, label in SOLVER_LABELS if key != "bc" or has_bc)


class _LockedSolver:
    """Serialises ``select_guess`` calls on a model shared between requests."""

    def __init__(self, solver: object, lock: threading.Lock) -> None:
        self._solver = solver
        self._lock = lock

    def select_guess(self, state: GameStateView) -> str:
        with self._lock:
            return self._solver.select_guess(state)  # type: ignore[attr-defined]

    def __getattr__(self, name: str):
        return getattr(self._solver, name)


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
        solver, lock = bc_solver(config, root)
        return _LockedSolver(solver, lock)  # type: ignore[return-value]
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
    try:
        return _run_ai_game(config, matrix, answer, solver_key, seed=seed, root=root)
    finally:
        release_memory()


def _run_ai_game(
    config: GameConfig,
    matrix: PatternMatrix,
    answer: str,
    solver_key: str,
    *,
    seed: int | None,
    root: str | Path | None,
) -> AISolveResult:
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

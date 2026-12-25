"""Application services that adapt the research core to HTTP payloads.

This module owns no game rule.  It opens a server-side :class:`WordleGame`,
replays stored guesses, and delegates hints, solving and benchmarking to the
existing solver implementations in :mod:`solvers` / :mod:`ui.services`.
"""

from __future__ import annotations

import math
import random
import time
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

from ui.services import (
    SOLVER_LABELS,
    AssistantSession,
    IncompatiblePatternError,
    available_solvers,
    bc_registry,
    checkpoint_status,
    get_config,
    get_matrix,
    hint_with_fallback,
    run_ai_game,
    torch_available,
)
from wordle.config import GameConfig, default_project_root
from wordle.errors import GameOverError, IllegalGuessError, WordleAIError
from wordle.game import GameStateView, GameStatus, WordleGame
from wordle.normalize import normalize_word
from wordle.patterns import PatternMatrix, compute_pattern, encode_signals, pattern_str

from .schemas import (
    AISolveOut,
    AIStepOut,
    AnalyzeOut,
    AnalyzeRecordOut,
    BCModelOut,
    BCOut,
    BenchmarkOut,
    BenchmarkSolverOut,
    CatalogOut,
    ConfigOut,
    GameStateOut,
    GuessOut,
    HintOut,
    LanguageGroupOut,
    OverviewOut,
    SolverInfoOut,
)
from .store import SessionStore, StoredSession


class StaleStateError(Exception):
    """Raised when a concurrent request already changed the stored session."""

    def __init__(self, current: StoredSession) -> None:
        super().__init__("The game state changed while this request was in flight.")
        self.current = current


@dataclass
class LiveGame:
    record: StoredSession
    config: GameConfig
    matrix: PatternMatrix
    game: WordleGame

    @property
    def state(self) -> GameStateView:
        return self.game.state

    @property
    def assisted(self) -> bool:
        return self.record.assisted


def config_out(config: GameConfig) -> ConfigOut:
    return ConfigOut(
        name=config.name,
        language=config.language.language_id,
        word_length=config.word_length,
        mode=config.mode,
        max_attempts=config.max_attempts,
        n_answers=config.n_answers,
        n_guesses=config.n_guesses,
        alphabet=list(config.language.alphabet),
        allow_repeat_guesses=config.allow_repeat_guesses,
        rule_set=config.rule_set,
        letter_variants=dict(config.language.letter_variants),
    )


def catalog_out(catalog) -> CatalogOut:
    languages = []
    for language_id in catalog.languages():
        lengths = {
            length: [config_out(config) for config in catalog.options(language_id, length)]
            for length in catalog.lengths(language_id)
        }
        languages.append(LanguageGroupOut(id=language_id, lengths=lengths))
    return CatalogOut(
        languages=languages,
        errors=list(catalog.errors),
    )


def live_from_record(record: StoredSession, root: str | Path | None = None) -> LiveGame:
    config = get_config(record.config_name, root)
    matrix = get_matrix(config)
    game = WordleGame(config, matrix)
    game.reset(record.answer)
    for guess in record.guesses:
        game.step(guess)
    return LiveGame(record=record, config=config, matrix=matrix, game=game)


def open_game(store: SessionStore, session_id: str, root: str | Path | None = None) -> LiveGame:
    record = store.get(session_id)
    if record is None:
        raise KeyError(session_id)
    return live_from_record(record, root)


def state_out(live: LiveGame) -> GameStateOut:
    state = live.state
    over = state.status is not GameStatus.IN_PROGRESS
    return GameStateOut(
        session_id=live.record.id,
        config=config_out(live.config),
        status=state.status.value,
        attempts_used=state.attempts_used,
        remaining_attempts=state.remaining_attempts,
        max_attempts=live.config.max_attempts,
        guesses=[
            GuessOut(
                word=record.word,
                pattern=record.pattern_str,
                signals=[int(signal) for signal in record.pattern_str],
                candidates_before=record.candidates_before,
                candidates_after=record.candidates_after,
            )
            for record in state.records
        ],
        answer=live.record.answer if over else None,
        assisted=live.record.assisted,
        ai_played=live.record.ai_played,
        created_at=live.record.created_at,
        updated_at=live.record.updated_at,
    )


def submit_guess(store: SessionStore, live: LiveGame, guess: str) -> GameStateOut:
    live.game.step(guess)
    updated = store.save_guesses(
        live.record.id,
        guesses=live.game.guesses,
        expected_version=live.record.version,
    )
    if updated is None:
        current = store.get(live.record.id)
        if current is None:
            raise KeyError(live.record.id)
        raise StaleStateError(current)
    live.record = updated
    return state_out(live)


def make_hint(
    store: SessionStore,
    live: LiveGame,
    root: str | Path | None = None,
) -> tuple[HintOut, GameStateOut]:
    if live.state.status is not GameStatus.IN_PROGRESS:
        raise GameOverError("This game is already finished.")

    # The product hint is the trained BC agent.  While it is unavailable the
    # hint comes from the B4 entropy baseline and says so (``fallback_reason``),
    # so the player is told.  A failed or rejected request must not mark the
    # game as assisted, so the mark is written only once a hint exists.
    result = hint_with_fallback(live.config, live.state, root)
    computed = result.hint

    # Marking the game as assisted must not write guesses or bump the version:
    # a concurrent guess is allowed to win without being overwritten by a hint.
    # The hint describes the board at ``live.record.version``.  If another tab
    # moved the game on meanwhile, the hint is stale: do not mark the game as
    # assisted for a hint the player will never see, and report the conflict.
    updated = store.mark_assisted(live.record.id, expected_version=live.record.version)
    if updated is None:
        latest = store.get(live.record.id)
        if latest is None:
            raise KeyError(live.record.id)
        raise StaleStateError(latest)
    current = live_from_record(updated, root)
    hint = HintOut(
        word=computed.word,
        entropy=computed.entropy,
        candidates=computed.n_candidates,
        legal_guesses=computed.n_legal,
        **_hint_source(result),
    )
    return hint, state_out(current)


def _hint_source(result) -> dict[str, object]:
    if result.solver == "bc":
        return {"solver": "bc"}
    return {
        "solver": result.solver,
        "model_label": "B4 — entropy baseline (backup while the trained agent is unavailable)",
        "fallback_reason": result.fallback_reason,
    }


def _bc_reason(config: GameConfig, root: Path) -> str | None:
    return checkpoint_status(config, root).reason


def solver_infos(config: GameConfig, root: str | Path | None = None) -> list[SolverInfoOut]:
    project_root = Path(root) if root is not None else default_project_root()
    available = dict(available_solvers(config, project_root))
    infos: list[SolverInfoOut] = []
    for key, label in SOLVER_LABELS:
        is_bc = key == "bc"
        infos.append(
            SolverInfoOut(
                key=key,
                label=label,
                kind="learned" if is_bc else "algorithm",
                role="primary" if is_bc else "baseline",
                available=key in available,
                reason=None
                if key in available
                else (_bc_reason(config, project_root) if is_bc else None),
            )
        )
    infos.append(
        SolverInfoOut(
            key="ppo",
            label="PPO — experimental reinforcement-learning policy",
            kind="experimental",
            role="experimental",
            available=False,
            reason=(
                "PPO is a documented negative result (collapsed policy) and is not "
                "offered as a playable solver."
            ),
        )
    )
    return infos


def bc_out(root: str | Path | None = None) -> BCOut:
    """Full status/metadata for every registered trained agent."""
    infos = bc_registry(root, verify=False, metadata=True)
    return BCOut(
        torch_available=torch_available(),
        models=[
            BCModelOut(
                config=info.config_name,
                available=info.available,
                reason=info.reason,
                checkpoint=info.checkpoint,
                parameters=info.parameters,
                architecture=info.architecture,
                training=info.training,
                best_epoch=info.best_epoch,
                best_monitor_loss=info.best_monitor_loss,
                observation_version=info.observation_version,
            )
            for info in infos
        ],
    )


def _solver_label(key: str) -> str:
    for solver_key, label in SOLVER_LABELS:
        if solver_key == key:
            return label
    return key


def solve_with_ai(
    config: GameConfig,
    matrix: PatternMatrix,
    solver_key: str,
    *,
    seed: int,
    root: str | Path | None = None,
) -> AISolveOut:
    rng = random.Random(seed)
    answer = rng.choice(config.answer_words)
    started = time.perf_counter()
    result = run_ai_game(config, matrix, answer, solver_key, seed=seed, root=root)
    duration = time.perf_counter() - started
    is_bc = solver_key == "bc"
    return AISolveOut(
        config=config_out(config),
        solver=solver_key,
        role="primary" if is_bc else "baseline",
        model="bc" if is_bc else solver_key,
        model_label=_solver_label(solver_key),
        seed=seed,
        answer=result.answer,
        status=result.status.value,
        solved=result.solved,
        attempts=len(result.steps),
        duration_s=round(duration, 4),
        candidates_initial=result.candidates_initial,
        steps=[
            AIStepOut(
                guess=step.guess,
                pattern=step.pattern_str,
                signals=[int(signal) for signal in step.pattern_str],
                candidates_before=step.candidates_before,
                candidates_after=step.candidates_after,
                legal_actions_before=step.legal_actions_before,
                remaining_attempts=step.remaining_attempts,
                entropy=step.entropy,
            )
            for step in result.steps
        ],
    )


def benchmark(
    config: GameConfig,
    matrix: PatternMatrix,
    solvers: list[str],
    *,
    episodes: int,
    seed: int,
    root: str | Path | None = None,
) -> BenchmarkOut:
    rng = random.Random(seed)
    answers = [rng.choice(config.answer_words) for _ in range(episodes)]
    results: list[BenchmarkSolverOut] = []
    for solver_key in solvers:
        wins = 0
        attempts_total = 0
        distribution = [0] * config.max_attempts
        error: str | None = None
        played = 0
        for answer in answers:
            try:
                result = run_ai_game(config, matrix, answer, solver_key, seed=seed, root=root)
            except (WordleAIError, ValueError, FileNotFoundError, RuntimeError) as exc:
                error = f"{type(exc).__name__}: {exc}"
                break
            played += 1
            attempts = len(result.steps)
            attempts_total += attempts
            if result.solved:
                wins += 1
                distribution[min(attempts, config.max_attempts) - 1] += 1
        results.append(
            BenchmarkSolverOut(
                solver=solver_key,
                games=played,
                wins=wins,
                win_rate=round(wins / played, 4) if played else 0.0,
                avg_attempts=round(attempts_total / played, 4) if played else 0.0,
                distribution=distribution,
                error=error,
            )
        )
    return BenchmarkOut(
        config=config_out(config),
        seed=seed,
        episodes=episodes,
        results=results,
    )


def _extra_answers(config: GameConfig) -> tuple[str, ...]:
    """Real answers of the official game that are missing from the bundled list.

    Only the assistant uses them; games, solvers and models stay on the
    original answer list.  Words that are not allowed guesses are ignored.
    """
    manifest = config.metadata.get("manifest_path")
    if not manifest:
        return ()
    path = Path(manifest).parent / f"nyt_extra_answers_{config.word_length}.txt"
    if not path.is_file():
        return ()
    answers = set(config.answer_words)
    words = path.read_text(encoding="utf-8").split()
    return tuple(
        word for word in dict.fromkeys(words) if word not in answers and word in config.guess_index
    )


_SMALL_CANDIDATE_SET = 20


def analyze(
    config: GameConfig,
    matrix: PatternMatrix,
    feedback: list[tuple[str, list[int]]],
    *,
    include_hint: bool,
    root: str | Path | None = None,
) -> AnalyzeOut:
    extras = _extra_answers(config)
    session = AssistantSession(config, matrix, root=root)
    try:
        for word, signals in feedback:
            session.add_feedback(word, signals)
    except IncompatiblePatternError:
        # No bundled answer fits.  Try the answers of the official game that
        # are missing from the list, then every allowed guess.
        if extras:
            try:
                return _analyze_words(
                    config,
                    feedback,
                    [*config.answer_words, *extras],
                    include_hint=include_hint,
                    extended=False,
                )
            except _NoCandidatesError:
                pass
        return _analyze_extended(config, feedback, include_hint=include_hint)
    state = session.state
    candidates = list(session.candidate_words)
    extras_left: list[str] = []
    if extras:
        extras_left = _filter_words(config, feedback, list(extras))[0]
    hint: HintOut | None = None
    hint_unavailable_reason: str | None = None
    if include_hint:
        if extras_left and len(candidates) <= _SMALL_CANDIDATE_SET:
            # The trained model only knows the bundled answers; with few
            # candidates left the missing official answers matter, so the
            # hint comes from entropy over both groups.
            word, entropy = _extended_hint(
                [*candidates, *extras_left], set(session.used_guesses), config.allow_repeat_guesses
            )
            hint = HintOut(
                word=word,
                entropy=entropy,
                candidates=len(candidates) + len(extras_left),
                legal_guesses=int(state.legal_guess_indices.size),
                solver="entropy_full",
                model_label="Entropy over the answer list and recent official answers",
            )
        else:
            result = hint_with_fallback(config, state, root)
            computed = result.hint
            hint = HintOut(
                word=computed.word,
                entropy=computed.entropy,
                candidates=computed.n_candidates,
                legal_guesses=computed.n_legal,
                **_hint_source(result),
            )
    candidates = [*candidates, *extras_left]
    return AnalyzeOut(
        config=config_out(config),
        records=[
            AnalyzeRecordOut(
                word=record.word,
                pattern=record.pattern_str,
                candidates_before=record.candidates_before,
                candidates_after=record.candidates_after,
            )
            for record in session.records
        ],
        candidates=candidates[:100],
        candidates_total=len(candidates),
        legal_guesses=int(state.legal_guess_indices.size),
        hint=hint,
        hint_unavailable_reason=hint_unavailable_reason,
    )


class _NoCandidatesError(IllegalGuessError):
    """No word of the searched list fits the board."""


_EXTENDED_POOL = 300
_EXTENDED_TARGETS = 1500


def _filter_words(
    config: GameConfig,
    feedback: list[tuple[str, list[int]]],
    base: list[str],
) -> tuple[list[str], list[AnalyzeRecordOut], set[str]]:
    """Keep the words of ``base`` that fit every guess of the board."""
    length = config.word_length
    candidates = list(base)
    records: list[AnalyzeRecordOut] = []
    used: set[str] = set()
    for word, signals in feedback:
        if len(signals) != length:
            raise IllegalGuessError(f"Паттерн должен содержать {length} сигналов.")
        normalized = normalize_word(word, config.language, expected_length=length, context="guess")
        if normalized not in config.guess_index:
            raise IllegalGuessError(
                f"Слово {normalized!r} отсутствует в Guess dictionary ({config.n_guesses} слов)."
            )
        if normalized in used and not config.allow_repeat_guesses:
            raise IllegalGuessError(f"Повторная догадка {normalized!r} запрещена.")
        code = encode_signals(signals)
        before = len(candidates)
        candidates = [c for c in candidates if compute_pattern(normalized, c) == code]
        used.add(normalized)
        records.append(
            AnalyzeRecordOut(
                word=normalized,
                pattern=pattern_str(code, length),
                candidates_before=before,
                candidates_after=len(candidates),
            )
        )
    return candidates, records, used


def _analyze_extended(
    config: GameConfig,
    feedback: list[tuple[str, list[int]]],
    *,
    include_hint: bool,
) -> AnalyzeOut:
    """Analyse a board against the full guess list instead of the answer list."""
    try:
        return _analyze_words(
            config, feedback, list(config.guess_words), include_hint=include_hint, extended=True
        )
    except _NoCandidatesError as exc:
        raise IllegalGuessError(
            "Такой паттерн несовместим даже при полном словаре. Проверьте цвета или начните заново."
        ) from exc


def _analyze_words(
    config: GameConfig,
    feedback: list[tuple[str, list[int]]],
    base: list[str],
    *,
    include_hint: bool,
    extended: bool,
) -> AnalyzeOut:
    candidates, records, used = _filter_words(config, feedback, base)
    if not candidates:
        raise _NoCandidatesError("no word fits the board")
    hint: HintOut | None = None
    if include_hint:
        word, entropy = _extended_hint(candidates, used, config.allow_repeat_guesses)
        hint = HintOut(
            word=word,
            entropy=entropy,
            candidates=len(candidates),
            legal_guesses=len(candidates),
            solver="entropy_full",
            model_label="Entropy over the full guess list"
            if extended
            else "Entropy over the answer list and recent official answers",
        )
    return AnalyzeOut(
        config=config_out(config),
        records=records,
        candidates=candidates[:100],
        candidates_total=len(candidates),
        legal_guesses=len(candidates),
        hint=hint,
        extended_dictionary=extended,
    )


def _extended_hint(
    candidates: list[str], used: set[str], allow_repeat: bool
) -> tuple[str, float | None]:
    """Pick the candidate that splits the (sampled) candidates best by entropy."""
    pool = [c for c in candidates if allow_repeat or c not in used] or candidates
    if len(candidates) == 1:
        return candidates[0], 0.0
    rng = random.Random(0)
    if len(pool) > _EXTENDED_POOL:
        pool = rng.sample(pool, _EXTENDED_POOL)
    targets = candidates
    if len(targets) > _EXTENDED_TARGETS:
        targets = rng.sample(targets, _EXTENDED_TARGETS)
    best_word, best_entropy = pool[0], -1.0
    for guess in pool:
        counts = Counter(compute_pattern(guess, target) for target in targets)
        total = len(targets)
        entropy = -sum(n / total * math.log2(n / total) for n in counts.values())
        if guess in targets:
            entropy += 1.0 / total  # small bonus for a guess that can win outright
        if entropy > best_entropy:
            best_word, best_entropy = guess, entropy
    return best_word, round(best_entropy, 4)


def board_matches_game(live: LiveGame, feedback: list[tuple[str, list[int]]]) -> bool:
    """True when the assistant board is the player's unfinished game (or extends it)."""
    records = live.state.records
    if live.state.status is not GameStatus.IN_PROGRESS or not records:
        return False
    if len(feedback) < len(records):
        return False
    for record, (word, signals) in zip(records, feedback, strict=False):
        if word.strip().lower() != record.word:
            return False
        if "".join(str(int(signal)) for signal in signals) != record.pattern_str:
            return False
    return True


def mark_assisted_if_board_matches(
    store: SessionStore,
    live: LiveGame,
    feedback: list[tuple[str, list[int]]],
) -> bool:
    if live.assisted or not board_matches_game(live, feedback):
        return False
    return store.mark_assisted(live.record.id) is not None


def overview(catalog, config: GameConfig, root: str | Path | None = None) -> OverviewOut:
    return OverviewOut(
        solvers=solver_infos(config, root),
        config_count=len(catalog.configs),
        notes=[
            "The game answer is chosen on the server and is never sent to the client "
            "before the game ends.",
            "BC is the primary trained agent for hints, analysis and the live demo; "
            "B0-B4 remain research baselines.",
            "BC options appear only when a checkpoint is deployed and passes a real "
            "load and compatibility check.",
            "PPO remains an experimental negative result and is not presented as working.",
            "Dictionary provenance and licensing are documented in data/README.md and "
            "must be reviewed before a public launch.",
        ],
    )

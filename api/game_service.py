"""Application services that adapt the research core to HTTP payloads.

This module owns no game rule.  It opens a server-side :class:`WordleGame`,
replays stored guesses, and delegates hints, solving and benchmarking to the
existing solver implementations in :mod:`solvers` / :mod:`ui.services`.
"""

from __future__ import annotations

import random
import time
from dataclasses import dataclass
from pathlib import Path

from solvers.entropy import CandidateTieBreakEntropySolver
from ui.services import (
    SOLVER_LABELS,
    AssistantSession,
    available_solvers,
    checkpoint_status,
    get_config,
    get_matrix,
    run_ai_game,
)
from wordle.config import GameConfig, default_project_root
from wordle.errors import GameOverError, WordleAIError
from wordle.game import GameStateView, GameStatus, WordleGame
from wordle.patterns import PatternMatrix

from .schemas import (
    AISolveOut,
    AIStepOut,
    AnalyzeOut,
    AnalyzeRecordOut,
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
    daily_languages = [
        config.language.language_id
        for config in catalog.configs
        if config.word_length == 5 and config.mode == "normal"
    ]
    return CatalogOut(
        languages=languages,
        daily_languages=sorted(set(daily_languages)),
        errors=list(catalog.errors),
    )


def live_from_record(record: StoredSession) -> LiveGame:
    config = get_config(record.config_name)
    matrix = get_matrix(config)
    game = WordleGame(config, matrix)
    game.reset(record.answer)
    for guess in record.guesses:
        game.step(guess)
    return LiveGame(record=record, config=config, matrix=matrix, game=game)


def open_game(store: SessionStore, session_id: str) -> LiveGame:
    record = store.get(session_id)
    if record is None:
        raise KeyError(session_id)
    return live_from_record(record)


def state_out(live: LiveGame) -> GameStateOut:
    state = live.state
    over = state.status is not GameStatus.IN_PROGRESS
    return GameStateOut(
        session_id=live.record.id,
        kind=live.record.kind,  # type: ignore[arg-type]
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
            )
            for record in state.records
        ],
        answer=live.record.answer if over else None,
        assisted=live.record.assisted,
        daily_date=live.record.daily_date,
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


def make_hint(store: SessionStore, live: LiveGame) -> tuple[HintOut, GameStateOut]:
    # Marking the game as assisted must not write guesses or bump the version:
    # a concurrent guess is allowed to win without being overwritten by a hint.
    updated = store.mark_assisted(live.record.id)
    if updated is None:
        raise KeyError(live.record.id)
    current = live_from_record(updated)
    if current.state.status is not GameStatus.IN_PROGRESS:
        raise GameOverError("This game is already finished.")

    solver = CandidateTieBreakEntropySolver(current.matrix)
    word = solver.select_guess(current.state)
    entropy = getattr(solver, "last_entropy", None)
    hint = HintOut(
        word=word,
        entropy=float(entropy) if entropy is not None else None,
        candidates=current.state.n_candidates,
        legal_guesses=int(current.state.legal_guess_indices.size),
    )
    return hint, state_out(current)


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
            available=False,
            reason=(
                "PPO is a documented negative result (collapsed policy) and is not "
                "offered as a playable solver."
            ),
        )
    )
    return infos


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
    return AISolveOut(
        config=config_out(config),
        solver=solver_key,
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


def analyze(
    config: GameConfig,
    matrix: PatternMatrix,
    feedback: list[tuple[str, list[int]]],
    *,
    include_hint: bool,
) -> AnalyzeOut:
    session = AssistantSession(config, matrix)
    for word, signals in feedback:
        session.add_feedback(word, signals)
    state = session.state
    hint: HintOut | None = None
    if include_hint:
        computed = session.hint()
        hint = HintOut(
            word=computed.word,
            entropy=computed.entropy,
            candidates=computed.n_candidates,
            legal_guesses=computed.n_legal,
        )
    candidates = session.candidate_words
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
        candidates=list(candidates[:100]),
        candidates_total=len(candidates),
        legal_guesses=int(state.legal_guess_indices.size),
        hint=hint,
    )


def overview(catalog, config: GameConfig, root: str | Path | None = None) -> OverviewOut:
    return OverviewOut(
        solvers=solver_infos(config, root),
        daily_languages=catalog_out(catalog).daily_languages,
        config_count=len(catalog.configs),
        notes=[
            "Daily answers are derived on the server from a private HMAC secret, "
            "the dictionary fingerprint and the UTC date; clients never receive "
            "the answer before the game ends.",
            "BC options appear only when a checkpoint is deployed and passes a real "
            "load and compatibility check.",
            "PPO remains an experimental negative result and is not presented as working.",
            "Dictionary provenance and licensing are documented in data/README.md and "
            "must be reviewed before a public launch.",
        ],
    )

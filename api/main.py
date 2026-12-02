"""FastAPI application for the WordleAI product.

Run in development::

    uvicorn api.main:create_app --factory --reload --port 8000

Run in production (the built React app is served by the same process)::

    uvicorn api.main:create_app --factory --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import asyncio
import re
import secrets
import sqlite3
import threading
import time
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from ui.services import get_config, get_matrix, load_catalog
from wordle.errors import GameOverError, IllegalGuessError, WordleAIError, WordValidationError

from . import game_service
from .clock import utc_today
from .daily import daily_answer, daily_config_name
from .schemas import (
    AISolveOut,
    AISolveRequest,
    AnalyzeOut,
    AnalyzeRequest,
    BenchmarkOut,
    BenchmarkRequest,
    CatalogOut,
    CreateGameRequest,
    DailyHistoryEntryOut,
    DailyHistoryOut,
    DailyRequest,
    GameStateOut,
    GuessRequest,
    HintResponse,
    OverviewOut,
    SolverInfoOut,
)
from .settings import Settings
from .store import SessionStore

CLIENT_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
MAX_GUESS_LENGTH = 32


class RateLimiter:
    """Small in-process sliding-window limiter for expensive endpoints."""

    def __init__(self) -> None:
        self._events: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str, limit: int, window_seconds: float) -> bool:
        now = time.monotonic()
        with self._lock:
            events = self._events.setdefault(key, deque())
            while events and now - events[0] > window_seconds:
                events.popleft()
            if len(events) >= limit:
                return False
            events.append(now)
            if len(self._events) > 10_000:
                self._events = {k: v for k, v in self._events.items() if v}
            return True


def _settings(request: Request) -> Settings:
    return request.app.state.settings


def _store(request: Request) -> SessionStore:
    return request.app.state.store


def _client_id(
    x_client_id: Annotated[str | None, Header(alias="X-Client-Id")] = None,
) -> str:
    if x_client_id is None or not CLIENT_ID_PATTERN.fullmatch(x_client_id):
        raise HTTPException(
            status_code=400,
            detail={
                "code": "invalid_client_id",
                "message": "A stable X-Client-Id header (8-64 URL-safe characters) is required.",
            },
        )
    return x_client_id


def _rate_limit(name: str, limit: int, window_seconds: float):
    def dependency(request: Request) -> None:
        settings = _settings(request)
        if not settings.rate_limit_enabled:
            return
        key = request.headers.get("x-client-id")
        if not key and request.client is not None:
            key = request.client.host
        if not request.app.state.limiter.allow(
            f"{name}:{key or 'anonymous'}", limit, window_seconds
        ):
            raise HTTPException(
                status_code=429,
                detail={
                    "code": "rate_limited",
                    "message": "Too many requests. Please wait a moment and try again.",
                },
            )

    return dependency


def _live_or_404(store: SessionStore, session_id: str):
    try:
        return game_service.open_game(store, session_id)
    except KeyError as exc:
        raise HTTPException(
            status_code=404,
            detail={"code": "unknown_session", "message": "Game session not found or expired."},
        ) from exc


def _game_config(name: str):
    try:
        return get_config(name)
    except KeyError as exc:
        raise HTTPException(
            status_code=404,
            detail={"code": "unknown_config", "message": f"Unknown game configuration: {name!r}"},
        ) from exc


def _guess_error(exc: Exception) -> HTTPException:
    if isinstance(exc, GameOverError):
        return HTTPException(
            status_code=409,
            detail={"code": "game_over", "message": "This game is already finished."},
        )
    if isinstance(exc, WordValidationError):
        return HTTPException(
            status_code=422,
            detail={"code": "invalid_word", "message": str(exc)},
        )
    message = str(exc)
    if "not in the guess dictionary" in message:
        code = "not_in_dictionary"
    elif "Repeated guess" in message:
        code = "repeated_guess"
    elif "not legal in" in message:
        code = "illegal_mode"
    else:
        code = "illegal_guess"
    return HTTPException(status_code=422, detail={"code": code, "message": message})


def _daily_config(language: str):
    name = daily_config_name(language)
    try:
        config = get_config(name)
    except KeyError as exc:
        raise HTTPException(
            status_code=404,
            detail={
                "code": "unsupported_daily_language",
                "message": f"No daily configuration exists for language {language!r}.",
            },
        ) from exc
    if config.word_length != 5 or config.mode != "normal":
        raise HTTPException(
            status_code=400,
            detail={
                "code": "invalid_daily_config",
                "message": "Daily mode requires a five-letter Normal configuration.",
            },
        )
    return config


def _solver_or_400(config, key: str, root: Path) -> None:
    infos = {info.key: info for info in game_service.solver_infos(config, root)}
    info = infos.get(key)
    if info is None:
        raise HTTPException(
            status_code=400,
            detail={"code": "unknown_solver", "message": f"Unknown solver: {key!r}"},
        )
    if not info.available:
        raise HTTPException(
            status_code=400,
            detail={
                "code": "solver_unavailable",
                "message": info.reason or f"Solver {key!r} is not available.",
            },
        )


def create_app(settings: Settings | None = None, *, store: SessionStore | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    owns_store = store is None
    session_store = store or SessionStore(settings.session_db, max_sessions=settings.max_sessions)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        session_store.purge_older_than(settings.session_ttl_days)
        yield
        if owns_store:
            session_store.close()

    app = FastAPI(
        title="WordleAI API",
        version="1.0.0",
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.store = session_store
    app.state.limiter = RateLimiter()
    app.state.ai_semaphore = threading.BoundedSemaphore(2)

    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=list(settings.cors_origins),
            allow_methods=["GET", "POST", "OPTIONS"],
            allow_headers=["Content-Type", "X-Client-Id"],
            max_age=3600,
        )

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "same-origin"
        response.headers["X-Frame-Options"] = "DENY"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    router = APIRouter(prefix="/api")

    @router.get("/health")
    def health(request: Request) -> dict:
        return {
            "status": "ok",
            "daily_secret_source": _settings(request).daily_secret_source,
            "sessions": _store(request).count(),
            "web_built": (_settings(request).web_dist / "index.html").exists(),
        }

    @router.get("/catalog", response_model=CatalogOut)
    def catalog(request: Request) -> CatalogOut:
        return game_service.catalog_out(load_catalog(_settings(request).project_root))

    @router.post("/games", response_model=GameStateOut)
    def create_game(payload: CreateGameRequest, request: Request) -> GameStateOut:
        config = _game_config(payload.config)
        answer = secrets.choice(config.answer_words)
        record = _store(request).create(
            kind="infinite",
            config_name=config.name,
            answer=answer,
        )
        return game_service.state_out(game_service.live_from_record(record))

    @router.get("/sessions/{session_id}", response_model=GameStateOut)
    def get_session(session_id: str, request: Request) -> GameStateOut:
        return game_service.state_out(_live_or_404(_store(request), session_id))

    @router.post(
        "/sessions/{session_id}/guesses",
        response_model=GameStateOut,
        dependencies=[Depends(_rate_limit("guess", 120, 60))],
    )
    def submit_guess(session_id: str, payload: GuessRequest, request: Request) -> GameStateOut:
        live = _live_or_404(_store(request), session_id)
        try:
            return game_service.submit_guess(_store(request), live, payload.guess)
        except WordleAIError as exc:
            raise _guess_error(exc) from exc

    @router.post(
        "/sessions/{session_id}/hint",
        response_model=HintResponse,
        dependencies=[Depends(_rate_limit("hint", 30, 60))],
    )
    def hint(session_id: str, request: Request) -> HintResponse:
        live = _live_or_404(_store(request), session_id)
        if live.state.status.value != "in_progress":
            raise HTTPException(
                status_code=409,
                detail={"code": "game_over", "message": "This game is already finished."},
            )
        hint_out, state = game_service.make_hint(_store(request), live)
        return HintResponse(hint=hint_out, state=state)

    @router.post(
        "/daily",
        response_model=GameStateOut,
        dependencies=[Depends(_rate_limit("daily", 60, 60))],
    )
    def start_daily(
        payload: DailyRequest,
        request: Request,
        client_id: Annotated[str, Depends(_client_id)],
    ) -> GameStateOut:
        config = _daily_config(payload.language)
        settings_ = _settings(request)
        day = utc_today()
        store_ = _store(request)
        existing = store_.find_daily(
            client_id=client_id,
            language=config.language.language_id,
            daily_date=day.isoformat(),
        )
        if existing is not None:
            return game_service.state_out(game_service.live_from_record(existing))
        answer = daily_answer(config, settings_.daily_secret or b"", day)
        try:
            record = store_.create(
                kind="daily",
                config_name=config.name,
                answer=answer,
                client_id=client_id,
                daily_date=day.isoformat(),
                language=config.language.language_id,
            )
        except sqlite3.IntegrityError:
            existing = store_.find_daily(
                client_id=client_id,
                language=config.language.language_id,
                daily_date=day.isoformat(),
            )
            if existing is None:
                raise
            record = existing
        return game_service.state_out(game_service.live_from_record(record))

    @router.get(
        "/daily/history",
        response_model=DailyHistoryOut,
        dependencies=[Depends(_rate_limit("daily_history", 60, 60))],
    )
    def daily_history(
        request: Request,
        client_id: Annotated[str, Depends(_client_id)],
        language: str = Query(default="en", min_length=2, max_length=8),
        limit: int = Query(default=30, ge=1, le=365),
    ) -> DailyHistoryOut:
        config = _daily_config(language)
        records = _store(request).list_daily(
            client_id=client_id,
            language=config.language.language_id,
            limit=limit,
        )
        entries: list[DailyHistoryEntryOut] = []
        for record in records:
            state = game_service.state_out(game_service.live_from_record(record))
            entries.append(
                DailyHistoryEntryOut(
                    session_id=state.session_id,
                    daily_date=record.daily_date or "",
                    status=state.status,
                    attempts_used=state.attempts_used,
                    assisted=state.assisted,
                    answer=state.answer,
                    config=state.config,
                )
            )
        return DailyHistoryOut(language=config.language.language_id, entries=entries)

    @router.get("/ai/solvers", response_model=list[SolverInfoOut])
    def ai_solvers(
        request: Request,
        config: str = Query(default="en_5_normal", min_length=1, max_length=64),
    ) -> list[SolverInfoOut]:
        game_config = _game_config(config)
        return game_service.solver_infos(game_config, _settings(request).project_root)

    @router.post(
        "/ai/solve",
        response_model=AISolveOut,
        dependencies=[Depends(_rate_limit("solve", 10, 60))],
    )
    async def ai_solve(payload: AISolveRequest, request: Request) -> AISolveOut:
        settings_ = _settings(request)
        config = _game_config(payload.config)
        _solver_or_400(config, payload.solver, settings_.project_root)
        seed = payload.seed if payload.seed is not None else secrets.randbelow(2**31)
        semaphore: threading.BoundedSemaphore = request.app.state.ai_semaphore

        def run():
            if not semaphore.acquire(timeout=settings_.ai_timeout_seconds):
                raise TimeoutError("The AI solver queue is busy. Please retry shortly.")
            try:
                return game_service.solve_with_ai(
                    config,
                    get_matrix(config),
                    payload.solver,
                    seed=seed,
                    root=settings_.project_root,
                )
            finally:
                semaphore.release()

        try:
            return await asyncio.wait_for(
                asyncio.to_thread(run), timeout=settings_.ai_timeout_seconds
            )
        except TimeoutError as exc:
            raise HTTPException(
                status_code=504,
                detail={
                    "code": "solver_timeout",
                    "message": str(exc) or "The AI solver timed out.",
                },
            ) from exc
        except (WordleAIError, ValueError, FileNotFoundError, RuntimeError) as exc:
            raise HTTPException(
                status_code=422,
                detail={"code": "solver_failed", "message": f"{type(exc).__name__}: {exc}"},
            ) from exc

    @router.get("/lab/overview", response_model=OverviewOut)
    def lab_overview(
        request: Request,
        config: str = Query(default="en_5_normal", min_length=1, max_length=64),
    ) -> OverviewOut:
        settings_ = _settings(request)
        catalog = load_catalog(settings_.project_root)
        return game_service.overview(catalog, _game_config(config), settings_.project_root)

    @router.post(
        "/lab/benchmark",
        response_model=BenchmarkOut,
        dependencies=[Depends(_rate_limit("benchmark", 5, 60))],
    )
    async def lab_benchmark(payload: BenchmarkRequest, request: Request) -> BenchmarkOut:
        settings_ = _settings(request)
        if payload.episodes > settings_.max_benchmark_episodes:
            raise HTTPException(
                status_code=400,
                detail={
                    "code": "too_many_episodes",
                    "message": (
                        f"This server allows at most {settings_.max_benchmark_episodes} "
                        "benchmark episodes per request."
                    ),
                },
            )
        config = _game_config(payload.config)
        for solver in payload.solvers:
            _solver_or_400(config, solver, settings_.project_root)

        def run():
            return game_service.benchmark(
                config,
                get_matrix(config),
                payload.solvers,
                episodes=payload.episodes,
                seed=payload.seed,
                root=settings_.project_root,
            )

        try:
            return await asyncio.wait_for(
                asyncio.to_thread(run), timeout=settings_.ai_timeout_seconds * 3
            )
        except TimeoutError as exc:
            raise HTTPException(
                status_code=504,
                detail={"code": "benchmark_timeout", "message": "The benchmark timed out."},
            ) from exc

    @router.post(
        "/lab/analyze",
        response_model=AnalyzeOut,
        dependencies=[Depends(_rate_limit("analyze", 30, 60))],
    )
    def lab_analyze(payload: AnalyzeRequest, request: Request) -> AnalyzeOut:
        config = _game_config(payload.config)
        feedback = [(item.word, item.signals) for item in payload.guesses]
        try:
            return game_service.analyze(
                config,
                get_matrix(config),
                feedback,
                include_hint=payload.include_hint,
            )
        except (IllegalGuessError, WordValidationError, WordleAIError) as exc:
            raise _guess_error(exc) from exc

    app.include_router(router)

    web_dist = settings.web_dist
    app.mount(
        "/assets",
        StaticFiles(directory=str(web_dist / "assets"), check_dir=False),
        name="assets",
    )

    @app.get("/{full_path:path}", include_in_schema=False)
    async def spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        dist = settings.web_dist.resolve()
        if full_path:
            candidate = (dist / full_path).resolve()
            if candidate.is_file() and (candidate == dist or dist in candidate.parents):
                headers = {}
                if candidate.suffix == ".html" or candidate.name in {
                    "sw.js",
                    "manifest.webmanifest",
                }:
                    headers["Cache-Control"] = "no-cache"
                return FileResponse(candidate, headers=headers)
        index = dist / "index.html"
        if index.exists():
            return FileResponse(index, headers={"Cache-Control": "no-cache"})
        return JSONResponse(
            status_code=503,
            content={
                "code": "web_not_built",
                "message": (
                    "The React frontend has not been built. Run 'npm install && npm run build' "
                    "inside web/, or use the Vite dev server during development."
                ),
            },
        )

    return app

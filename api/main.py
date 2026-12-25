"""FastAPI application for the WordleAI product.

Run in development::

    uvicorn api.main:create_app --factory --reload --port 8000

Run in production (the built React app is served by the same process)::

    uvicorn api.main:create_app --factory --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import asyncio
import ipaddress
import re
import secrets
import sqlite3
import threading
import time
from collections import OrderedDict, deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from ui.services import (
    BCUnavailableError,
    bc_ready_summary,
    configure_matrix_cache,
    get_config,
    get_matrix,
    load_catalog,
)
from wordle.errors import GameOverError, IllegalGuessError, WordleAIError, WordValidationError

from . import game_service
from .schemas import (
    AISolveOut,
    AISolveRequest,
    AnalyzeOut,
    AnalyzeRequest,
    BCOut,
    BenchmarkOut,
    BenchmarkRequest,
    CatalogOut,
    CreateGameRequest,
    GameStateOut,
    GuessRequest,
    HintResponse,
    OverviewOut,
    SolverInfoOut,
)
from .settings import Settings
from .store import ClientSessionLimitError, SessionStore
from .tokens import issue_session_token, verify_session_token

CLIENT_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{8,64}$")


class RateLimiter:
    """Bounded in-process sliding-window limiter for expensive endpoints.

    Keys are evicted when the dictionary reaches ``max_keys`` and expired
    entries are pruned periodically, so client-controlled headers cannot grow
    memory without bound.
    """

    def __init__(self, *, max_keys: int = 4096) -> None:
        self._events: OrderedDict[str, deque[float]] = OrderedDict()
        self._lock = threading.Lock()
        self._max_keys = max(128, max_keys)
        self._operations = 0
        self._last_prune = 0.0

    def allow(self, key: str, limit: int, window_seconds: float) -> bool:
        now = time.monotonic()
        with self._lock:
            # Prune before looking the key up, so pruning can never drop the
            # entry that is about to be counted.
            self._operations += 1
            if self._operations % 256 == 0:
                self._prune(now, window_seconds)

            events = self._events.get(key)
            if events is None:
                if len(self._events) >= self._max_keys:
                    # At most one full scan per second: a flood of new keys
                    # must not make every request scan the whole table.
                    if now - self._last_prune >= 1.0:
                        self._prune(now, window_seconds)
                    if len(self._events) >= self._max_keys:
                        self._events.popitem(last=False)
                events = deque(maxlen=max(1, limit))
                self._events[key] = events
            else:
                self._events.move_to_end(key)
                while events and now - events[0] > window_seconds:
                    events.popleft()

            if len(events) >= limit:
                return False
            events.append(now)
            return True

    def _prune(self, now: float, window_seconds: float) -> None:
        self._last_prune = now
        stale = [
            key
            for key, events in self._events.items()
            if not events or now - events[-1] > window_seconds
        ]
        for key in stale:
            self._events.pop(key, None)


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


def _client_ip(request: Request, settings: Settings) -> str:
    if settings.trust_proxy:
        # Each trusted proxy appends the address it saw, so only the entries
        # from the right are trustworthy; the leftmost one is client-supplied.
        forwarded = [
            part.strip()
            for part in request.headers.get("x-forwarded-for", "").split(",")
            if part.strip()
        ]
        hops = max(1, settings.trusted_proxy_hops)
        if len(forwarded) >= hops:
            try:
                return str(ipaddress.ip_address(forwarded[-hops]))
            except ValueError:
                pass
    if request.client is not None and request.client.host:
        return request.client.host
    return "unknown"


def _rate_limit(
    name: str,
    limit: int,
    window_seconds: float,
    *,
    per_ip: bool = True,
):
    def dependency(request: Request) -> None:
        settings = _settings(request)
        if not settings.rate_limit_enabled:
            return

        # The IP key goes first: a request the IP limit refuses must not insert
        # a fresh client key, or a flood of made-up X-Client-Id values could
        # push other clients' counters out of the bounded table.
        keys: list[str] = []
        if per_ip:
            keys.append(f"ip:{_client_ip(request, settings)}")
        raw_client = request.headers.get("x-client-id")
        if raw_client and CLIENT_ID_PATTERN.fullmatch(raw_client):
            keys.append(f"client:{raw_client}")
        if not keys:
            keys.append("anonymous")

        limiter: RateLimiter = request.app.state.limiter
        for key in keys:
            if not limiter.allow(f"{name}:{key}", limit, window_seconds):
                raise HTTPException(
                    status_code=429,
                    detail={
                        "code": "rate_limited",
                        "message": "Too many requests. Please wait a moment and try again.",
                    },
                )

    return dependency


def _session_token_header(
    x_session_token: Annotated[str | None, Header(alias="X-Session-Token")] = None,
) -> str | None:
    return x_session_token


def _authorized_live(request: Request, session_id: str, token: str | None):
    settings = _settings(request)
    if not verify_session_token(settings.session_secret or b"", session_id, token):
        raise HTTPException(
            status_code=404,
            detail={"code": "unknown_session", "message": "Game session not found or expired."},
        )
    return _live_or_404(_store(request), session_id, settings.project_root)


def _live_or_404(store: SessionStore, session_id: str, root: str | Path | None = None):
    try:
        return game_service.open_game(store, session_id, root)
    except KeyError as exc:
        raise HTTPException(
            status_code=404,
            detail={"code": "unknown_session", "message": "Game session not found or expired."},
        ) from exc


def _with_token(request: Request, state: GameStateOut, session_id: str) -> GameStateOut:
    settings = _settings(request)
    state.session_token = issue_session_token(settings.session_secret or b"", session_id)
    return state


def _game_config(name: str, root: str | Path | None = None):
    try:
        return get_config(name, root)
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


async def _run_ai(
    request: Request,
    func,
    *,
    timeout: float,
    queue_timeout: float = 5.0,
) -> Any:
    """Run a blocking AI task under a global admission semaphore.

    The semaphore is released by the worker thread, not by the awaiting
    coroutine.  A client timeout therefore returns a 504 while the worker keeps
    its slot until it actually finishes, which prevents an unbounded pile-up of
    CPU-heavy threads.
    """
    semaphore: asyncio.Semaphore = request.app.state.ai_semaphore
    loop = asyncio.get_running_loop()
    try:
        await asyncio.wait_for(semaphore.acquire(), timeout=queue_timeout)
    except TimeoutError as exc:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "ai_busy",
                "message": "The AI queue is busy. Please retry shortly.",
            },
        ) from exc

    gate = threading.Lock()
    flags = {"started": False, "cancelled": False}

    def run():
        with gate:
            if flags["cancelled"]:
                # The caller gave up while this job was still queued and has
                # already released the slot.
                return None
            flags["started"] = True
        try:
            return func()
        finally:
            loop.call_soon_threadsafe(semaphore.release)

    try:
        return await asyncio.wait_for(asyncio.to_thread(run), timeout=timeout)
    except (TimeoutError, asyncio.CancelledError) as exc:
        # A job that never started would never release its slot, so the
        # caller releases it here. A running job releases it when it ends.
        with gate:
            release_now = not flags["started"]
            if release_now:
                flags["cancelled"] = True
        if release_now:
            semaphore.release()
        if isinstance(exc, asyncio.CancelledError):
            raise
        raise HTTPException(
            status_code=504,
            detail={
                "code": "solver_timeout",
                "message": "The AI operation exceeded the server timeout.",
            },
        ) from exc


def create_app(settings: Settings | None = None, *, store: SessionStore | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    configure_matrix_cache(
        max_entries=settings.matrix_cache_size,
        max_bytes=settings.matrix_cache_max_bytes,
    )
    owns_store = store is None
    session_store = store or SessionStore(settings.session_db, max_sessions=settings.max_sessions)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        session_store.purge_older_than(settings.session_ttl_days)
        yield
        if owns_store:
            session_store.close()

    docs_enabled = not settings.is_production
    app = FastAPI(
        title="WordleAI API",
        version="1.0.1",
        docs_url="/api/docs" if docs_enabled else None,
        redoc_url=None,
        openapi_url="/api/openapi.json" if docs_enabled else None,
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.store = session_store
    app.state.limiter = RateLimiter(max_keys=settings.rate_limit_max_keys)
    app.state.ai_semaphore = asyncio.Semaphore(settings.max_concurrent_ai)

    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=list(settings.cors_origins),
            allow_methods=["GET", "POST", "OPTIONS"],
            allow_headers=["Content-Type", "X-Client-Id", "X-Session-Token"],
            max_age=3600,
        )

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "same-origin"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            "script-src 'self'; "
            "style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; "
            "connect-src 'self'; "
            "font-src 'self'; "
            "object-src 'none'; "
            "base-uri 'self'; "
            "frame-ancestors 'none'"
        )
        if settings.is_production:
            response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        elif request.url.path.startswith("/assets/"):
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response

    router = APIRouter(prefix="/api")

    @router.get("/health")
    def health() -> dict:
        return {"status": "ok"}

    @router.get("/ready")
    def ready(request: Request) -> JSONResponse:
        settings_ = _settings(request)
        web_built = (settings_.web_dist / "index.html").exists()
        try:
            _store(request).count()
            database_ok = True
        except sqlite3.Error:
            database_ok = False
        ready_now = web_built and database_ok
        try:
            bc = bc_ready_summary(settings_.project_root)
        except Exception:
            bc = {"torch": False, "registered": 0, "available": 0}
        return JSONResponse(
            status_code=200 if ready_now else 503,
            content={
                "status": "ready" if ready_now else "not_ready",
                "web_built": web_built,
                "database": database_ok,
                "bc": bc,
            },
        )

    @router.get("/catalog", response_model=CatalogOut)
    def catalog(request: Request) -> CatalogOut:
        return game_service.catalog_out(load_catalog(_settings(request).project_root))

    @router.post(
        "/games",
        response_model=GameStateOut,
        dependencies=[Depends(_rate_limit("games", 30, 60))],
    )
    def create_game(
        payload: CreateGameRequest,
        request: Request,
        client_id: Annotated[str, Depends(_client_id)],
    ) -> GameStateOut:
        settings_ = _settings(request)
        store_ = _store(request)
        config = _game_config(payload.config, settings_.project_root)
        answer = secrets.choice(config.answer_words)
        try:
            record = store_.create(
                config_name=config.name,
                answer=answer,
                client_id=client_id,
                max_for_client=settings_.max_sessions_per_client,
            )
        except ClientSessionLimitError as exc:
            raise HTTPException(
                status_code=429,
                detail={
                    "code": "session_limit",
                    "message": "This client has created too many game sessions.",
                },
            ) from exc
        live = game_service.live_from_record(record, settings_.project_root)
        return _with_token(request, game_service.state_out(live), record.id)

    @router.get(
        "/sessions/{session_id}",
        response_model=GameStateOut,
        dependencies=[Depends(_rate_limit("session_read", 240, 60))],
    )
    def get_session(
        session_id: str,
        request: Request,
        token: Annotated[str | None, Depends(_session_token_header)] = None,
    ) -> GameStateOut:
        live = _authorized_live(request, session_id, token)
        return _with_token(request, game_service.state_out(live), session_id)

    @router.post(
        "/sessions/{session_id}/guesses",
        response_model=GameStateOut,
        dependencies=[Depends(_rate_limit("guess", 120, 60))],
    )
    def submit_guess(
        session_id: str,
        payload: GuessRequest,
        request: Request,
        token: Annotated[str | None, Depends(_session_token_header)] = None,
    ) -> GameStateOut:
        live = _authorized_live(request, session_id, token)
        try:
            state = game_service.submit_guess(_store(request), live, payload.guess)
        except game_service.StaleStateError as exc:
            current = _live_or_404(_store(request), session_id, _settings(request).project_root)
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "stale_state",
                    "message": "Another request changed this game. Reload the current state.",
                    "state": _with_token(
                        request, game_service.state_out(current), session_id
                    ).model_dump(),
                },
            ) from exc
        except WordleAIError as exc:
            raise _guess_error(exc) from exc
        return _with_token(request, state, session_id)

    @router.post(
        "/sessions/{session_id}/hint",
        response_model=HintResponse,
        dependencies=[Depends(_rate_limit("hint", 30, 60))],
    )
    async def hint(
        session_id: str,
        request: Request,
        token: Annotated[str | None, Depends(_session_token_header)] = None,
    ) -> HintResponse:
        live = _authorized_live(request, session_id, token)
        if live.state.status.value != "in_progress":
            raise HTTPException(
                status_code=409,
                detail={"code": "game_over", "message": "This game is already finished."},
            )
        try:
            hint_out, state = await _run_ai(
                request,
                lambda: game_service.make_hint(
                    _store(request), live, _settings(request).project_root
                ),
                timeout=_settings(request).ai_timeout_seconds,
            )
        except BCUnavailableError as exc:
            raise HTTPException(
                status_code=503,
                detail={"code": "bc_unavailable", "message": exc.reason},
            ) from exc
        except GameOverError as exc:
            raise HTTPException(
                status_code=409,
                detail={"code": "game_over", "message": "This game is already finished."},
            ) from exc
        except game_service.StaleStateError as exc:
            current = game_service.live_from_record(exc.current, _settings(request).project_root)
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "stale_state",
                    "message": "Another request changed this game. Reload the current state.",
                    "state": _with_token(
                        request, game_service.state_out(current), session_id
                    ).model_dump(),
                },
            ) from exc
        except KeyError as exc:
            raise HTTPException(
                status_code=404,
                detail={"code": "unknown_session", "message": "Game session not found or expired."},
            ) from exc
        return HintResponse(hint=hint_out, state=_with_token(request, state, session_id))

    @router.get(
        "/ai/solvers",
        response_model=list[SolverInfoOut],
        dependencies=[Depends(_rate_limit("solvers", 60, 60))],
    )
    def ai_solvers(
        request: Request,
        config: str = Query(default="en_5_normal", min_length=1, max_length=64),
    ) -> list[SolverInfoOut]:
        game_config = _game_config(config, _settings(request).project_root)
        return game_service.solver_infos(game_config, _settings(request).project_root)

    @router.get(
        "/ai/bc",
        response_model=BCOut,
        dependencies=[Depends(_rate_limit("bc_status", 60, 60))],
    )
    async def ai_bc(request: Request) -> BCOut:
        settings_ = _settings(request)
        return await _run_ai(
            request,
            lambda: game_service.bc_out(settings_.project_root),
            timeout=settings_.ai_timeout_seconds * 2,
        )

    @router.post(
        "/ai/solve",
        response_model=AISolveOut,
        dependencies=[Depends(_rate_limit("solve", 10, 60))],
    )
    async def ai_solve(payload: AISolveRequest, request: Request) -> AISolveOut:
        settings_ = _settings(request)
        config = _game_config(payload.config, settings_.project_root)
        _solver_or_400(config, payload.solver, settings_.project_root)
        seed = payload.seed if payload.seed is not None else secrets.randbelow(2**31)

        def run():
            # The demo is computed in memory: it never writes to the player session store.
            result = game_service.solve_with_ai(
                config,
                get_matrix(config),
                payload.solver,
                seed=seed,
                root=settings_.project_root,
            )

            return result

        try:
            return await _run_ai(
                request,
                run,
                timeout=settings_.ai_timeout_seconds,
            )
        except HTTPException:
            raise
        except (WordleAIError, ValueError, FileNotFoundError, RuntimeError) as exc:
            raise HTTPException(
                status_code=422,
                detail={"code": "solver_failed", "message": f"{type(exc).__name__}: {exc}"},
            ) from exc
        except Exception as exc:  # a corrupt optional model must not produce a 500
            raise HTTPException(
                status_code=503,
                detail={
                    "code": "solver_unavailable",
                    "message": f"{type(exc).__name__}: {exc}",
                },
            ) from exc

    @router.get(
        "/lab/overview",
        response_model=OverviewOut,
        dependencies=[Depends(_rate_limit("lab_overview", 60, 60))],
    )
    def lab_overview(
        request: Request,
        config: str = Query(default="en_5_normal", min_length=1, max_length=64),
    ) -> OverviewOut:
        settings_ = _settings(request)
        catalog = load_catalog(settings_.project_root)
        return game_service.overview(
            catalog, _game_config(config, settings_.project_root), settings_.project_root
        )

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
        config = _game_config(payload.config, settings_.project_root)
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

        return await _run_ai(
            request,
            run,
            timeout=settings_.ai_timeout_seconds * 3,
        )

    @router.post(
        "/lab/analyze",
        response_model=AnalyzeOut,
        dependencies=[Depends(_rate_limit("analyze", 30, 60))],
    )
    async def lab_analyze(
        payload: AnalyzeRequest,
        request: Request,
        token: Annotated[str | None, Depends(_session_token_header)] = None,
    ) -> AnalyzeOut:
        settings_ = _settings(request)
        config = _game_config(payload.config, settings_.project_root)
        feedback = [(item.word, item.signals) for item in payload.guesses]
        try:
            result = await _run_ai(
                request,
                lambda: game_service.analyze(
                    config,
                    get_matrix(config),
                    feedback,
                    include_hint=payload.include_hint,
                    root=settings_.project_root,
                ),
                timeout=settings_.ai_timeout_seconds,
            )
        except (IllegalGuessError, WordValidationError, WordleAIError) as exc:
            raise _guess_error(exc) from exc
        if payload.session_id and payload.include_hint and result.hint is not None:
            # A hint for the board of an unfinished game counts as a hint in that
            # game.  Best effort: a wrong token or an old session changes nothing.
            try:
                live = _authorized_live(request, payload.session_id, token)
                if (
                    live.config.name == config.name
                    and game_service.mark_assisted_if_board_matches(
                        _store(request), live, feedback
                    )
                ):
                    result.marked_game_assisted = True
            except HTTPException:
                pass
        return result

    app.include_router(router)

    @app.api_route(
        "/api/{full_path:path}",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        include_in_schema=False,
    )
    async def unknown_api(full_path: str):
        # Keep unknown API paths a JSON 404 for every method instead of letting
        # the SPA fallback answer with a method-not-allowed error.
        raise HTTPException(
            status_code=404,
            detail={"code": "not_found", "message": f"Unknown API path: /api/{full_path}"},
        )

    @app.api_route(
        "/api",
        methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        include_in_schema=False,
    )
    async def unknown_api_root():
        raise HTTPException(
            status_code=404,
            detail={"code": "not_found", "message": "Unknown API path: /api"},
        )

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

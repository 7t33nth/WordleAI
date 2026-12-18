"""Regression tests for the pre-deployment hardening work.

These tests reproduce the concrete failure modes found by the audit: lost
updates, hint/guess races, IDOR, rate-limit rotation, unbounded session
creation, corrupt checkpoints and concurrent matrix builds.
"""

from __future__ import annotations

import asyncio
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from api import game_service
from api.main import RateLimiter, create_app
from api.schemas import AISolveOut
from api.settings import Settings
from api.store import SessionStore
from api.tokens import issue_session_token
from tests.conftest import build_small_config
from ui import services as ui_services
from wordle.config import default_project_root

SECRET = b"test-secret-" * 4


def _settings(tmp_path: Path, **overrides) -> Settings:
    values = {
        "project_root": default_project_root(),
        "session_db": tmp_path / "sessions.sqlite3",
        "web_dist": tmp_path / "dist",
        "session_secret": SECRET,
        "rate_limit_enabled": False,
    }
    values.update(overrides)
    return Settings(**values)


def _client(app, settings: Settings, session_id: str) -> dict[str, str]:
    return {"X-Session-Token": issue_session_token(settings.session_secret or b"", session_id)}


def _create_session(store: SessionStore, answer: str = "crane") -> str:
    return store.create(config_name="en_5_normal", answer=answer).id


def test_two_concurrent_guesses_do_not_lose_a_move(tmp_path: Path) -> None:
    store = SessionStore(tmp_path / "sessions.sqlite3")
    session_id = _create_session(store)
    first = game_service.open_game(store, session_id)
    second = game_service.open_game(store, session_id)

    def play(live, word: str):
        try:
            game_service.submit_guess(store, live, word)
            return "ok"
        except game_service.StaleStateError:
            return "stale"

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(lambda pair: play(*pair), [(first, "slate"), (second, "trace")]))

    stored = store.get(session_id)
    assert stored is not None
    assert sorted(outcomes) == ["ok", "stale"]
    assert len(stored.guesses) == 1
    assert stored.guesses[0] in {"slate", "trace"}
    assert stored.version == 1
    store.close()


def test_hint_and_guess_do_not_overwrite_each_other(tmp_path: Path) -> None:
    store = SessionStore(tmp_path / "sessions.sqlite3")
    session_id = _create_session(store)
    hint_live = game_service.open_game(store, session_id)
    guess_live = game_service.open_game(store, session_id)

    barrier = threading.Barrier(2)

    def hint():
        barrier.wait()
        return game_service.make_hint(store, hint_live)

    def guess():
        barrier.wait()
        return game_service.submit_guess(store, guess_live, "slate")

    hint_succeeded = True
    with ThreadPoolExecutor(max_workers=2) as pool:
        hint_future = pool.submit(hint)
        guess_future = pool.submit(guess)
        try:
            hint_future.result()
        except game_service.StaleStateError:
            # The guess won the race: the hint described the older board.
            hint_succeeded = False
        guess_future.result()

    stored = store.get(session_id)
    assert stored is not None
    # A hint the player never receives must not mark the game as assisted.
    assert stored.assisted is hint_succeeded
    assert stored.guesses == ("slate",)
    store.close()


def test_session_access_requires_the_signed_token(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    app = create_app(settings)
    with TestClient(app) as client:
        session_id = _create_session(app.state.store)

        assert client.get(f"/api/sessions/{session_id}").status_code == 404
        assert (
            client.get(
                f"/api/sessions/{session_id}",
                headers={"X-Session-Token": "x" * 43},
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/sessions/{session_id}/guesses",
                json={"guess": "slate"},
            ).status_code
            == 404
        )
        assert (
            client.get(
                f"/api/sessions/{session_id}",
                headers=_client(app, settings, session_id),
            ).status_code
            == 200
        )


def test_rate_limit_cannot_be_bypassed_by_rotating_client_id(tmp_path: Path) -> None:
    settings = _settings(tmp_path, rate_limit_enabled=True)
    app = create_app(settings)
    with TestClient(app) as client:
        statuses = [
            client.post(
                "/api/games",
                json={"config": "en_5_normal"},
                headers={"X-Client-Id": f"client-{index:08d}"},
            ).status_code
            for index in range(31)
        ]
    assert statuses.count(200) == 30
    assert statuses[-1] == 429


def test_session_creation_is_limited_per_client(tmp_path: Path) -> None:
    settings = _settings(tmp_path, max_sessions_per_client=2)
    app = create_app(settings)
    headers = {"X-Client-Id": "same-client-1234"}
    with TestClient(app) as client:
        first = client.post("/api/games", json={"config": "en_5_normal"}, headers=headers)
        second = client.post("/api/games", json={"config": "en_5_normal"}, headers=headers)
        third = client.post("/api/games", json={"config": "en_5_normal"}, headers=headers)
    assert first.status_code == 200
    assert second.status_code == 200
    assert third.status_code == 429
    assert third.json()["detail"]["code"] == "session_limit"


def test_session_creation_limit_uses_a_rolling_window(tmp_path: Path) -> None:
    store = SessionStore(tmp_path / "sessions.sqlite3")
    for _ in range(2):
        store.create(
            config_name="en_5_normal",
            answer="crane",
            client_id="same-client-1234",
        )
    assert store.count_for_client_since("same-client-1234") == 2

    store._connection.execute("UPDATE sessions SET created_at = '2020-01-01T00:00:00+00:00'")
    assert store.count_for_client_since("same-client-1234") == 0
    store.close()


def test_rate_limiter_memory_is_bounded() -> None:
    limiter = RateLimiter(max_keys=128)
    for index in range(2_000):
        limiter.allow(f"key-{index}", 1, 60)
    assert len(limiter._events) <= 128


def test_production_requires_a_long_stable_session_secret(tmp_path: Path) -> None:
    with pytest.raises(RuntimeError, match="WORDLE_SESSION_SECRET"):
        Settings(
            project_root=tmp_path,
            environment="production",
            session_secret=None,
        )
    with pytest.raises(ValueError, match="at least 32 bytes"):
        Settings(
            project_root=tmp_path,
            environment="production",
            session_secret=b"short",
        )


def test_development_file_secret_is_created_atomically(tmp_path: Path) -> None:
    first = Settings(project_root=tmp_path)
    second = Settings(project_root=tmp_path)
    assert first.session_secret == second.session_secret
    assert len(first.session_secret or b"") >= 32
    assert (tmp_path / "data" / "cache" / "session_secret").exists()


def test_corrupt_bc_checkpoint_is_not_advertised(tmp_path: Path, monkeypatch) -> None:
    checkpoint = tmp_path / "broken.pt"
    checkpoint.write_bytes(b"not a torch checkpoint")
    monkeypatch.setitem(ui_services.BC_CHECKPOINTS, "en_5_normal", str(checkpoint))
    ui_services.clear_runtime_cache()

    config = ui_services.get_config("en_5_normal")
    status = ui_services.checkpoint_status(config, default_project_root())
    assert status.available is False
    assert "corrupt" in (status.reason or "").lower()

    app = create_app(_settings(tmp_path))
    with TestClient(app) as client:
        inventory = client.get("/api/ai/solvers?config=en_5_normal")
        assert inventory.status_code == 200
        bc = {item["key"]: item for item in inventory.json()}["bc"]
        assert bc["available"] is False
        assert bc["reason"]

        solved = client.post(
            "/api/ai/solve",
            json={"config": "en_5_normal", "solver": "bc", "seed": 1},
        )
        assert solved.status_code == 400
        assert solved.json()["detail"]["code"] == "solver_unavailable"


def test_concurrent_matrix_requests_build_once(tmp_path: Path, monkeypatch) -> None:
    ui_services.clear_runtime_cache()
    _, config = build_small_config(tmp_path)
    calls = 0
    calls_lock = threading.Lock()

    def fake_load(cfg, **kwargs):
        nonlocal calls
        with calls_lock:
            calls += 1
        time.sleep(0.05)
        return ui_services.PatternMatrix.from_config(cfg)

    monkeypatch.setattr(ui_services, "load_or_build_matrix", fake_load)
    with ThreadPoolExecutor(max_workers=8) as pool:
        matrices = list(pool.map(lambda _: ui_services.get_matrix(config), range(8)))

    assert calls == 1
    assert all(matrix is matrices[0] for matrix in matrices)


def test_concurrent_cache_writes_leave_valid_files(tmp_path: Path) -> None:
    from wordle.cache import load_or_build_matrix

    _, config = build_small_config(tmp_path / "project")
    cache_dir = tmp_path / "cache"

    with ThreadPoolExecutor(max_workers=4) as pool:
        matrices = list(
            pool.map(lambda _: load_or_build_matrix(config, cache_dir=cache_dir), range(4))
        )

    assert all(
        matrix.content_fingerprint() == matrices[0].content_fingerprint() for matrix in matrices
    )
    assert list(cache_dir.glob("pattern_matrix_*.npy"))
    assert not list(cache_dir.glob(".pattern_matrix_*.tmp"))


def test_parallel_ai_requests_share_one_admission_limit(tmp_path: Path, monkeypatch) -> None:
    settings = _settings(tmp_path, max_concurrent_ai=1)
    app = create_app(settings)
    active = 0
    maximum = 0
    guard = threading.Lock()

    def fake_solve(config, matrix, solver_key, *, seed, root=None):
        nonlocal active, maximum
        with guard:
            active += 1
            maximum = max(maximum, active)
        time.sleep(0.08)
        with guard:
            active -= 1
        return AISolveOut(
            config=game_service.config_out(config),
            solver=solver_key,
            seed=seed,
            answer=config.answer_words[0],
            status="won",
            solved=True,
            attempts=1,
            duration_s=0.08,
            candidates_initial=1,
            steps=[],
        )

    monkeypatch.setattr(game_service, "solve_with_ai", fake_solve)

    async def run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            responses = await asyncio.gather(
                *[
                    client.post(
                        "/api/ai/solve",
                        json={"config": "en_5_normal", "solver": "b4", "seed": index},
                    )
                    for index in range(3)
                ]
            )
        return responses

    responses = asyncio.run(run())
    assert all(response.status_code == 200 for response in responses)
    assert maximum == 1


def test_readiness_reports_frontend_state(tmp_path: Path) -> None:
    settings = _settings(tmp_path)
    app = create_app(settings)
    with TestClient(app) as client:
        not_ready = client.get("/api/ready")
        assert not_ready.status_code == 503
        assert not_ready.json()["web_built"] is False

        (tmp_path / "dist").mkdir(parents=True, exist_ok=True)
        (tmp_path / "dist" / "index.html").write_text("<!doctype html>", encoding="utf-8")
        ready = client.get("/api/ready")
        assert ready.status_code == 200
        assert ready.json()["status"] == "ready"
        assert client.get("/api/health").json() == {"status": "ok"}


def test_settings_resolve_relative_paths_against_project_root(tmp_path: Path) -> None:
    settings = Settings(
        project_root=tmp_path,
        session_db=Path("custom") / "sessions.sqlite3",
        web_dist=Path("custom") / "dist",
        session_secret=SECRET,
    )
    assert settings.session_db == tmp_path / "custom" / "sessions.sqlite3"
    assert settings.web_dist == tmp_path / "custom" / "dist"


def test_sqlite_schema_migrates_old_database(tmp_path: Path) -> None:
    path = tmp_path / "old.sqlite3"
    import sqlite3

    connection = sqlite3.connect(path)
    connection.execute(
        """
        CREATE TABLE sessions (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            config_name TEXT NOT NULL,
            answer TEXT NOT NULL,
            guesses TEXT NOT NULL DEFAULT '[]',
            assisted INTEGER NOT NULL DEFAULT 0,
            client_id TEXT,
            daily_date TEXT,
            language TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        "INSERT INTO sessions VALUES ('old', 'infinite', 'en_5_normal', 'crane', '[]', 0, NULL, NULL, NULL, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00')"
    )
    connection.execute(
        "INSERT INTO sessions VALUES ('old-daily', 'daily', 'en_5_normal', 'slate', '[]', 0, NULL, '2026-01-01', 'en', '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00')"
    )
    connection.commit()
    connection.close()

    store = SessionStore(path)
    record = store.get("old")
    assert record is not None
    assert record.version == 0
    assert json.loads(json.dumps(record.guesses)) == []
    # Legacy Daily rows are disposable server state and are removed on migration.
    assert store.get("old-daily") is None
    assert store.count() == 1
    store.close()


def test_failed_hint_does_not_mark_the_game_assisted(tmp_path: Path, monkeypatch) -> None:
    store = SessionStore(tmp_path / "sessions.sqlite3")
    session_id = _create_session(store)
    live = game_service.open_game(store, session_id)

    def unavailable(*_args, **_kwargs):
        raise RuntimeError("BC is unavailable")

    monkeypatch.setattr(game_service, "hint_with_fallback", unavailable)
    with pytest.raises(RuntimeError):
        game_service.make_hint(store, live)

    stored = store.get(session_id)
    assert stored is not None
    assert stored.assisted is False
    store.close()


def test_hint_on_a_finished_game_does_not_mark_it_assisted(tmp_path: Path) -> None:
    store = SessionStore(tmp_path / "sessions.sqlite3")
    session_id = _create_session(store)
    live = game_service.open_game(store, session_id)
    answer = live.record.answer
    game_service.submit_guess(store, live, answer)

    finished = game_service.open_game(store, session_id)
    with pytest.raises(game_service.GameOverError):
        game_service.make_hint(store, finished)

    stored = store.get(session_id)
    assert stored is not None
    assert stored.assisted is False
    store.close()

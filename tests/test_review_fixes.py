"""Regression tests for the pull-request review findings (fix list items 1-12)."""

from __future__ import annotations

import asyncio
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request

from api import game_service
from api import main as api_main
from api.main import RateLimiter, _client_ip, _run_ai, create_app
from api.settings import Settings
from api.store import ClientSessionLimitError, SessionStore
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


def _request(headers: dict[str, str], client: str = "10.0.0.1", app=None) -> Request:
    return Request(
        {
            "app": app,
            "type": "http",
            "method": "GET",
            "path": "/",
            "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
            "client": (client, 1234),
        }
    )


# 1. X-Forwarded-For ---------------------------------------------------------


def test_forged_forwarded_for_cannot_change_the_rate_limit_address(tmp_path: Path) -> None:
    settings = _settings(tmp_path, trust_proxy=True)
    # The trusted proxy appended the real address (203.0.113.9) to the right.
    addresses = {
        _client_ip(_request({"X-Forwarded-For": f"198.51.100.{n}, 203.0.113.9"}), settings)
        for n in range(1, 30)
    }
    assert addresses == {"203.0.113.9"}


def test_forwarded_for_is_ignored_without_trust_proxy(tmp_path: Path) -> None:
    settings = _settings(tmp_path, trust_proxy=False)
    assert _client_ip(_request({"X-Forwarded-For": "198.51.100.7"}), settings) == "10.0.0.1"


def test_more_trusted_hops_pick_an_earlier_entry(tmp_path: Path) -> None:
    settings = _settings(tmp_path, trust_proxy=True, trusted_proxy_hops=2)
    header = {"X-Forwarded-For": "1.1.1.1, 203.0.113.9, 172.16.0.5"}
    assert _client_ip(_request(header), settings) == "203.0.113.9"


# 2. AI slot -------------------------------------------------------------------


def test_ai_slot_is_released_when_a_queued_job_times_out() -> None:
    async def scenario() -> int:
        from concurrent.futures import ThreadPoolExecutor as Pool

        loop = asyncio.get_running_loop()
        blocker = threading.Event()
        pool = Pool(max_workers=1)
        loop.set_default_executor(pool)
        # Occupy the only worker thread so the next job stays queued.
        busy = loop.run_in_executor(None, blocker.wait)
        semaphore = asyncio.Semaphore(1)
        request = SimpleNamespace(
            app=SimpleNamespace(state=SimpleNamespace(ai_semaphore=semaphore))
        )
        with pytest.raises(Exception) as caught:
            await _run_ai(request, lambda: "never", timeout=0.1)
        assert getattr(caught.value, "status_code", None) == 504
        blocker.set()
        await busy
        await asyncio.sleep(0.1)
        value = semaphore._value
        pool.shutdown(wait=True)
        return value

    assert asyncio.run(scenario()) == 1


def test_ai_slot_is_released_after_a_running_job_finishes() -> None:
    async def scenario() -> int:
        semaphore = asyncio.Semaphore(1)
        request = SimpleNamespace(
            app=SimpleNamespace(state=SimpleNamespace(ai_semaphore=semaphore))
        )
        assert await _run_ai(request, lambda: 7, timeout=5) == 7
        await asyncio.sleep(0.05)
        return semaphore._value

    assert asyncio.run(scenario()) == 1


# 3. BC solver lock -----------------------------------------------------------


def test_create_solver_for_bc_serialises_select_guess(monkeypatch) -> None:
    lock = threading.Lock()
    seen: list[bool] = []

    class Fake:
        last_entropy = 1.5

        def select_guess(self, state):
            seen.append(lock.locked())
            return "crane"

    monkeypatch.setattr(ui_services, "bc_solver", lambda config, root=None: (Fake(), lock))
    solver = ui_services.create_solver(SimpleNamespace(name="x"), None, "bc")
    assert solver.select_guess(None) == "crane"
    assert seen == [True]
    assert solver.last_entropy == 1.5


# 4. checkpoint status without loading ------------------------------------------


def test_unverified_checkpoint_is_not_reported_as_available() -> None:
    ui_services.clear_runtime_cache()
    config = ui_services.get_config("en_5_normal")
    before = ui_services.checkpoint_status(config, verify=False)
    assert before.available is False
    assert "not been verified" in (before.reason or "")
    summary = ui_services.bc_ready_summary()
    assert summary["available"] == 0
    assert summary["unverified"] >= 1

    verified = ui_services.checkpoint_status(config, verify=True)
    assert verified.available is True
    assert ui_services.checkpoint_status(config, verify=False).available is True
    ui_services.clear_runtime_cache()


# 5. no global lock while verifying ------------------------------------------------


def test_slow_verification_does_not_block_other_bc_calls(monkeypatch) -> None:
    ui_services.clear_runtime_cache()
    config = ui_services.get_config("en_5_normal")
    started = threading.Event()
    release = threading.Event()
    real = ui_services._validate_checkpoint

    def slow(*args, **kwargs):
        started.set()
        release.wait(10)
        return real(*args, **kwargs)

    monkeypatch.setattr(ui_services, "_validate_checkpoint", slow)
    worker = threading.Thread(target=lambda: ui_services.checkpoint_status(config, verify=True))
    worker.start()
    assert started.wait(10)
    began = time.monotonic()
    ui_services.bc_ready_summary()
    assert time.monotonic() - began < 2.0
    release.set()
    worker.join(30)
    ui_services.clear_runtime_cache()


# 6. missing file ----------------------------------------------------------------


def test_bc_solver_reports_a_vanished_checkpoint_as_unavailable(monkeypatch) -> None:
    class Gone:
        def stat(self):
            raise FileNotFoundError("gone")

    monkeypatch.setattr(
        ui_services, "_resolve_checkpoint", lambda config, root=None: ("m.pt", Gone())
    )
    monkeypatch.setattr(
        ui_services,
        "checkpoint_status",
        lambda config, root=None, verify=True: ui_services.CheckpointStatus(True, None, "m.pt"),
    )
    with pytest.raises(ui_services.BCUnavailableError):
        ui_services.bc_solver(SimpleNamespace(name="en_5_normal"))


# 7. stale hint -------------------------------------------------------------------


def test_hint_computed_on_an_older_board_is_rejected(tmp_path: Path, monkeypatch) -> None:
    store = SessionStore(tmp_path / "sessions.sqlite3")
    session_id = store.create(config_name="en_5_normal", answer="crane").id
    hint_live = game_service.open_game(store, session_id)

    def hint_while_another_tab_guesses(config, state, root=None):
        other = game_service.open_game(store, session_id)
        game_service.submit_guess(store, other, "slate")
        hint = SimpleNamespace(word="crane", entropy=None, n_candidates=1, n_legal=1)
        return SimpleNamespace(hint=hint, solver="bc", fallback_reason=None)

    monkeypatch.setattr(game_service, "hint_with_fallback", hint_while_another_tab_guesses)
    with pytest.raises(game_service.StaleStateError):
        game_service.make_hint(store, hint_live)
    stored = store.get(session_id)
    assert stored is not None
    assert stored.assisted is False
    store.close()


# 8. session cap is atomic ------------------------------------------------------


def test_parallel_session_creation_cannot_exceed_the_cap(tmp_path: Path) -> None:
    store = SessionStore(tmp_path / "sessions.sqlite3")
    cap = 5
    created = 0
    refused = 0
    lock = threading.Lock()
    barrier = threading.Barrier(20)

    def make():
        nonlocal created, refused
        barrier.wait()
        try:
            store.create(
                config_name="en_5_normal",
                answer="crane",
                client_id="client-one",
                max_for_client=cap,
            )
            with lock:
                created += 1
        except ClientSessionLimitError:
            with lock:
                refused += 1

    with ThreadPoolExecutor(max_workers=20) as pool:
        for future in [pool.submit(make) for _ in range(20)]:
            future.result()
    assert (created, refused) == (cap, 15)
    assert store.count_for_client_since("client-one") == cap
    store.close()


# 9. rate limiter -------------------------------------------------------------------


def test_pruning_never_drops_the_key_that_was_just_counted() -> None:
    limiter = RateLimiter(max_keys=4096)
    for n in range(255):
        assert limiter.allow(f"other-{n}", 1, 60)
    # This is the 256th operation, the one that triggers the periodic prune.
    assert limiter.allow("target", 1, 60) is True
    assert limiter.allow("target", 1, 60) is False


def test_full_limiter_does_not_scan_the_table_for_every_new_key(monkeypatch) -> None:
    limiter = RateLimiter(max_keys=128)
    for n in range(128):
        limiter.allow(f"k{n}", 5, 60)
    scans = 0
    real = limiter._prune

    def counting(now, window):
        nonlocal scans
        scans += 1
        real(now, window)

    monkeypatch.setattr(limiter, "_prune", counting)
    for n in range(100):
        limiter.allow(f"new{n}", 5, 60)
    assert scans <= 1
    assert len(limiter._events) <= 128


# 10. stale-state reply uses the configured project root -----------------------------


def test_stale_state_reply_reopens_the_game_with_the_project_root(
    tmp_path: Path, monkeypatch
) -> None:
    settings = _settings(tmp_path)
    app = create_app(settings)
    roots: list[object] = []
    real_open = game_service.open_game

    def recording_open(store, session_id, root=None):
        roots.append(root)
        return real_open(store, session_id, root)

    def stale(store, live, guess):
        raise game_service.StaleStateError(store.get(live.record.id))

    monkeypatch.setattr(api_main.game_service, "open_game", recording_open)
    monkeypatch.setattr(api_main.game_service, "submit_guess", stale)
    with TestClient(app) as client:
        headers = {"X-Client-Id": "client-12345678"}
        created = client.post("/api/games", json={"config": "en_5_normal"}, headers=headers)
        assert created.status_code == 200, created.text
        body = created.json()
        roots.clear()
        reply = client.post(
            f"/api/sessions/{body['session_id']}/guesses",
            json={"guess": "slate"},
            headers={**headers, "X-Session-Token": body["session_token"]},
        )
    assert reply.status_code == 409
    assert roots and all(root == settings.project_root for root in roots)


# 11. bare /api -------------------------------------------------------------------


def test_bare_api_path_is_a_json_404(tmp_path: Path) -> None:
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<html>app</html>")
    app = create_app(_settings(tmp_path))
    with TestClient(app) as client:
        for path in ("/api", "/api/"):
            reply = client.get(path)
            assert reply.status_code == 404, path
            assert reply.headers["content-type"].startswith("application/json"), path


# 12. generated session secret survives a redeploy ------------------------------------


def test_generated_secret_is_kept_in_the_configured_file(tmp_path: Path) -> None:
    secret_file = tmp_path / "volume" / "session_secret"
    values = {
        "project_root": default_project_root(),
        "session_db": tmp_path / "s.sqlite3",
        "web_dist": tmp_path / "dist",
        "environment": "development",
        "session_secret_file": secret_file,
    }
    first = Settings(**values)
    second = Settings(**values)
    assert secret_file.is_file()
    assert first.session_secret == second.session_secret


def test_dockerfile_keeps_the_secret_on_the_data_volume() -> None:
    dockerfile = (default_project_root() / "Dockerfile").read_text(encoding="utf-8")
    assert "WORDLE_SESSION_SECRET_FILE=/data/session_secret" in dockerfile


def test_assistant_session_hint_falls_back_to_b4_without_a_checkpoint(monkeypatch) -> None:
    config = ui_services.get_config("en_5_strict")
    matrix = ui_services.get_matrix(config)
    session = ui_services.AssistantSession(config, matrix)
    assert session.hint().word


def test_play_session_hint_carries_the_fallback_reason() -> None:
    config = ui_services.get_config("en_5_strict")
    session = ui_services.PlaySession(config, ui_services.get_matrix(config))
    hint = session.hint()
    assert hint.word
    assert hint.fallback_reason


def test_refused_ip_does_not_insert_client_counters(tmp_path: Path) -> None:
    # A flood of made-up client ids from one blocked address must not push
    # other clients' counters out of the bounded table.
    app = create_app(_settings(tmp_path, rate_limit_enabled=True))
    limiter = app.state.limiter
    dependency = api_main._rate_limit("probe", 2, 60)
    victim_headers = {"X-Client-Id": "victim-client-1"}
    dependency(_request(victim_headers, client="10.9.9.9", app=app))
    before = set(limiter._events)

    attacker = "10.1.1.1"
    for _ in range(2):
        dependency(_request({"X-Client-Id": "attacker-seed-00"}, client=attacker, app=app))
    refused = 0
    for n in range(50):
        try:
            dependency(_request({"X-Client-Id": f"made-up-{n:08d}"}, client=attacker, app=app))
        except Exception:
            refused += 1
    assert refused == 50
    assert before <= set(limiter._events)
    assert not any(key.startswith("probe:client:made-up") for key in limiter._events)

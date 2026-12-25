"""HTTP-level tests for the product API.

The tests exercise the real FastAPI application on top of the research core.
Sessions are inserted directly into the temporary SQLite store when a test
needs a known answer; every guess is still validated by :class:`WordleGame`,
so no rule is duplicated in the tests.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from api.settings import Settings
from api.store import SessionStore
from api.tokens import issue_session_token
from wordle.config import default_project_root
from wordle.game import WordleGame

CLIENT = {"X-Client-Id": "test-client-1234"}


def _auth(settings: Settings, session_id: str) -> dict[str, str]:
    return {"X-Session-Token": issue_session_token(settings.session_secret or b"", session_id)}


@pytest.fixture(scope="module")
def settings(tmp_path_factory: pytest.TempPathFactory) -> Settings:
    root = tmp_path_factory.mktemp("api")
    return Settings(
        project_root=default_project_root(),
        session_db=root / "sessions.sqlite3",
        web_dist=root / "dist",
        session_secret=b"test-secret-" * 4,
        rate_limit_enabled=False,
    )


@pytest.fixture(scope="module")
def app(settings: Settings):
    application = create_app(settings)
    with TestClient(application) as client:
        yield client


def _session(
    app: TestClient,
    config: str,
    answer: str,
    *,
    client_id: str | None = None,
) -> str:
    store: SessionStore = app.app.state.store
    record = store.create(
        config_name=config,
        answer=answer,
        client_id=client_id,
    )
    return record.id


def _guess(app: TestClient, session_id: str, word: str):
    settings: Settings = app.app.state.settings
    return app.post(
        f"/api/sessions/{session_id}/guesses",
        json={"guess": word},
        headers=_auth(settings, session_id),
    )


def test_catalog_exposes_all_product_configurations(app: TestClient) -> None:
    response = app.get("/api/catalog")
    assert response.status_code == 200
    payload = response.json()
    assert payload["errors"] == []
    assert "daily_languages" not in payload

    languages = {group["id"]: group for group in payload["languages"]}
    assert set(languages["en"]["lengths"]) >= {"4", "5", "6", "7"}
    modes = {config["mode"] for config in languages["en"]["lengths"]["5"]}
    assert modes == {"normal", "hard", "strict_candidate"}
    ru_modes = {config["mode"] for config in languages["ru"]["lengths"]["5"]}
    assert ru_modes == {"normal", "hard", "strict_candidate"}


def test_infinite_game_hides_answer_until_finished(app: TestClient) -> None:
    session_id = _session(app, "en_5_normal", "crane")

    state = app.get(
        f"/api/sessions/{session_id}", headers=_auth(app.app.state.settings, session_id)
    ).json()
    assert state["status"] == "in_progress"
    assert state["answer"] is None
    assert state["remaining_attempts"] == 6

    first = _guess(app, session_id, "slate")
    assert first.status_code == 200
    body = first.json()
    assert body["answer"] is None
    assert body["attempts_used"] == 1
    assert body["guesses"][0]["word"] == "slate"

    second = _guess(app, session_id, "crane")
    assert second.status_code == 200
    finished = second.json()
    assert finished["status"] == "won"
    assert finished["answer"] == "crane"
    assert finished["guesses"][1]["pattern"] == "22222"


def test_duplicate_letter_pattern_is_computed_by_the_core(app: TestClient) -> None:
    session_id = _session(app, "en_5_normal", "crane")
    response = _guess(app, session_id, "eerie")
    assert response.status_code == 200
    body = response.json()
    pattern = body["guesses"][0]["pattern"]
    # The first "e" is grey because the only remaining "e" is green at the end.
    assert pattern == "00102"
    turn = body["guesses"][0]
    assert turn["candidates_before"] > 0
    assert 0 < turn["candidates_after"] <= turn["candidates_before"]
    assert "candidates" not in turn
    assert "answer" not in turn


def test_candidate_counts_are_replayed_and_finish_at_the_answer(app: TestClient) -> None:
    session_id = _session(app, "en_5_normal", "crane")
    first = _guess(app, session_id, "slate")
    assert first.status_code == 200
    first_body = first.json()
    first_turn = first_body["guesses"][0]
    assert first_turn["candidates_before"] > 0
    assert 0 < first_turn["candidates_after"] <= first_turn["candidates_before"]
    assert first_body["assisted"] is False

    restored = app.get(
        f"/api/sessions/{session_id}", headers=_auth(app.app.state.settings, session_id)
    ).json()
    assert restored["guesses"] == first.json()["guesses"]

    won = _guess(app, session_id, "crane").json()
    winning_turn = won["guesses"][-1]
    assert won["status"] == "won"
    assert winning_turn["candidates_before"] >= 1
    assert winning_turn["candidates_after"] == 1
    assert won["answer"] == "crane"
    assert all("candidates" not in guess for guess in won["guesses"])


def test_game_over_rejects_further_guesses(app: TestClient) -> None:
    session_id = _session(app, "en_5_normal", "crane")
    assert _guess(app, session_id, "crane").status_code == 200
    response = _guess(app, session_id, "slate")
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "game_over"


def test_invalid_guess_errors(app: TestClient) -> None:
    session_id = _session(app, "en_5_normal", "crane")

    short = _guess(app, session_id, "abc")
    assert short.status_code == 422
    assert short.json()["detail"]["code"] == "invalid_word"

    unknown = _guess(app, session_id, "zzzzz")
    assert unknown.status_code == 422
    assert unknown.json()["detail"]["code"] == "not_in_dictionary"

    assert _guess(app, session_id, "slate").status_code == 200
    repeated = _guess(app, session_id, "slate")
    assert repeated.status_code == 422
    assert repeated.json()["detail"]["code"] == "repeated_guess"


def test_hard_mode_rejects_guess_that_ignores_feedback(app: TestClient) -> None:
    session_id = _session(app, "en_5_hard", "crane")
    assert _guess(app, session_id, "slate").status_code == 200
    response = _guess(app, session_id, "bumpy")
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "illegal_mode"


def test_strict_candidate_limits_guesses_to_candidates(app: TestClient) -> None:
    session_id = _session(app, "en_5_strict", "crane")
    assert _guess(app, session_id, "slate").status_code == 200
    response = _guess(app, session_id, "eagle")
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "illegal_mode"
    assert _guess(app, session_id, "crane").status_code == 200


def test_hint_marks_game_assisted_without_revealing_answer(app: TestClient) -> None:
    session_id = _session(app, "en_5_normal", "crane")
    response = app.post(
        f"/api/sessions/{session_id}/hint",
        headers=_auth(app.app.state.settings, session_id),
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["hint"]["assisted"] is True
    assert payload["hint"]["word"]
    assert payload["hint"]["candidates"] > 0
    assert payload["state"]["assisted"] is True
    assert payload["state"]["answer"] is None


def test_daily_mode_is_absent_from_the_api(app: TestClient) -> None:
    assert app.post("/api/daily", json={"language": "en"}, headers=CLIENT).status_code == 404
    assert app.get("/api/daily/history?language=en", headers=CLIENT).status_code == 404

    catalog = app.get("/api/catalog").json()
    assert "daily_languages" not in catalog
    overview = app.get("/api/lab/overview?config=en_5_normal").json()
    assert "daily_languages" not in overview

    session_id = _session(app, "en_5_normal", "crane")
    state = app.get(
        f"/api/sessions/{session_id}", headers=_auth(app.app.state.settings, session_id)
    ).json()
    assert "kind" not in state
    assert "daily_date" not in state


def test_solver_inventory_never_fakes_ppo(app: TestClient) -> None:
    response = app.get("/api/ai/solvers?config=en_5_normal")
    assert response.status_code == 200
    solvers = {item["key"]: item for item in response.json()}
    assert solvers["b4"]["available"] is True
    assert solvers["ppo"]["available"] is False
    assert solvers["ppo"]["reason"]


def test_ai_solve_returns_a_separate_demo_game(app: TestClient) -> None:
    before = app.app.state.store.count()
    response = app.post(
        "/api/ai/solve",
        json={"config": "en_5_normal", "solver": "b4", "seed": 7},
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["solver"] == "b4"
    assert payload["seed"] == 7
    assert payload["answer"]
    assert len(payload["steps"]) == payload["attempts"]
    assert payload["steps"][0]["guess"]
    # The demo never leaves a row in the player session store.
    assert app.app.state.store.count() == before


def test_bc_status_reports_the_deployed_primary_agent(app: TestClient) -> None:
    response = app.get("/api/ai/bc")
    assert response.status_code == 200
    payload = response.json()
    assert payload["primary"] == "bc"
    models = {model["config"]: model for model in payload["models"]}
    assert models["en_5_normal"]["available"] is True
    assert models["en_5_normal"]["checkpoint"].endswith("bc_model.pt")
    assert "en_5_strict" not in models


def test_hint_uses_the_bc_agent(app: TestClient) -> None:
    session_id = _session(app, "en_5_normal", "crane")
    response = app.post(
        f"/api/sessions/{session_id}/hint",
        headers=_auth(app.app.state.settings, session_id),
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["hint"]["solver"] == "bc"
    assert payload["hint"]["model_label"].startswith("BC")
    assert payload["hint"]["word"]


def test_hint_falls_back_to_b4_and_says_so_when_bc_is_unavailable(app: TestClient) -> None:
    session_id = _session(app, "en_5_strict", "crane")
    response = app.post(
        f"/api/sessions/{session_id}/hint",
        headers=_auth(app.app.state.settings, session_id),
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["hint"]["solver"] == "b4"
    assert payload["hint"]["model_label"].startswith("B4")
    assert payload["hint"]["fallback_reason"]
    assert payload["hint"]["word"]
    assert payload["state"]["assisted"] is True


def test_ai_solve_reports_bc_as_the_primary_agent(app: TestClient) -> None:
    response = app.post(
        "/api/ai/solve",
        json={"config": "en_5_normal", "solver": "bc", "seed": 11},
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["solver"] == "bc"
    assert payload["role"] == "primary"
    assert payload["model"] == "bc"
    assert payload["model_label"].startswith("BC")
    assert payload["answer"]
    assert 1 <= payload["attempts"] <= 6


def test_lab_analyze_uses_the_b4_backup_hint_and_says_so(app: TestClient) -> None:
    response = app.post(
        "/api/lab/analyze",
        json={
            "config": "en_5_strict",
            "guesses": [{"word": "crane", "signals": [0, 1, 0, 0, 0]}],
            "include_hint": True,
        },
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["hint"]["solver"] == "b4"
    assert payload["hint"]["fallback_reason"]
    assert payload["hint_unavailable_reason"] is None


def test_lab_analyze_filters_candidates(app: TestClient) -> None:
    response = app.post(
        "/api/lab/analyze",
        json={
            "config": "en_5_normal",
            "guesses": [{"word": "crane", "signals": [0, 1, 0, 0, 0]}],
            "include_hint": True,
        },
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["candidates_total"] > 0
    assert payload["candidates_total"] <= 2315
    assert payload["hint"]["word"]
    assert payload["records"][0]["pattern"] == "01000"


def test_unknown_session_and_config(app: TestClient) -> None:
    missing = app.get("/api/sessions/does-not-exist")
    assert missing.status_code == 404
    assert missing.json()["detail"]["code"] == "unknown_session"

    unknown = app.post("/api/games", json={"config": "nope_5_normal"}, headers=CLIENT)
    assert unknown.status_code == 404
    assert unknown.json()["detail"]["code"] == "unknown_config"


def test_security_headers_and_api_no_store(app: TestClient) -> None:
    response = app.get("/api/health")
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["Cache-Control"] == "no-store"


def test_answer_is_never_present_in_in_progress_payloads(app: TestClient) -> None:
    answer = "crane"
    session_id = _session(app, "en_5_normal", answer)
    headers = _auth(app.app.state.settings, session_id)
    payloads = [
        app.get(f"/api/sessions/{session_id}", headers=headers).text,
        _guess(app, session_id, "slate").text,
        app.post(f"/api/sessions/{session_id}/hint", headers=headers).text,
    ]
    for payload in payloads:
        assert '"answer":null' in payload
        assert f'"answer":"{answer}"' not in payload


def test_spa_returns_503_before_the_frontend_is_built(app: TestClient) -> None:
    response = app.get("/some/deep/link")
    assert response.status_code == 503
    assert response.json()["code"] == "web_not_built"


def test_wordle_game_replay_matches_api_patterns(app: TestClient) -> None:
    """A direct core replay produces the same pattern the API returns."""

    from ui.services import get_config, get_matrix

    config = get_config("en_5_normal")
    game = WordleGame(config, get_matrix(config))
    game.reset("crane")
    game.step("eagle")
    expected = game.state.records[0].pattern_str

    session_id = _session(app, "en_5_normal", "crane")
    response = _guess(app, session_id, "eagle")
    assert response.json()["guesses"][0]["pattern"] == expected


_MISSING_ANSWER_BOARD = [
    {"word": "crane", "signals": [1, 0, 0, 0, 0]},
    {"word": "sloth", "signals": [0, 0, 0, 0, 0]},
    {"word": "midge", "signals": [1, 1, 0, 0, 0]},
]


def test_lab_analyze_falls_back_to_the_full_guess_list(app: TestClient) -> None:
    """A board of a word missing from the answer list is analysed, not rejected."""
    response = app.post(
        "/api/lab/analyze",
        json={
            "config": "en_5_normal",
            "guesses": _MISSING_ANSWER_BOARD,
            "include_hint": True,
        },
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["extended_dictionary"] is True
    assert "zymic" in payload["candidates"]
    assert payload["candidates_total"] >= 1
    assert payload["hint"]["word"] in payload["candidates"]


def test_lab_analyze_keeps_the_error_for_a_board_no_word_fits(app: TestClient) -> None:
    response = app.post(
        "/api/lab/analyze",
        json={
            "config": "en_5_normal",
            "guesses": [
                {"word": "crane", "signals": [2, 2, 2, 2, 2]},
                {"word": "sloth", "signals": [2, 2, 2, 2, 2]},
            ],
            "include_hint": True,
        },
    )
    assert response.status_code == 422


def test_normal_board_does_not_use_the_fallback(app: TestClient) -> None:
    response = app.post(
        "/api/lab/analyze",
        json={
            "config": "en_5_normal",
            "guesses": [{"word": "crane", "signals": [0, 1, 0, 0, 0]}],
        },
    )
    assert response.json()["extended_dictionary"] is False


def test_assistant_board_matching_the_game_marks_it_assisted(
    app: TestClient, settings: Settings
) -> None:
    session_id = _session(app, "en_5_normal", "slate")
    assert _guess(app, session_id, "crane").status_code == 200
    board = [{"word": "crane", "signals": [0, 0, 2, 0, 2]}]
    headers = _auth(settings, session_id)

    other = app.post(
        "/api/lab/analyze",
        json={
            "config": "en_5_normal",
            "guesses": [{"word": "crane", "signals": [0, 1, 0, 0, 0]}],
            "session_id": session_id,
        },
        headers=headers,
    )
    assert other.json()["marked_game_assisted"] is False
    assert app.get(f"/api/sessions/{session_id}", headers=headers).json()["assisted"] is False

    forged = app.post(
        "/api/lab/analyze",
        json={"config": "en_5_normal", "guesses": board, "session_id": session_id},
        headers={"X-Session-Token": "wrong"},
    )
    assert forged.json()["marked_game_assisted"] is False

    match = app.post(
        "/api/lab/analyze",
        json={"config": "en_5_normal", "guesses": board, "session_id": session_id},
        headers=headers,
    )
    assert match.json()["marked_game_assisted"] is True
    assert app.get(f"/api/sessions/{session_id}", headers=headers).json()["assisted"] is True


def test_lab_analyze_counts_recent_official_answers_as_candidates(app: TestClient) -> None:
    """EMOJI is not in the bundled answers, but the assistant still finds it."""
    board = [
        {"word": "crane", "signals": [0, 0, 0, 0, 1]},
        {"word": "sloth", "signals": [0, 0, 2, 0, 0]},
        {"word": "midge", "signals": [1, 1, 0, 0, 1]},
    ]
    response = app.post(
        "/api/lab/analyze", json={"config": "en_5_normal", "guesses": board, "include_hint": True}
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["extended_dictionary"] is False
    assert payload["candidates"] == ["emoji"]
    assert payload["hint"]["word"] == "emoji"


def test_lab_analyze_adds_official_answers_to_the_bundled_ones(app: TestClient) -> None:
    board = [
        {"word": "crane", "signals": [0, 0, 0, 0, 1]},
        {"word": "sloth", "signals": [0, 0, 2, 0, 0]},
    ]
    response = app.post(
        "/api/lab/analyze", json={"config": "en_5_normal", "guesses": board, "include_hint": True}
    )
    payload = response.json()
    assert "emoji" in payload["candidates"]
    assert payload["candidates_total"] > 2

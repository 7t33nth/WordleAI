"""Tests for the framework-independent UI services and the Streamlit shell."""

from __future__ import annotations

from pathlib import Path

import pytest

from ui.services import (
    AssistantSession,
    PlaySession,
    available_solvers,
    get_config,
    get_matrix,
    load_catalog,
    run_ai_game,
)
from wordle.errors import IllegalGuessError, WordleAIError
from wordle.game import GameStatus
from wordle.patterns import decode_pattern


@pytest.fixture(scope="module")
def en5():
    config = get_config("en_5_normal")
    return config, get_matrix(config)


def test_catalog_exposes_validated_configs() -> None:
    catalog = load_catalog()
    assert "en" in catalog.languages()
    assert 5 in catalog.lengths("en")
    assert catalog.errors == ()
    modes = {config.mode for config in catalog.options("en", 5)}
    assert {"normal", "hard"} <= modes


def test_play_session_uses_core_validation(en5) -> None:
    config, matrix = en5
    session = PlaySession(
        config,
        matrix,
    )
    session.new_game(answer="crane")

    with pytest.raises(WordleAIError):
        session.submit("zzzzz")

    result = session.submit("crane")
    assert result.status is GameStatus.WON
    assert result.record.pattern_str == "2" * config.word_length


def test_assistant_filters_candidates_with_core_patterns(en5) -> None:
    config, matrix = en5
    session = AssistantSession(config, matrix)
    pattern = matrix.pattern_between("crane", "slate")
    signals = list(decode_pattern(pattern, config.word_length))

    record = session.add_feedback("crane", signals)
    assert record.candidates_after == len(session.candidate_words)
    assert record.candidates_after < config.n_answers
    for word in session.candidate_words:
        assert matrix.pattern_between("crane", word) == pattern

    hint = session.hint()
    assert hint.word in config.guess_words
    assert hint.n_candidates == record.candidates_after


def test_assistant_rejects_inconsistent_feedback(en5) -> None:
    config, matrix = en5
    session = AssistantSession(config, matrix)
    session.add_feedback("crane", [2, 2, 2, 2, 2])
    assert session.candidate_words == ("crane",)

    with pytest.raises(IllegalGuessError):
        session.add_feedback("slate", [2, 2, 2, 2, 2])


def test_ai_game_completes_with_b4(en5) -> None:
    config, matrix = en5
    result = run_ai_game(config, matrix, "crane", "b4")
    assert result.status is GameStatus.WON
    assert 1 <= len(result.steps) <= config.max_attempts
    assert result.steps[-1].guess == "crane"


def test_bc_is_offered_only_when_registered(en5) -> None:
    config, _ = en5
    assert "bc" in dict(available_solvers(config))

    unregistered = get_config("en_5_strict")
    assert "bc" not in dict(available_solvers(unregistered))


def test_cli_exposes_ui_command() -> None:
    from main import build_parser

    args = build_parser().parse_args(["ui", "--headless", "--port", "8599"])
    assert args.func.__name__ == "command_ui"
    assert args.port == 8599
    assert args.headless is True


def test_streamlit_app_pages_render_without_exceptions() -> None:
    pytest.importorskip("streamlit")
    from streamlit.testing.v1 import AppTest

    app_path = Path(__file__).resolve().parents[1] / "ui" / "app.py"
    app = AppTest.from_file(app_path, default_timeout=180)
    app.run()
    assert not app.exception
    for page in (
        "Помощник для внешней игры",
        "ИИ решает загаданное слово",
        "Отчёты",
    ):
        app.radio[0].set_value(page)
        app.run()
        assert not app.exception

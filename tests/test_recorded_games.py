"""Validate the static BC trajectories shipped with the web product."""

from __future__ import annotations

import json
from pathlib import Path

from wordle.patterns import compute_pattern, pattern_str

ROOT = Path(__file__).resolve().parents[1]
RECORDED_GAMES = ROOT / "web" / "src" / "data" / "recorded-games.json"


def _load_games() -> list[dict]:
    return json.loads(RECORDED_GAMES.read_text(encoding="utf-8"))


def test_recorded_games_are_real_bc_trajectories() -> None:
    games = _load_games()
    assert 10 <= len(games) <= 20
    assert len({game["seed"] for game in games}) == len(games)
    for game in games:
        assert game["solver"] == "bc"
        assert game["config"]["name"] == "en_5_normal"
        assert game["config"]["language"] == "en"
        assert game["config"]["word_length"] == 5
        assert game["status"] == "won"
        assert game["solved"] is True
        assert game["attempts"] == len(game["steps"])
        assert 1 <= game["attempts"] <= game["config"]["max_attempts"]
        assert game["steps"][-1]["guess"] == game["answer"]


def test_every_recorded_guess_matches_existing_pattern_evaluator() -> None:
    games = _load_games()
    repeated_letters_seen = False
    for game in games:
        answer = game["answer"]
        length = game["config"]["word_length"]
        steps = game["steps"]
        assert len(answer) == length
        for index, step in enumerate(steps):
            guess = step["guess"]
            assert len(guess) == length
            if len(set(guess)) < len(guess):
                repeated_letters_seen = True
            expected_code = compute_pattern(guess, answer)
            expected_pattern = pattern_str(expected_code, length)
            assert step["pattern"] == expected_pattern
            assert step["signals"] == [int(signal) for signal in expected_pattern]
            if index < len(steps) - 1:
                assert step["pattern"] != "2" * length
        # Once the answer was found, no further moves may be recorded.
        if game["status"] == "won":
            assert steps[-1]["pattern"] == "2" * length
            assert game["attempts"] == next(
                index + 1 for index, step in enumerate(steps) if step["pattern"] == "2" * length
            )
    assert repeated_letters_seen

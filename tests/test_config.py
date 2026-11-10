"""Tests for configuration and dictionary validation."""

from __future__ import annotations

import pytest
import yaml

from tests.conftest import build_small_config, write_word_file
from wordle.config import GameConfig, load_game_config
from wordle.dictionaries import words_sha256
from wordle.errors import ConfigError, DictionaryError


def test_real_config_loads(real_config):
    assert real_config.word_length == 5
    assert real_config.max_attempts == 6
    assert real_config.mode == "normal"
    assert real_config.n_answers == 2315
    assert real_config.n_guesses == 12972
    assert real_config.dictionary_fingerprint


def test_small_config_roundtrip(small_config):
    assert small_config.answers.word_length == 5
    assert small_config.n_answers == 8
    assert set(small_config.answer_words) <= set(small_config.guess_words)
    assert small_config.answers.role == "answer"
    assert small_config.guesses.role == "guess"


def test_answer_must_be_subset_of_guesses(tmp_path):
    answers = ("crane", "slate")
    guesses = ("crane", "trace", "aahed")
    data_dir = tmp_path / "data" / "en" / "v"
    answers_hash = write_word_file(data_dir / "answers_5.txt", answers)
    guesses_hash = write_word_file(data_dir / "guesses_5.txt", guesses)
    manifest = {
        "version": "v",
        "entries": {
            "5": {
                "answers_file": "answers_5.txt",
                "guesses_file": "guesses_5.txt",
                "answers_sha256": answers_hash,
                "guesses_sha256": guesses_hash,
            }
        },
    }
    (data_dir / "manifest.yaml").write_text(yaml.safe_dump(manifest), encoding="utf-8")
    (tmp_path / "configs" / "languages").mkdir(parents=True)
    (tmp_path / "configs" / "languages" / "en.yaml").write_text(
        yaml.safe_dump({"language_id": "en", "alphabet": "abcdefghijklmnopqrstuvwxyz"}),
        encoding="utf-8",
    )
    game = {
        "name": "bad",
        "language": "configs/languages/en.yaml",
        "word_length": 5,
        "max_attempts": 6,
        "mode": "normal",
        "manifest": "data/en/v/manifest.yaml",
    }
    game_path = tmp_path / "configs" / "games" / "bad.yaml"
    game_path.parent.mkdir(parents=True)
    game_path.write_text(yaml.safe_dump(game), encoding="utf-8")
    with pytest.raises(ConfigError, match="subset"):
        load_game_config(game_path, project_root=tmp_path)


def test_wrong_manifest_hash_is_rejected(tmp_path):
    game_path, _ = build_small_config(tmp_path)
    manifest_path = tmp_path / "data" / "en" / "test_v1" / "manifest.yaml"
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
    manifest["entries"]["5"]["answers_sha256"] = "0" * 64
    manifest_path.write_text(yaml.safe_dump(manifest), encoding="utf-8")
    with pytest.raises(ConfigError, match="hash mismatch"):
        load_game_config(game_path, project_root=tmp_path)


def test_duplicate_words_are_rejected(tmp_path):
    data_dir = tmp_path / "data" / "en" / "v"
    answers_hash = write_word_file(data_dir / "answers_5.txt", ("crane", "crane"))
    guesses_hash = write_word_file(data_dir / "guesses_5.txt", ("crane",))
    manifest = {
        "version": "v",
        "entries": {
            "5": {
                "answers_file": "answers_5.txt",
                "guesses_file": "guesses_5.txt",
                "answers_sha256": answers_hash,
                "guesses_sha256": guesses_hash,
            }
        },
    }
    (data_dir / "manifest.yaml").write_text(yaml.safe_dump(manifest), encoding="utf-8")
    with pytest.raises(DictionaryError, match="Duplicate"):
        from wordle.config import LanguageConfig
        from wordle.dictionaries import load_word_dictionary

        language = LanguageConfig(language_id="en", alphabet=tuple("abcdefghijklmnopqrstuvwxyz"))
        load_word_dictionary(
            data_dir / "answers_5.txt",
            language,
            role="answer",
            word_length=5,
            version="v",
        )


@pytest.mark.parametrize(
    "kwargs",
    [
        {"answer_prior": (0.5, 0.5)},
        {"mode": "unknown"},
        {"rule_set": "unknown"},
        {"max_attempts": 0},
    ],
)
def test_invalid_config_fields_are_rejected(tmp_path, kwargs):
    with pytest.raises(ConfigError):
        build_small_config(tmp_path, **kwargs)


@pytest.mark.parametrize(
    ("mode", "rule_set"),
    [
        ("normal", "hard_v1"),
        ("hard", "classic_v1"),
        ("strict_candidate", "classic_v1"),
    ],
)
def test_mode_and_rule_set_must_match(tmp_path, mode, rule_set):
    with pytest.raises(ConfigError, match="requires rule set"):
        build_small_config(tmp_path, mode=mode, rule_set=rule_set)


def test_wrong_length_word_is_rejected(tmp_path):
    answers = ("crane", "slat")
    guesses = ("crane", "slat")
    data_dir = tmp_path / "data" / "en" / "v"
    answers_hash = write_word_file(data_dir / "answers_5.txt", answers)
    guesses_hash = write_word_file(data_dir / "guesses_5.txt", guesses)
    manifest = {
        "version": "v",
        "entries": {
            "5": {
                "answers_file": "answers_5.txt",
                "guesses_file": "guesses_5.txt",
                "answers_sha256": answers_hash,
                "guesses_sha256": guesses_hash,
            }
        },
    }
    (data_dir / "manifest.yaml").write_text(yaml.safe_dump(manifest), encoding="utf-8")
    with pytest.raises(DictionaryError, match="length"):
        from wordle.config import LanguageConfig
        from wordle.dictionaries import load_word_dictionary

        language = LanguageConfig(language_id="en", alphabet=tuple("abcdefghijklmnopqrstuvwxyz"))
        load_word_dictionary(
            data_dir / "answers_5.txt",
            language,
            role="answer",
            word_length=5,
            version="v",
        )


def test_dictionary_indexing(small_config):
    first = small_config.answer_words[0]
    assert small_config.answers.index_of(first) == 0
    assert small_config.answers.word_at(0) == first
    assert first in small_config.answers
    with pytest.raises(DictionaryError):
        small_config.answers.index_of("zzzzz")


def test_hash_is_order_sensitive():
    assert words_sha256(["crane", "slate"]) != words_sha256(["slate", "crane"])


def test_game_config_is_frozen(small_config):
    from dataclasses import FrozenInstanceError

    assert isinstance(small_config, GameConfig)
    with pytest.raises(FrozenInstanceError):
        small_config.word_length = 6

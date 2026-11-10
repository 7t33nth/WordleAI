"""Tests for the Russian dataset, language policy and Cyrillic game pipeline."""

from __future__ import annotations

import hashlib
import re
from pathlib import Path

import numpy as np
import pytest
import yaml

from tests.conftest import write_word_file
from wordle.config import default_project_root, load_game_config
from wordle.errors import WordValidationError
from wordle.game import GameStatus, WordleGame
from wordle.modes import legal_action_mask
from wordle.normalize import normalize_text, normalize_word
from wordle.patterns import PatternMatrix

ROOT = Path(__file__).resolve().parents[1]
RU_DATA = ROOT / "data" / "ru" / "ru_5_v1"
RU_ALPHABET = "абвгдежзийклмнопрстуфхцчшщъыьэюя"
RU_WORD_RE = re.compile(r"^[а-я]{5}$")

SMALL_RU_ANSWERS = ("актер", "берег", "ветер", "город", "домик", "закон", "книга")
SMALL_RU_GUESSES = (
    *SMALL_RU_ANSWERS,
    "арбуз",
    "банан",
    "весна",
    "гроза",
    "доска",
    "зебра",
    "карта",
    "лампа",
    "музей",
    "носок",
    "парта",
    "сосна",
    "туман",
    "улица",
    "фрукт",
    "чашка",
    "шапка",
    "экран",
    "ягода",
)


def _read_words(name: str) -> list[str]:
    return [line for line in (RU_DATA / name).read_text(encoding="utf-8").splitlines() if line]


def _build_small_ru_config(root: Path, *, mode: str = "normal", rule_set: str = "classic_v1"):
    version = f"ru_test_{mode}_v1"
    data_dir = root / "data" / "ru" / version
    answers_hash = write_word_file(data_dir / "answers_5.txt", SMALL_RU_ANSWERS)
    guesses_hash = write_word_file(data_dir / "guesses_5.txt", SMALL_RU_GUESSES)
    manifest = {
        "dataset_id": f"test_ru_5_{mode}",
        "version": version,
        "language": "ru",
        "entries": {
            "5": {
                "answers_file": "answers_5.txt",
                "guesses_file": "guesses_5.txt",
                "answer_count": len(SMALL_RU_ANSWERS),
                "guess_count": len(SMALL_RU_GUESSES),
                "answers_sha256": answers_hash,
                "guesses_sha256": guesses_hash,
            }
        },
    }
    (data_dir / "manifest.yaml").write_text(
        yaml.safe_dump(manifest, sort_keys=False, allow_unicode=True), encoding="utf-8"
    )

    language_dir = root / "configs" / "languages"
    language_dir.mkdir(parents=True, exist_ok=True)
    (language_dir / "ru.yaml").write_text(
        yaml.safe_dump(
            {
                "language_id": "ru",
                "alphabet": RU_ALPHABET,
                "case_policy": "lower",
                "tokenizer": "grapheme",
                "letter_variants": {"ё": "е"},
            },
            sort_keys=False,
            allow_unicode=True,
        ),
        encoding="utf-8",
    )

    game_dir = root / "configs" / "games"
    game_dir.mkdir(parents=True, exist_ok=True)
    game_path = game_dir / f"ru_test_{mode}.yaml"
    game_path.write_text(
        yaml.safe_dump(
            {
                "name": f"ru_test_{mode}",
                "language": "configs/languages/ru.yaml",
                "word_length": 5,
                "max_attempts": 6,
                "mode": mode,
                "rule_set": rule_set,
                "allow_repeat_guesses": False,
                "dictionary_version": version,
                "manifest": f"data/ru/{version}/manifest.yaml",
                "answer_prior": None,
            },
            sort_keys=False,
            allow_unicode=True,
        ),
        encoding="utf-8",
    )
    return load_game_config(game_path, project_root=root)


@pytest.fixture(scope="module")
def ru_config():
    return load_game_config(default_project_root() / "configs" / "games" / "ru_5_normal.yaml")


def test_real_russian_config_and_manifest(ru_config):
    assert ru_config.language.language_id == "ru"
    assert "".join(ru_config.language.alphabet) == RU_ALPHABET
    assert "ё" not in ru_config.language.alphabet_set
    assert ru_config.language.variant_map["ё"] == "е"
    assert ru_config.word_length == 5
    assert ru_config.dataset_version == "ru_5_2026_v1"
    assert ru_config.n_answers == 500
    assert ru_config.n_guesses == 25647

    manifest = yaml.safe_load((RU_DATA / "manifest.yaml").read_text(encoding="utf-8"))
    assert manifest["spelling_policy"]["variant"] == "B"
    assert manifest["spelling_policy"]["alphabet_excludes"] == "ё"
    assert all(source["license"] == "MIT" for source in manifest["sources"])
    assert manifest["license"]["status"] == "permissive"

    entry = manifest["entries"]["5"]
    for file_key, hash_key, expected_count in (
        ("answers_file", "answers_sha256", 500),
        ("guesses_file", "guesses_sha256", 25647),
    ):
        path = RU_DATA / entry[file_key]
        assert hashlib.sha256(path.read_bytes()).hexdigest() == entry[hash_key]
        words = _read_words(entry[file_key])
        assert len(words) == expected_count
        assert len(words) == len(set(words))
        assert words == sorted(words)
        assert all(RU_WORD_RE.fullmatch(word) for word in words)
        assert all("ё" not in word for word in words)


def test_real_russian_answers_are_subset_of_guesses():
    answers = set(_read_words("answers_5.txt"))
    guesses = set(_read_words("guesses_5.txt"))
    assert answers
    assert not (answers - guesses)


def test_russian_normalization_and_alphabet_validation(ru_config):
    language = ru_config.language
    assert normalize_text("ЁЖИК", language) == "ежик"
    assert normalize_text("  АКТЁР  ", language) == "актер"
    assert normalize_word("АКТЁР", language, expected_length=5) == "актер"
    assert normalize_word("актер", language, expected_length=5) == "актер"

    with pytest.raises(WordValidationError, match="outside"):
        normalize_word("crane", language, expected_length=5)
    with pytest.raises(WordValidationError, match="length"):
        normalize_word("актер", language, expected_length=4)


def test_small_russian_game_uses_cyrillic_core(tmp_path):
    config = _build_small_ru_config(tmp_path)
    matrix = PatternMatrix.from_config(config)
    game = WordleGame(config, matrix)
    state = game.reset("актер")
    assert state.n_candidates == len(config.answers)

    # User input goes through the same normalization as the dictionaries.
    result = game.step("АКТЁР")
    assert result.status is GameStatus.WON
    assert result.record.pattern_str == "22222"
    assert result.record.word == "актер"


def test_small_russian_hard_mode_respects_revealed_letters(tmp_path):
    config = _build_small_ru_config(tmp_path, mode="hard", rule_set="hard_v1")
    matrix = PatternMatrix.from_config(config)
    game = WordleGame(config, matrix)
    game.reset("актер")
    # "берег" vs "актер": green е at position 3, yellow р at position 2.
    game.step("берег")
    state = game.state
    assert state.records[-1].pattern_str == "00120"

    mask = legal_action_mask(
        config,
        [(record.word, record.pattern) for record in state.records],
        np.arange(config.n_answers, dtype=np.int32),
        set(game.guesses),
    )
    allowed = {config.guess_words[int(index)] for index in np.flatnonzero(mask)}
    assert allowed
    assert "актер" in allowed
    assert all(word[3] == "е" for word in allowed)
    assert all("р" in word for word in allowed)
    assert all(word[2] != "р" for word in allowed)


def test_english_scorer_vocabulary_is_incompatible_with_russian(ru_config, tmp_path):
    pytest.importorskip("torch")

    from environment.action_scoring import CandidateScorer, ScorerConfig
    from environment.observations import FeatureTable
    from solvers.policy import CandidateScorerSolver
    from tests.conftest import build_small_config

    en_config = build_small_config(tmp_path)[1]
    en_table = FeatureTable(en_config)
    ru_table = FeatureTable(ru_config)
    assert en_table.vocabulary_size != ru_table.vocabulary_size
    assert en_table.observation_dim != ru_table.observation_dim

    scorer_config = ScorerConfig(
        observation_dim=en_table.observation_dim,
        relation_dim=en_table.relation_dim,
        vocabulary_size=en_table.vocabulary_size,
        word_length=en_table.word_length,
        max_word_length=None,
        hidden_size=16,
        embedding_size=8,
        conv_channels=8,
        relation_hidden_size=8,
        dropout=0.0,
    )
    model = CandidateScorer(scorer_config)
    with pytest.raises(ValueError, match=r"vocabulary|observation"):
        CandidateScorerSolver(ru_config, model, scorer_config, table=ru_table, device="cpu")


def test_hard_russian_config_is_valid():
    config = load_game_config(default_project_root() / "configs" / "games" / "ru_5_hard.yaml")
    assert config.mode == "hard"
    assert config.rule_set == "hard_v1"
    assert config.n_answers == 500

"""Shared pytest fixtures and small deterministic test configurations."""

from __future__ import annotations

from pathlib import Path

import pytest
import yaml

from wordle.config import GameConfig, load_game_config
from wordle.dictionaries import words_sha256
from wordle.patterns import PatternMatrix

SMALL_ANSWERS = ("allee", "crane", "eagle", "label", "llama", "slate", "speed", "trace")
SMALL_EXTRA_GUESSES = ("aahed", "aalii", "abaca", "abaci", "aback")


def write_word_file(path: Path, words: tuple[str, ...]) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = "\n".join(words) + "\n"
    path.write_text(text, encoding="utf-8", newline="\n")
    return words_sha256(list(words))


def build_small_config(
    root: Path,
    *,
    answers: tuple[str, ...] = SMALL_ANSWERS,
    guesses: tuple[str, ...] | None = None,
    max_attempts: int = 6,
    mode: str = "normal",
    rule_set: str = "classic_v1",
    allow_repeat_guesses: bool = False,
    answer_prior: tuple[float, ...] | None = None,
    version: str = "test_v1",
    word_length: int = 5,
) -> tuple[Path, GameConfig]:
    answers = tuple(answers)
    guesses = (
        tuple(guesses)
        if guesses is not None
        else tuple(sorted(set(answers) | set(SMALL_EXTRA_GUESSES)))
    )
    for word in (*answers, *(guesses or ())):
        if len(word) != word_length:
            raise ValueError(f"Test word {word!r} has length {len(word)}; expected {word_length}")
    data_dir = root / "data" / "en" / version
    answers_hash = write_word_file(data_dir / f"answers_{word_length}.txt", answers)
    guesses_hash = write_word_file(data_dir / f"guesses_{word_length}.txt", guesses)
    manifest = {
        "dataset_id": f"test_en_{word_length}",
        "version": version,
        "language": "en",
        "entries": {
            str(word_length): {
                "answers_file": f"answers_{word_length}.txt",
                "guesses_file": f"guesses_{word_length}.txt",
                "answer_count": len(answers),
                "guess_count": len(guesses),
                "answers_sha256": answers_hash,
                "guesses_sha256": guesses_hash,
            }
        },
    }
    (data_dir / "manifest.yaml").write_text(
        yaml.safe_dump(manifest, sort_keys=False), encoding="utf-8"
    )

    language_dir = root / "configs" / "languages"
    language_dir.mkdir(parents=True, exist_ok=True)
    (language_dir / "en.yaml").write_text(
        yaml.safe_dump(
            {
                "language_id": "en",
                "alphabet": "abcdefghijklmnopqrstuvwxyz",
                "case_policy": "lower",
                "tokenizer": "grapheme",
                "letter_variants": {},
            },
            sort_keys=False,
        ),
        encoding="utf-8",
    )

    game_dir = root / "configs" / "games"
    game_dir.mkdir(parents=True, exist_ok=True)
    game_data = {
        "name": f"test_{mode}_{word_length}",
        "language": "configs/languages/en.yaml",
        "word_length": word_length,
        "max_attempts": max_attempts,
        "mode": mode,
        "rule_set": rule_set,
        "allow_repeat_guesses": allow_repeat_guesses,
        "dictionary_version": version,
        "manifest": f"data/en/{version}/manifest.yaml",
        "answer_prior": list(answer_prior) if answer_prior is not None else None,
    }
    game_path = game_dir / f"game_{mode}_{word_length}.yaml"
    game_path.write_text(yaml.safe_dump(game_data, sort_keys=False), encoding="utf-8")
    config = load_game_config(game_path, project_root=root)
    return game_path, config


@pytest.fixture(scope="session")
def small_root(tmp_path_factory: pytest.TempPathFactory) -> Path:
    return tmp_path_factory.mktemp("wordle_small_project")


@pytest.fixture(scope="session")
def small_config(small_root: Path) -> GameConfig:
    _, config = build_small_config(small_root)
    return config


@pytest.fixture(scope="session")
def small_matrix(small_config: GameConfig) -> PatternMatrix:
    return PatternMatrix.from_config(small_config)


SMALL_ANSWERS_4 = ("able", "acid", "aged", "also", "area", "army")
SMALL_GUESSES_4 = (
    "aahs",
    "aals",
    "abas",
    "abbe",
    "abed",
    "abet",
    "able",
    "acid",
    "aged",
    "also",
    "area",
    "army",
)


@pytest.fixture(scope="session")
def small_config_4(small_root: Path) -> GameConfig:
    _, config = build_small_config(
        small_root,
        answers=SMALL_ANSWERS_4,
        guesses=SMALL_GUESSES_4,
        version="test_v1_l4",
        word_length=4,
    )
    return config


@pytest.fixture(scope="session")
def small_matrix_4(small_config_4: GameConfig) -> PatternMatrix:
    return PatternMatrix.from_config(small_config_4)


@pytest.fixture(scope="session")
def real_config():
    from wordle.config import default_project_root

    return load_game_config(default_project_root() / "configs" / "games" / "en_5_normal.yaml")

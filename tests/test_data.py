"""Tests for the prepared English dictionary and manifest.

These checks intentionally use only the standard library plus PyYAML so the
repository foundation is verifiable before the game-core stage is added.
"""

from __future__ import annotations

import hashlib
import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data" / "en" / "classic_2022_v1"
WORD_RE = re.compile(r"^[a-z]{5}$")


def _read_words(name: str) -> list[str]:
    return [line for line in (DATA_DIR / name).read_text(encoding="utf-8").splitlines() if line]


def test_classic_dictionary_counts_and_hashes():
    manifest = yaml.safe_load((DATA_DIR / "manifest.yaml").read_text(encoding="utf-8"))
    entry = manifest["entries"]["5"]
    assert entry["answer_count"] == 2315
    assert entry["guess_count"] == 12972
    assert manifest["version"] == "classic_2022_v1"

    for file_key, hash_key, expected_count in (
        ("answers_file", "answers_sha256", 2315),
        ("guesses_file", "guesses_sha256", 12972),
    ):
        path = DATA_DIR / entry[file_key]
        payload = path.read_bytes()
        assert hashlib.sha256(payload).hexdigest() == entry[hash_key]
        words = _read_words(entry[file_key])
        assert len(words) == expected_count


def test_dictionary_words_are_normalized_and_unique():
    for name in ("answers_5.txt", "guesses_5.txt"):
        words = _read_words(name)
        assert len(words) == len(set(words))
        assert all(WORD_RE.fullmatch(word) for word in words)
        assert words == sorted(words)


def test_answer_dictionary_is_subset_of_guess_dictionary():
    answers = set(_read_words("answers_5.txt"))
    guesses = set(_read_words("guesses_5.txt"))
    assert not (answers - guesses)


def test_manifest_documents_provenance_and_licensing():
    manifest = yaml.safe_load((DATA_DIR / "manifest.yaml").read_text(encoding="utf-8"))
    assert manifest["sources"]
    assert manifest["license"]["status"] == "unclear_upstream"
    assert "MIT" in manifest["license"]["note"]
    assert (ROOT / "data" / "README.md").exists()

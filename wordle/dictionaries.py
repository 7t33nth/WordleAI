"""Dictionary loading, validation and hashing."""

from __future__ import annotations

import hashlib
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Literal

from .errors import DictionaryError
from .normalize import normalize_word

if TYPE_CHECKING:  # pragma: no cover - typing only
    from .config import LanguageConfig

DictionaryRole = Literal["answer", "guess"]


def words_sha256(words: Iterable[str]) -> str:
    """Canonical SHA-256 of an ordered word list."""
    payload = "\n".join(words) + "\n"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class WordDictionary:
    """An ordered, validated word list with O(1) membership checks."""

    role: DictionaryRole
    language_id: str
    version: str
    word_length: int
    words: tuple[str, ...]
    sha256: str = ""
    source_path: str | None = None
    _index: dict[str, int] = field(default_factory=dict, init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        if not self.words:
            raise DictionaryError(f"{self.role} dictionary must not be empty")
        if len(set(self.words)) != len(self.words):
            raise DictionaryError(f"{self.role} dictionary contains duplicate words")
        index = {word: i for i, word in enumerate(self.words)}
        object.__setattr__(self, "_index", index)
        if not self.sha256:
            object.__setattr__(self, "sha256", words_sha256(self.words))

    def __len__(self) -> int:
        return len(self.words)

    def __contains__(self, word: object) -> bool:
        return word in self._index

    def __iter__(self):
        return iter(self.words)

    def index_of(self, word: str) -> int:
        try:
            return self._index[word]
        except KeyError as exc:
            raise DictionaryError(f"Word {word!r} is not in the {self.role} dictionary") from exc

    def word_at(self, index: int) -> str:
        return self.words[index]


def load_word_dictionary(
    path: str | Path,
    language: LanguageConfig,
    *,
    role: DictionaryRole,
    word_length: int,
    version: str,
) -> WordDictionary:
    """Load a text dictionary, normalizing and validating every word.

    The file format is one word per line in UTF-8. Blank lines are ignored.
    Comments are deliberately not supported: every non-empty line is data.
    """
    source = Path(path)
    if not source.exists():
        raise DictionaryError(f"Dictionary file not found: {source}")

    raw_lines = source.read_text(encoding="utf-8").splitlines()
    words: list[str] = []
    seen: set[str] = set()
    for line_number, raw in enumerate(raw_lines, start=1):
        if not raw.strip():
            continue
        try:
            word = normalize_word(
                raw,
                language,
                expected_length=word_length,
                context=f"{role} word at {source.name}:{line_number}",
            )
        except Exception as exc:
            raise DictionaryError(
                f"Invalid {role} word at {source.name}:{line_number}: {exc}"
            ) from exc
        if word in seen:
            raise DictionaryError(f"Duplicate {role} word {word!r} in {source}")
        seen.add(word)
        words.append(word)

    if not words:
        raise DictionaryError(f"Dictionary file is empty: {source}")

    return WordDictionary(
        role=role,
        language_id=language.language_id,
        version=version,
        word_length=word_length,
        words=tuple(words),
        sha256=words_sha256(words),
        source_path=str(source),
    )

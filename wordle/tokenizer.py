"""Alphabet-aware tokenization of words into game units."""

from __future__ import annotations

from typing import TYPE_CHECKING

import regex

from .errors import WordValidationError
from .normalize import normalize_text

if TYPE_CHECKING:  # pragma: no cover - typing only
    from .config import LanguageConfig

GRAPHEME_PATTERN = regex.compile(r"\X")
TOKENIZER_POLICIES = frozenset({"grapheme", "codepoint"})


def split_graphemes(text: str) -> tuple[str, ...]:
    """Split text into extended grapheme clusters (UAX #29)."""
    return tuple(GRAPHEME_PATTERN.findall(text))


def split_units(text: str, tokenizer: str = "grapheme") -> tuple[str, ...]:
    """Split already-normalized text according to a tokenizer policy."""
    if tokenizer == "grapheme":
        return split_graphemes(text)
    if tokenizer == "codepoint":
        return tuple(text)
    raise WordValidationError(f"Unknown tokenizer policy: {tokenizer!r}")


def tokenize(
    text: str,
    language: LanguageConfig,
    *,
    expected_length: int | None = None,
    context: str = "word",
) -> tuple[str, ...]:
    """Normalize ``text`` and validate it against the language alphabet.

    Raises:
        WordValidationError: if normalization yields unsupported units or the
            length does not match ``expected_length``.
    """
    normalized = normalize_text(text, language)
    units = split_units(normalized, language.tokenizer)
    if not units:
        raise WordValidationError(f"{context} is empty")

    alphabet = language.alphabet_set
    invalid = [unit for unit in units if unit not in alphabet]
    if invalid:
        raise WordValidationError(
            f"{context} {text!r} contains symbols outside the "
            f"{language.language_id!r} alphabet: {invalid!r}"
        )

    if expected_length is not None and len(units) != expected_length:
        raise WordValidationError(
            f"{context} {text!r} has length {len(units)}; expected {expected_length}"
        )
    return units

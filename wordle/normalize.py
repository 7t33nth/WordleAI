"""Unicode normalization and language-aware word normalization."""

from __future__ import annotations

import unicodedata
from collections.abc import Mapping
from typing import TYPE_CHECKING

from .errors import WordValidationError

if TYPE_CHECKING:  # pragma: no cover - typing only
    from .config import LanguageConfig

CASE_POLICIES = frozenset({"lower", "casefold", "none"})


def normalize_text(text: str, language: LanguageConfig) -> str:
    """Apply the language normalization pipeline to raw text.

    Order: NFC -> case policy -> letter variants -> NFC. Length is intentionally
    not checked here; use :func:`normalize_word` for game words.
    """
    normalized = unicodedata.normalize("NFC", text.strip())
    if language.case_policy == "lower":
        normalized = normalized.lower()
    elif language.case_policy == "casefold":
        normalized = normalized.casefold()
    elif language.case_policy == "none":
        pass
    else:  # defensive: LanguageConfig validates this too
        raise WordValidationError(f"Unknown case policy: {language.case_policy!r}")

    variants: Mapping[str, str] = language.variant_map
    if variants:
        table = {ord(source): target for source, target in variants.items()}
        normalized = normalized.translate(table)

    return unicodedata.normalize("NFC", normalized)


def normalize_word(
    text: str,
    language: LanguageConfig,
    *,
    expected_length: int | None = None,
    context: str = "word",
) -> str:
    """Normalize and validate a game word, returning its canonical form."""
    from .tokenizer import tokenize

    tokens = tokenize(text, language, expected_length=expected_length, context=context)
    word = "".join(tokens)
    if expected_length is not None and len(tokens) != expected_length:
        raise WordValidationError(
            f"{context} {text!r} has {len(tokens)} units after tokenization; "
            f"expected {expected_length}"
        )
    return word

"""Tests for Unicode normalization, tokenization and alphabet validation."""

from __future__ import annotations

import pytest

from wordle.config import LanguageConfig
from wordle.errors import ConfigError, WordValidationError
from wordle.normalize import normalize_text, normalize_word
from wordle.tokenizer import split_graphemes, split_units, tokenize

EN = LanguageConfig(language_id="en", alphabet=tuple("abcdefghijklmnopqrstuvwxyz"))


def test_normalize_strips_case_and_nfc():
    assert normalize_text("  CRANE  ", EN) == "crane"
    assert normalize_text("e\u0301", EN) == "é"
    assert normalize_text("E\u0301", EN) == "é"


def test_normalize_word_length_and_alphabet():
    assert normalize_word("CRANE", EN, expected_length=5) == "crane"
    with pytest.raises(WordValidationError, match="outside"):
        normalize_word("cran3", EN, expected_length=5)
    with pytest.raises(WordValidationError, match="length"):
        normalize_word("crane", EN, expected_length=4)
    with pytest.raises(WordValidationError, match="empty"):
        normalize_word("   ", EN)


def test_internal_whitespace_is_invalid():
    with pytest.raises(WordValidationError, match="outside"):
        normalize_word("cr ane", EN)


def test_grapheme_tokenization_of_combining_sequence():
    language = LanguageConfig(language_id="test", alphabet=("é", "a"))
    units = tokenize("e\u0301a", language, expected_length=2)
    assert units == ("é", "a")
    assert split_graphemes(normalize_text("e\u0301a", language)) == ("é", "a")


def test_casefold_policy_can_expand_units():
    with pytest.raises(ConfigError):
        LanguageConfig(language_id="de", alphabet=("s", "s"), case_policy="casefold")

    language = LanguageConfig(language_id="de", alphabet=("s",), case_policy="casefold")
    assert normalize_text("ß", language) == "ss"
    with pytest.raises(WordValidationError, match="length"):
        normalize_word("ß", language, expected_length=1)


def test_letter_variants_are_applied_before_validation():
    language = LanguageConfig(
        language_id="ru",
        alphabet=("е", "л", "к", "а"),
        letter_variants=(("ё", "е"),),
    )
    assert normalize_word("ЁЛКА", language, expected_length=4) == "елка"
    assert normalize_text("ё", language) == "е"


def test_unknown_tokenizer_and_case_policy_fail():
    with pytest.raises(ConfigError):
        LanguageConfig(language_id="x", alphabet=("a",), tokenizer="unknown")
    with pytest.raises(ConfigError):
        LanguageConfig(language_id="x", alphabet=("a",), case_policy="upper")


def test_split_units_codepoint_policy():
    assert split_units("abc", "codepoint") == ("a", "b", "c")
    with pytest.raises(WordValidationError):
        split_units("abc", "unknown")

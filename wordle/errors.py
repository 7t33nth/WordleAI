"""Project-specific exception hierarchy."""

from __future__ import annotations


class WordleAIError(Exception):
    """Base class for all project errors."""


class ConfigError(WordleAIError):
    """Invalid or inconsistent game configuration."""


class DictionaryError(WordleAIError):
    """Invalid dictionary data or manifest."""


class WordValidationError(WordleAIError):
    """A word does not satisfy normalization, alphabet or length rules."""


class IllegalGuessError(WordleAIError):
    """A guess is not allowed by the current configuration or game mode."""


class GameOverError(WordleAIError):
    """The game has already finished."""


class EmptyActionMaskError(WordleAIError):
    """No legal action is available in the current state."""


class CacheError(WordleAIError):
    """Pattern matrix cache is corrupted or inconsistent."""

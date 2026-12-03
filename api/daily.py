"""Server-side selection of the shared daily word.

The answer is derived from an HMAC over the language, the configuration, the
dictionary fingerprint and the UTC date.  The secret never reaches the client,
so the answer cannot be computed from public dictionaries and the date alone.
Including the fingerprint means that updating a dictionary starts a new daily
epoch instead of silently changing an already published word.
"""

from __future__ import annotations

import hashlib
import hmac
from datetime import date

from wordle.config import GameConfig

DAILY_SCHEMA_VERSION = "2"


def daily_answer(config: GameConfig, secret: bytes, day: date) -> str:
    message = (
        f"wordleai-daily|{DAILY_SCHEMA_VERSION}|{config.language.language_id}|"
        f"{config.word_length}|{config.name}|{config.dictionary_fingerprint}|"
        f"{config.n_answers}|{day.isoformat()}"
    ).encode()
    digest = hmac.new(secret, message, hashlib.sha256).digest()
    index = int.from_bytes(digest[:8], "big") % config.n_answers
    return config.answer_words[index]


def daily_config_name(language_id: str) -> str:
    return f"{language_id}_5_normal"

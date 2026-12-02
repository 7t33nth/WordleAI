"""Server-side selection of the shared daily word.

The answer is derived from an HMAC over the language and UTC date.  The secret
never reaches the client, so the answer cannot be computed from public
dictionaries and the date alone.  A deterministic derivation also means every
server instance agrees on today's word without a shared database.
"""

from __future__ import annotations

import hashlib
import hmac
from datetime import date

from wordle.config import GameConfig


def daily_answer(config: GameConfig, secret: bytes, day: date) -> str:
    message = (
        f"wordleai-daily|{config.language.language_id}|{config.word_length}|"
        f"{config.name}|{day.isoformat()}"
    ).encode()
    digest = hmac.new(secret, message, hashlib.sha256).digest()
    index = int.from_bytes(digest[:8], "big") % config.n_answers
    return config.answer_words[index]


def daily_config_name(language_id: str) -> str:
    return f"{language_id}_5_normal"

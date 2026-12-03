"""Opaque, signed access tokens for anonymous game sessions.

Knowing a session id alone must never be enough to read or mutate a game.  The
token is an HMAC of the session id under a server-only secret, so the server can
re-issue it deterministically (for example when a daily game is reopened) while
a client cannot forge it without the secret.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import re

SESSION_TOKEN_PATTERN = re.compile(r"^[A-Za-z0-9_-]{43}$")


def _digest(secret: bytes, session_id: str) -> bytes:
    message = f"wordleai-session-token|{session_id}".encode()
    return hmac.new(secret, message, hashlib.sha256).digest()


def issue_session_token(secret: bytes, session_id: str) -> str:
    """Return a stable URL-safe token for ``session_id``."""
    return base64.urlsafe_b64encode(_digest(secret, session_id)).rstrip(b"=").decode("ascii")


def verify_session_token(secret: bytes, session_id: str, token: str | None) -> bool:
    """Constant-time check of a client-supplied session token."""
    if not token or not SESSION_TOKEN_PATTERN.fullmatch(token):
        return False
    return hmac.compare_digest(issue_session_token(secret, session_id), token)

"""Runtime settings for the product API.

Everything is configured through environment variables so the same image can
run locally, in CI and on a small free hosting provider.  No secret is stored
in the repository: the daily-word secret comes from the environment or from a
generated file inside the ignored cache directory.
"""

from __future__ import annotations

import os
import secrets
from contextlib import suppress
from dataclasses import dataclass, field
from pathlib import Path

from wordle.config import default_project_root


def _env_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def _env_float(name: str, default: float) -> float:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def _read_or_create_secret(path: Path) -> tuple[bytes, str]:
    env_secret = os.getenv("WORDLE_DAILY_SECRET")
    if env_secret:
        return env_secret.encode("utf-8"), "environment"
    if path.exists():
        value = path.read_bytes().strip()
        if len(value) >= 32:
            return value, "generated-file"
    path.parent.mkdir(parents=True, exist_ok=True)
    value = secrets.token_hex(32).encode("ascii")
    path.write_bytes(value)
    # Best effort on POSIX; ignored on platforms without chmod semantics.
    with suppress(OSError):
        path.chmod(0o600)
    return value, "generated-file"


@dataclass(frozen=True)
class Settings:
    """Immutable API configuration."""

    project_root: Path = field(default_factory=default_project_root)
    session_db: Path | None = None
    web_dist: Path | None = None
    daily_secret: bytes | None = None
    daily_secret_source: str = "environment"
    cors_origins: tuple[str, ...] = ()
    max_benchmark_episodes: int = 20
    ai_timeout_seconds: float = 120.0
    session_ttl_days: int = 400
    rate_limit_enabled: bool = True
    max_sessions: int = 50_000

    def __post_init__(self) -> None:
        root = Path(self.project_root)
        object.__setattr__(self, "project_root", root)
        if self.session_db is None:
            object.__setattr__(self, "session_db", root / "data" / "cache" / "sessions.sqlite3")
        if self.web_dist is None:
            object.__setattr__(self, "web_dist", root / "web" / "dist")
        if self.daily_secret is None:
            secret, source = _read_or_create_secret(root / "data" / "cache" / "daily_secret")
            object.__setattr__(self, "daily_secret", secret)
            object.__setattr__(self, "daily_secret_source", source)
        object.__setattr__(self, "session_db", Path(self.session_db))
        object.__setattr__(self, "web_dist", Path(self.web_dist))
        object.__setattr__(self, "cors_origins", tuple(self.cors_origins))

    @classmethod
    def from_env(cls) -> Settings:
        origins = tuple(
            origin.strip()
            for origin in os.getenv("WORDLE_CORS_ORIGINS", "").split(",")
            if origin.strip()
        )
        session_db = os.getenv("WORDLE_SESSION_DB", "").strip()
        web_dist = os.getenv("WORDLE_WEB_DIST", "").strip()
        return cls(
            session_db=Path(session_db) if session_db else None,
            web_dist=Path(web_dist) if web_dist else None,
            cors_origins=origins,
            max_benchmark_episodes=max(1, min(50, _env_int("WORDLE_MAX_BENCHMARK_EPISODES", 20))),
            ai_timeout_seconds=max(5.0, _env_float("WORDLE_AI_TIMEOUT_SECONDS", 120.0)),
            session_ttl_days=max(1, _env_int("WORDLE_SESSION_TTL_DAYS", 400)),
            rate_limit_enabled=_env_bool("WORDLE_RATE_LIMIT", True),
            max_sessions=max(100, _env_int("WORDLE_MAX_SESSIONS", 50_000)),
        )

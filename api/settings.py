"""Runtime settings for the product API.

Everything is configured through environment variables so the same image can
run locally, in CI and on a small hosting provider.  No production secret is
stored in the repository: in production ``WORDLE_DAILY_SECRET`` is mandatory.
The file fallback exists only for local development and tests.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import time
from contextlib import suppress
from dataclasses import dataclass, field
from pathlib import Path

from wordle.config import default_project_root

DAILY_SECRET_MIN_BYTES = 32
SESSION_SECRET_MIN_BYTES = 32
_SESSION_SECRET_CONTEXT = b"wordleai-session-token-key"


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


def _validate_secret(value: bytes, name: str, minimum: int) -> bytes:
    if len(value) < minimum:
        raise ValueError(
            f"{name} must contain at least {minimum} bytes; got {len(value)}. "
            'Generate one with: python -c "import secrets; print(secrets.token_hex(32))"'
        )
    return value


def _read_existing_secret(path: Path) -> bytes | None:
    try:
        value = path.read_bytes().strip()
    except OSError:
        return None
    return value if len(value) >= DAILY_SECRET_MIN_BYTES else None


def _read_or_create_secret(path: Path) -> tuple[bytes, str]:
    """Read a development secret or create it atomically.

    The atomic ``O_EXCL`` creation means concurrent development workers agree
    on one value instead of racing and deriving different daily words.  In
    production this fallback is never used: :class:`Settings` requires the
    environment variable before it gets here.
    """
    existing = _read_existing_secret(path)
    if existing is not None:
        return existing, "generated-file"

    path.parent.mkdir(parents=True, exist_ok=True)
    value = secrets.token_hex(32).encode("ascii")
    for _ in range(100):
        try:
            descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            existing = _read_existing_secret(path)
            if existing is not None:
                return existing, "generated-file"
            # Another worker created the file but has not written it yet.
            time.sleep(0.01)
            continue
        try:
            os.write(descriptor, value)
            os.fsync(descriptor)
        except BaseException:
            with suppress(OSError):
                os.unlink(path)
            raise
        finally:
            os.close(descriptor)
        return value, "generated-file"

    raise RuntimeError(
        f"Could not create a stable daily secret at {path}. Set WORDLE_DAILY_SECRET explicitly."
    )


def _derive_session_secret(daily_secret: bytes) -> bytes:
    return hmac.new(daily_secret, _SESSION_SECRET_CONTEXT, hashlib.sha256).digest()


@dataclass(frozen=True)
class Settings:
    """Immutable API configuration."""

    project_root: Path = field(default_factory=default_project_root)
    session_db: Path | None = None
    web_dist: Path | None = None
    daily_secret: bytes | None = None
    daily_secret_source: str = "environment"
    session_secret: bytes | None = None
    environment: str = "development"
    cors_origins: tuple[str, ...] = ()
    max_benchmark_episodes: int = 20
    ai_timeout_seconds: float = 120.0
    session_ttl_days: int = 400
    rate_limit_enabled: bool = True
    max_sessions: int = 50_000
    max_sessions_per_client: int = 200
    max_concurrent_ai: int = 2
    matrix_cache_size: int = 4
    matrix_cache_max_bytes: int = 256 * 1024 * 1024
    rate_limit_max_keys: int = 4096
    trust_proxy: bool = False

    def __post_init__(self) -> None:
        root = Path(self.project_root).expanduser().resolve()
        object.__setattr__(self, "project_root", root)
        environment = self.environment.strip().lower() or "development"
        object.__setattr__(self, "environment", environment)

        if self.session_db is None:
            object.__setattr__(self, "session_db", root / "data" / "cache" / "sessions.sqlite3")
        else:
            object.__setattr__(self, "session_db", self._resolve(root, self.session_db))

        if self.web_dist is None:
            object.__setattr__(self, "web_dist", root / "web" / "dist")
        else:
            object.__setattr__(self, "web_dist", self._resolve(root, self.web_dist))

        if self.daily_secret is None:
            if environment == "production":
                raise RuntimeError(
                    "WORDLE_DAILY_SECRET is required in production. "
                    "Set a random value of at least 32 bytes and keep it stable "
                    "across restarts and instances."
                )
            secret, source = _read_or_create_secret(root / "data" / "cache" / "daily_secret")
            object.__setattr__(self, "daily_secret", secret)
            object.__setattr__(self, "daily_secret_source", source)
        else:
            object.__setattr__(
                self,
                "daily_secret",
                _validate_secret(
                    bytes(self.daily_secret), "WORDLE_DAILY_SECRET", DAILY_SECRET_MIN_BYTES
                ),
            )
            if self.daily_secret_source == "environment":
                object.__setattr__(self, "daily_secret_source", "provided")

        if self.session_secret is None:
            object.__setattr__(
                self, "session_secret", _derive_session_secret(self.daily_secret or b"")
            )
        else:
            object.__setattr__(
                self,
                "session_secret",
                _validate_secret(
                    bytes(self.session_secret), "WORDLE_SESSION_SECRET", SESSION_SECRET_MIN_BYTES
                ),
            )

        object.__setattr__(self, "cors_origins", tuple(self.cors_origins))
        object.__setattr__(self, "max_concurrent_ai", max(1, min(8, self.max_concurrent_ai)))
        object.__setattr__(self, "matrix_cache_size", max(1, min(16, self.matrix_cache_size)))
        object.__setattr__(
            self,
            "matrix_cache_max_bytes",
            max(32 * 1024 * 1024, self.matrix_cache_max_bytes),
        )
        object.__setattr__(self, "max_sessions_per_client", max(1, self.max_sessions_per_client))
        object.__setattr__(self, "rate_limit_max_keys", max(128, self.rate_limit_max_keys))

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @staticmethod
    def _resolve(root: Path, value: str | Path) -> Path:
        path = Path(value).expanduser()
        return path if path.is_absolute() else root / path

    @classmethod
    def from_env(cls) -> Settings:
        origins = tuple(
            origin.strip()
            for origin in os.getenv("WORDLE_CORS_ORIGINS", "").split(",")
            if origin.strip()
        )
        project_root_raw = os.getenv("WORDLE_PROJECT_ROOT", "").strip()
        project_root = Path(project_root_raw) if project_root_raw else default_project_root()

        environment = os.getenv("WORDLE_ENV", "").strip().lower()
        if not environment:
            environment = "production" if _env_bool("RENDER", False) else "development"

        daily_secret_raw = os.getenv("WORDLE_DAILY_SECRET", "")
        session_secret_raw = os.getenv("WORDLE_SESSION_SECRET", "")
        session_db = os.getenv("WORDLE_SESSION_DB", "").strip()
        web_dist = os.getenv("WORDLE_WEB_DIST", "").strip()

        return cls(
            project_root=project_root,
            session_db=Path(session_db) if session_db else None,
            web_dist=Path(web_dist) if web_dist else None,
            daily_secret=daily_secret_raw.encode("utf-8") if daily_secret_raw else None,
            daily_secret_source="environment" if daily_secret_raw else "generated-file",
            session_secret=session_secret_raw.encode("utf-8") if session_secret_raw else None,
            environment=environment,
            cors_origins=origins,
            max_benchmark_episodes=max(1, min(50, _env_int("WORDLE_MAX_BENCHMARK_EPISODES", 20))),
            ai_timeout_seconds=max(5.0, _env_float("WORDLE_AI_TIMEOUT_SECONDS", 120.0)),
            session_ttl_days=max(1, _env_int("WORDLE_SESSION_TTL_DAYS", 400)),
            rate_limit_enabled=_env_bool("WORDLE_RATE_LIMIT", True),
            max_sessions=max(100, _env_int("WORDLE_MAX_SESSIONS", 50_000)),
            max_sessions_per_client=max(1, _env_int("WORDLE_MAX_SESSIONS_PER_CLIENT", 200)),
            max_concurrent_ai=max(1, _env_int("WORDLE_MAX_CONCURRENT_AI", 2)),
            matrix_cache_size=max(1, _env_int("WORDLE_MATRIX_CACHE_SIZE", 4)),
            matrix_cache_max_bytes=max(
                32 * 1024 * 1024,
                _env_int("WORDLE_MATRIX_CACHE_MAX_BYTES", 256 * 1024 * 1024),
            ),
            rate_limit_max_keys=max(128, _env_int("WORDLE_RATE_LIMIT_MAX_KEYS", 4096)),
            trust_proxy=_env_bool("WORDLE_TRUST_PROXY", False),
        )

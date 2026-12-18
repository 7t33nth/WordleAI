"""SQLite persistence for server-authoritative game sessions.

Only the server keeps the answer.  A session stores the chosen answer and the
ordered list of guesses; the live :class:`wordle.game.WordleGame` is rebuilt by
replaying those guesses through the core, so no game rule is duplicated here.

Every mutation is guarded by an optimistic ``version`` column.  Two requests
that started from the same snapshot can therefore not silently overwrite each
other: the second writer gets no updated row and the API returns a conflict so
the client can resynchronise.

Sessions are intentionally ephemeral: the free hosting tier has no persistent
disk, so unfinished games may disappear after a restart or redeploy.  Completed
user statistics, history and the game streak live in the browser and never
depend on this database.
"""

from __future__ import annotations

import json
import secrets
import sqlite3
import threading
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

# ``kind`` is kept for compatibility with databases created by older releases.
# New sessions are always ordinary games; legacy "daily" rows are deleted during
# migration below.
SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'infinite',
    config_name TEXT NOT NULL,
    answer TEXT NOT NULL,
    guesses TEXT NOT NULL DEFAULT '[]',
    assisted INTEGER NOT NULL DEFAULT 0,
    ai_played INTEGER NOT NULL DEFAULT 0,
    client_id TEXT,
    version INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_updated
    ON sessions (updated_at);
CREATE INDEX IF NOT EXISTS sessions_client
    ON sessions (client_id);
"""


class ClientSessionLimitError(Exception):
    """A client already created too many sessions in the rolling window."""


@dataclass(frozen=True)
class StoredSession:
    id: str
    config_name: str
    answer: str
    guesses: tuple[str, ...]
    assisted: bool
    ai_played: bool
    client_id: str | None
    version: int
    created_at: str
    updated_at: str


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _row_to_session(row: sqlite3.Row) -> StoredSession:
    return StoredSession(
        id=str(row["id"]),
        config_name=str(row["config_name"]),
        answer=str(row["answer"]),
        guesses=tuple(json.loads(row["guesses"])),
        assisted=bool(row["assisted"]),
        ai_played=bool(row["ai_played"]),
        client_id=row["client_id"],
        version=int(row["version"]),
        created_at=str(row["created_at"]),
        updated_at=str(row["updated_at"]),
    )


class SessionStore:
    """Thread-safe session storage with a bounded session count."""

    def __init__(self, path: str | Path, *, max_sessions: int = 50_000) -> None:
        self.path = Path(path)
        self.max_sessions = max_sessions
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._connection = sqlite3.connect(
            self.path,
            check_same_thread=False,
            isolation_level=None,
            timeout=10.0,
        )
        self._connection.row_factory = sqlite3.Row
        with self._lock:
            self._connection.execute("PRAGMA journal_mode=WAL")
            self._connection.execute("PRAGMA foreign_keys=ON")
            self._connection.execute("PRAGMA busy_timeout=5000")
            self._connection.execute("PRAGMA synchronous=NORMAL")
            self._connection.executescript(SCHEMA)
            self._migrate()

    def _migrate(self) -> None:
        columns = {
            str(row["name"])
            for row in self._connection.execute("PRAGMA table_info(sessions)").fetchall()
        }
        if "version" not in columns:
            self._connection.execute(
                "ALTER TABLE sessions ADD COLUMN version INTEGER NOT NULL DEFAULT 0"
            )
        if "ai_played" not in columns:
            self._connection.execute(
                "ALTER TABLE sessions ADD COLUMN ai_played INTEGER NOT NULL DEFAULT 0"
            )
        if "kind" in columns:
            # Daily mode was removed.  Unfinished server sessions are disposable,
            # so stale Daily rows and their indexes can be dropped safely.
            self._connection.execute("DELETE FROM sessions WHERE kind = 'daily'")
        self._connection.execute("DROP INDEX IF EXISTS sessions_daily_unique")
        self._connection.execute("DROP INDEX IF EXISTS sessions_daily_lookup")

    def close(self) -> None:
        with self._lock:
            self._connection.close()

    def create(
        self,
        *,
        config_name: str,
        answer: str,
        client_id: str | None = None,
        max_for_client: int | None = None,
        window_hours: int = 24,
    ) -> StoredSession:
        """Create a session.

        When ``max_for_client`` is given, the per-client cap is checked and the
        row inserted under one lock, so a burst of parallel requests cannot go
        past the cap.
        """
        session_id = secrets.token_urlsafe(18)
        now = _now()
        with self._lock:
            if (
                max_for_client is not None
                and client_id is not None
                and self.count_for_client_since(client_id, hours=window_hours) >= max_for_client
            ):
                raise ClientSessionLimitError(client_id)
            self._connection.execute(
                """
                INSERT INTO sessions
                    (id, kind, config_name, answer, guesses, assisted, ai_played,
                      client_id, version, created_at, updated_at)
                VALUES (?, 'infinite', ?, ?, '[]', 0, 0, ?, 0, ?, ?)
                """,
                (session_id, config_name, answer, client_id, now, now),
            )
            self._enforce_limit()
        return StoredSession(
            id=session_id,
            config_name=config_name,
            answer=answer,
            guesses=(),
            assisted=False,
            ai_played=False,
            client_id=client_id,
            version=0,
            created_at=now,
            updated_at=now,
        )

    def get(self, session_id: str) -> StoredSession | None:
        with self._lock:
            row = self._connection.execute(
                "SELECT * FROM sessions WHERE id = ?", (session_id,)
            ).fetchone()
        return _row_to_session(row) if row is not None else None

    def save_guesses(
        self,
        session_id: str,
        *,
        guesses: tuple[str, ...],
        expected_version: int,
    ) -> StoredSession | None:
        """Persist a new guess list only if the caller saw the current version.

        ``None`` means either the session disappeared or another writer won the
        race; callers should re-read the row to distinguish the two cases.
        """
        with self._lock:
            cursor = self._connection.execute(
                """
                UPDATE sessions
                SET guesses = ?, version = version + 1, updated_at = ?
                WHERE id = ? AND version = ?
                """,
                (json.dumps(list(guesses)), _now(), session_id, expected_version),
            )
            if cursor.rowcount == 0:
                return None
            row = self._connection.execute(
                "SELECT * FROM sessions WHERE id = ?", (session_id,)
            ).fetchone()
        return _row_to_session(row) if row is not None else None

    def mark_assisted(
        self, session_id: str, *, expected_version: int | None = None
    ) -> StoredSession | None:
        """Set the assisted flag without touching guesses or the version.

        Hint requests must never overwrite a concurrent guess, so this update is
        deliberately independent from :meth:`save_guesses`.  With
        ``expected_version`` the flag is set only if the game has not moved on
        since the hint was computed; ``None`` then means missing or changed.
        """
        with self._lock:
            if expected_version is None:
                self._connection.execute(
                    "UPDATE sessions SET assisted = 1, updated_at = ? WHERE id = ?",
                    (_now(), session_id),
                )
            else:
                cursor = self._connection.execute(
                    "UPDATE sessions SET assisted = 1, updated_at = ? WHERE id = ? AND version = ?",
                    (_now(), session_id, expected_version),
                )
                if cursor.rowcount == 0:
                    return None
            row = self._connection.execute(
                "SELECT * FROM sessions WHERE id = ?", (session_id,)
            ).fetchone()
        return _row_to_session(row) if row is not None else None

    def mark_ai_played(self, session_id: str) -> StoredSession | None:
        """Set the ai_played flag without touching guesses or the version.

        This marks a game that was auto-completed by AI.
        """
        with self._lock:
            self._connection.execute(
                "UPDATE sessions SET ai_played = 1, updated_at = ? WHERE id = ?",
                (_now(), session_id),
            )
            row = self._connection.execute(
                "SELECT * FROM sessions WHERE id = ?", (session_id,)
            ).fetchone()
        return _row_to_session(row) if row is not None else None

    def count(self) -> int:
        with self._lock:
            row = self._connection.execute("SELECT COUNT(*) AS n FROM sessions").fetchone()
        return int(row["n"]) if row is not None else 0

    def count_for_client(self, client_id: str) -> int:
        with self._lock:
            row = self._connection.execute(
                "SELECT COUNT(*) AS n FROM sessions WHERE client_id = ?", (client_id,)
            ).fetchone()
        return int(row["n"]) if row is not None else 0

    def count_for_client_since(self, client_id: str, *, hours: int = 24) -> int:
        """Count sessions created by a client in a rolling window.

        A lifetime count would eventually block ordinary play, so abuse
        protection is applied to recent creation bursts while the global
        ``max_sessions`` limit continues to bound total storage.
        """
        cutoff = (datetime.now(UTC) - timedelta(hours=max(1, hours))).isoformat(timespec="seconds")
        with self._lock:
            row = self._connection.execute(
                "SELECT COUNT(*) AS n FROM sessions WHERE client_id = ? AND created_at >= ?",
                (client_id, cutoff),
            ).fetchone()
        return int(row["n"]) if row is not None else 0

    def purge_older_than(self, days: int) -> int:
        cutoff = (datetime.now(UTC) - timedelta(days=max(1, days))).isoformat(timespec="seconds")
        with self._lock:
            cursor = self._connection.execute(
                "DELETE FROM sessions WHERE updated_at < ?", (cutoff,)
            )
        return int(cursor.rowcount or 0)

    def _enforce_limit(self) -> None:
        with self._lock:
            row = self._connection.execute("SELECT COUNT(*) AS n FROM sessions").fetchone()
            count = int(row["n"]) if row is not None else 0
            excess = count - self.max_sessions
            if excess <= 0:
                return
            self._connection.execute(
                """
                DELETE FROM sessions WHERE id IN (
                    SELECT id FROM sessions ORDER BY updated_at ASC LIMIT ?
                )
                """,
                (excess,),
            )

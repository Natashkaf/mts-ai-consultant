
import os
import re
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

DB_PATH = os.getenv("DB_PATH", "data/app.db")
LEAD_STATUSES = {"NEW", "IN_PROGRESS", "COMPLETED"}


SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT 'Новый диалог',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_session
ON messages(session_id, id);

CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id),
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    company TEXT NOT NULL,
    summary TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'NEW'
        CHECK(status IN ('NEW', 'IN_PROGRESS', 'COMPLETED')),
    created_at TEXT NOT NULL
);
"""


class NotFoundError(ValueError):
    pass


class ConflictError(ValueError):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _cut(text: str, limit: int) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit].rstrip() + "…"


def normalize_phone(phone: str) -> str:
    raw = (phone or "").strip()
    digits = re.sub(r"\D", "", raw)

    if raw.startswith("+"):
        if len(digits) == 11 and digits.startswith("89"):
            digits = "7" + digits[1:]

        if 10 <= len(digits) <= 15:
            return "+" + digits

        raise ValueError("Некорректный телефон")

    if len(digits) == 11 and digits[0] in "78":
        return "+7" + digits[1:]

    if len(digits) == 10:
        return "+7" + digits

    raise ValueError("Некорректный телефон")


def build_summary(history: list[dict]) -> str:
    users = [m["content"] for m in history if m["role"] == "user"]
    bots = [m["content"] for m in history if m["role"] == "assistant"]

    if not users:
        return "Диалог без вопросов клиента."

    lines = [f"Запрос клиента: {_cut(users[0], 400)}"]

    if len(users) > 1:
        lines.append("Дальше спрашивал:")
        lines += [f"- {_cut(u, 200)}" for u in users[1:4]]

    if bots:
        lines.append(
            f"Последний ответ консультанта: {_cut(bots[-1], 400)}"
        )

    lines.append(f"Сообщений в диалоге: {len(history)}")
    return "\n".join(lines)


class Storage:
    def __init__(self, db_path: str = DB_PATH):
        self.db_path = db_path

        folder = os.path.dirname(db_path)
        if folder:
            os.makedirs(folder, exist_ok=True)

        with self._conn() as conn:
            conn.executescript(SCHEMA)

            # Миграция старой базы данных.
            columns = conn.execute(
                "PRAGMA table_info(sessions)"
            ).fetchall()

            if not any(column["name"] == "title" for column in columns):
                conn.execute("""
                    ALTER TABLE sessions
                    ADD COLUMN title TEXT NOT NULL DEFAULT 'Новый диалог'
                """)

            # Восстанавливаем названия существующих диалогов.
            conn.execute("""
                UPDATE sessions
                SET title = COALESCE(
                    (
                        SELECT CASE
                            WHEN LENGTH(TRIM(m.content)) > 50
                            THEN SUBSTR(TRIM(m.content), 1, 50) || '…'
                            ELSE TRIM(m.content)
                        END
                        FROM messages m
                        WHERE m.session_id = sessions.id
                          AND m.role = 'user'
                        ORDER BY m.id
                        LIMIT 1
                    ),
                    'Новый диалог'
                )
                WHERE title = 'Новый диалог'
            """)

            columns = conn.execute(
                "PRAGMA table_info(leads)"
            ).fetchall()

            if not any(column["name"] == "status" for column in columns):
                conn.execute("""
                    ALTER TABLE leads
                    ADD COLUMN status TEXT NOT NULL DEFAULT 'NEW'
                    CHECK(status IN ('NEW', 'IN_PROGRESS', 'COMPLETED'))
                """)

    @contextmanager
    def _conn(self):
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")

        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def create_session(self) -> str:
        session_id = uuid.uuid4().hex

        with self._conn() as conn:
            conn.execute(
                """
                INSERT INTO sessions (id, title, created_at)
                VALUES (?, ?, ?)
                """,
                (session_id, "Новый диалог", _now()),
            )

        return session_id

    def session_exists(self, session_id: str) -> bool:
        with self._conn() as conn:
            row = conn.execute(
                "SELECT 1 FROM sessions WHERE id = ?",
                (session_id,),
            ).fetchone()

        return row is not None

    def add_message(
        self,
        session_id: str,
        role: str,
        content: str
    ) -> None:
        with self._conn() as conn:
            session = conn.execute(
                "SELECT id FROM sessions WHERE id = ?",
                (session_id,),
            ).fetchone()

            if session is None:
                raise ValueError(f"Сессия не найдена: {session_id}")

            if role not in {"user", "assistant"}:
                raise ValueError("Некорректная роль сообщения")

            if role == "user":
                user_count = conn.execute(
                    """
                    SELECT COUNT(*) FROM messages
                    WHERE session_id = ? AND role = 'user'
                    """,
                    (session_id,),
                ).fetchone()[0]

                if user_count == 0:
                    title = _cut(content, 50) or "Новый диалог"

                    conn.execute(
                        "UPDATE sessions SET title = ? WHERE id = ?",
                        (title, session_id),
                    )

            conn.execute(
                """
                INSERT INTO messages (session_id, role, content, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (session_id, role, content, _now()),
            )

    def get_history(self, session_id: str) -> list[dict]:
        with self._conn() as conn:
            rows = conn.execute(
                """
                SELECT role, content, created_at
                FROM messages
                WHERE session_id = ?
                ORDER BY id
                """,
                (session_id,),
            ).fetchall()

        return [dict(r) for r in rows]

    def get_session_title(self, session_id: str) -> str:
        with self._conn() as conn:
            row = conn.execute(
                "SELECT title FROM sessions WHERE id = ?",
                (session_id,),
            ).fetchone()

        return row["title"] if row else "Новый диалог"

    def list_sessions(self) -> list[dict]:
        with self._conn() as conn:
            rows = conn.execute(
                """
                SELECT
                    s.id,
                    s.title,
                    s.created_at,
                    COUNT(m.id) AS message_count,
                    EXISTS(
                        SELECT 1 FROM leads l
                        WHERE l.session_id = s.id
                    ) AS has_lead
                FROM sessions s
                LEFT JOIN messages m ON m.session_id = s.id
                GROUP BY s.id
                ORDER BY s.created_at DESC
                """
            ).fetchall()

        return [dict(r) for r in rows]

    def validate_lead(
        self,
        session_id: str,
        full_name: str,
        phone: str,
        company: str,
    ) -> tuple[str, str, str]:
        if not self.session_exists(session_id):
            raise NotFoundError(f"Сессия не найдена: {session_id}")

        full_name = (full_name or "").strip()
        company = (company or "").strip()

        if len(full_name) < 2 or not company:
            raise ValueError("ФИО и компания обязательны")

        phone = normalize_phone(phone)

        if self.get_lead_by_session(session_id) is not None:
            raise ConflictError("Заявка для этой сессии уже есть")
        return full_name, phone, company

    def create_lead(
        self,
        session_id: str,
        full_name: str,
        phone: str,
        company: str,
        summary: str | None = None,
    ) -> int:
        full_name, phone, company = self.validate_lead(
            session_id, full_name, phone, company
        )

        summary = (
            (summary or "").strip()
            or build_summary(self.get_history(session_id))
        )

        try:
            with self._conn() as conn:
                cur = conn.execute(
                    """
                    INSERT INTO leads (
                        session_id, full_name, phone,
                        company, summary, created_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        session_id,
                        full_name,
                        phone,
                        company,
                        summary,
                        _now(),
                    ),
                )

                return cur.lastrowid

        except sqlite3.IntegrityError:
            raise ConflictError("Заявка для этой сессии уже есть")

    def get_lead(self, lead_id: int) -> dict | None:
        with self._conn() as conn:
            row = conn.execute(
                "SELECT * FROM leads WHERE id = ?",
                (lead_id,),
            ).fetchone()

        return dict(row) if row else None

    def get_lead_by_session(self, session_id: str) -> dict | None:
        with self._conn() as conn:
            row = conn.execute(
                "SELECT * FROM leads WHERE session_id = ?",
                (session_id,),
            ).fetchone()

        return dict(row) if row else None

    def list_leads(self) -> list[dict]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM leads ORDER BY id DESC"
            ).fetchall()

        return [dict(r) for r in rows]

    def update_lead_status(
        self,
        lead_id: int,
        status: str
    ) -> dict | None:
        if status not in LEAD_STATUSES:
            raise ValueError("Нет такого статуса")

        with self._conn() as conn:
            rows = conn.execute(
                "UPDATE leads SET status = ? WHERE id = ?",
                (status, lead_id),
            )

        if rows.rowcount == 0:
            return None

        return self.get_lead(lead_id)

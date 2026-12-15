import sqlite3
from pathlib import Path

from flask import current_app, g


def db():
    if "db" not in g:
        g.db = sqlite3.connect(current_app.config["DATABASE"], timeout=5)
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys=ON")
        g.db.execute("PRAGMA busy_timeout=5000")
        g.db.execute("PRAGMA journal_mode=WAL")
    return g.db


def migrate():
    conn = db()
    conn.execute(
        "CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY)"
    )
    for path in sorted(
        (Path(__file__).resolve().parents[2] / "migrations").glob("*.sql")
    ):
        if not conn.execute(
            "SELECT 1 FROM schema_migrations WHERE version=?", (path.name,)
        ).fetchone():
            conn.executescript(
                "BEGIN IMMEDIATE;\n"
                + path.read_text(encoding="utf-8-sig")
                + "\nINSERT INTO schema_migrations VALUES ('"
                + path.name
                + "'); COMMIT;"
            )

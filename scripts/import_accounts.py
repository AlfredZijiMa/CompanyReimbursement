"""Import a synthetic Markdown directory without changing existing credentials or grants."""

import argparse
import json
import secrets
import sqlite3
from contextlib import closing
from pathlib import Path

from werkzeug.security import generate_password_hash


def read_accounts(path):
    rows = []
    for line in Path(path).read_text(encoding="utf-8-sig").splitlines():
        cells = [cell.strip().strip("`") for cell in line.strip().strip("|").split("|")]
        if len(cells) == 5 and cells[1].isdigit():
            rows.append((cells[0], int(cells[1]), cells[2], cells[3], cells[4]))
    names = {r[0] for r in rows}
    if not rows or len(names) != len(rows) or len({r[1] for r in rows}) != len(rows):
        raise ValueError("Empty or duplicate account directory")
    if any(ref != "—" and ref not in names for r in rows for ref in r[3:]):
        raise ValueError("Unknown supervisor")
    return rows


def import_accounts(database, source, handover):
    """Create active accounts; write credentials only to an exclusive protected file."""
    rows = read_accounts(source)
    credentials = []
    with closing(sqlite3.connect(database)) as conn, conn:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("BEGIN IMMEDIATE")
        created = 0
        for name, employee_id, department, _, _ in rows:
            existing = conn.execute(
                "SELECT id FROM users WHERE username=?", (name,)
            ).fetchone()
            if not existing:
                password = secrets.token_urlsafe(24)
                conn.execute(
                    "INSERT INTO users(username,password_hash,department,active) VALUES (?,?,?,1)",
                    (name, generate_password_hash(password), department),
                )
                credentials.append({"username": name, "password": password})
                created += 1
            conn.execute(
                "UPDATE users SET employee_id=?,department=? WHERE username=?",
                (employee_id, department, name),
            )
            uid = conn.execute(
                "SELECT id FROM users WHERE username=?", (name,)
            ).fetchone()[0]
            conn.execute(
                "INSERT OR IGNORE INTO user_roles VALUES (?,'EMPLOYEE')", (uid,)
            )
        ids = dict(conn.execute("SELECT username,id FROM users"))
        for name, _, _, supervisor, co_supervisor in rows:
            conn.execute(
                "UPDATE users SET supervisor_id=?,co_supervisor_id=? WHERE username=?",
                (ids.get(supervisor), ids.get(co_supervisor), name),
            )
        conn.execute(
            "INSERT INTO audit_logs(actor_id,operation) VALUES (NULL,?)",
            (
                "OWNER_AUTHORIZED_DIRECTORY_IMPORT "
                + json.dumps(
                    {
                        "source": Path(source).name,
                        "accounts": len(rows),
                        "created": created,
                    }
                ),
            ),
        )
        if conn.execute("PRAGMA foreign_key_check").fetchall():
            raise ValueError("Foreign key check failed")
        with Path(handover).open("x", encoding="utf-8") as output:
            Path(handover).chmod(0o600)
            json.dump(credentials, output, indent=2)
    return {"accounts": len(rows), "created": created}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True)
    parser.add_argument("--source", required=True)
    parser.add_argument(
        "--handover", required=True, help="New file in an owner-only directory"
    )
    args = parser.parse_args()
    print(import_accounts(args.database, args.source, args.handover))

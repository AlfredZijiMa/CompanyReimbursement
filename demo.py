"""Create a fictional FACET workspace once, without opening existing data for seeding."""

import os
import secrets
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from dotenv import load_dotenv
from werkzeug.security import generate_password_hash

from backend import config, create_app
from backend.models import db
from backend.showcase import DemoSessions, create_examples

# Functional identities keep administration separate from submitting and paying.
DEPARTMENTS = {
    "requester": "Design",
    "head": "Design",
    "hr": "People",
    "arranger": "Operations",
    "accounting": "Finance",
    "director": "Executive",
    "cashier": "Finance",
    "treasury": "Finance",
    "studio": "Atelier",
    "admin": "Administration",
}


def populate(app, password, admin_password):
    ids = {}
    with app.app_context(), db():
        for name, department in DEPARTMENTS.items():
            secret = admin_password if name == "admin" else password
            uid = (
                db()
                .execute(
                    "INSERT INTO users(username,password_hash,department,employee_id) VALUES (?,?,?,?)",
                    (
                        "demo_" + name,
                        generate_password_hash(secret),
                        department,
                        9000 + len(ids),
                    ),
                )
                .lastrowid
            )
            ids[name] = uid
            roles = (
                ["HR_ADMIN", "ACCOUNTING_ADMIN", "DELETE_ANY_TICKET"]
                if name == "admin"
                else ["EMPLOYEE"]
            )
            if name == "accounting":
                roles.append("TICKET_REGISTER")
            db().executemany(
                "INSERT INTO user_roles VALUES (?,?)", [(uid, role) for role in roles]
            )
        db().execute(
            "UPDATE users SET supervisor_id=? WHERE id NOT IN (?,?)",
            (ids["head"], ids["head"], ids["admin"]),
        )

    api = DemoSessions(app, ids, password, admin_password)
    for kind, first, actors in [
        ("Others", "Department Head", []),
        ("Trip / Car", "HR", [ids["hr"]]),
        ("Commuting", "Arranger", []),
    ]:
        api.post(
            "admin",
            "/admin/policies",
            definition={
                first: actors,
                "Accounting": [ids["accounting"]],
                "Executive": [ids["director"]],
                "Final Accounting": [ids["accounting"]],
            },
            claim_type=kind,
        )
    for permission in ("ACCOUNTING", "SIGNATURE", "BATCH"):
        api.post(
            "admin", "/admin/grants", user_id=ids["accounting"], permission=permission
        )
    api.post(
        "admin",
        "/admin/threshold",
        amount="1000.00",
        expected_amount="1000.00",
        expected_grants=[],
        dispatchers={"PAYOUT_LOW": ids["cashier"], "PAYOUT_HIGH": ids["treasury"]},
    )
    create_examples(api)


def _write_secret(path: Path, value: str):
    with path.open("x", encoding="ascii") as file:
        os.chmod(path, 0o600)
        file.write(value)


def build_demo(directory: Path):
    config.check_local_path(directory)
    if any(directory.iterdir()):
        raise FileExistsError("Demo generation requires an empty directory.")
    database = directory / config.DATABASE_NAME
    password = secrets.token_urlsafe(18)
    admin_password = secrets.token_urlsafe(18)
    app = create_app(
        {
            "TESTING": True,
            "RUNTIME_LOGGING": False,
            "DATABASE": str(database),
            "ATTACHMENT_ROOT": str(directory / "attachments"),
        }
    )
    populate(app, password, admin_password)
    with closing(sqlite3.connect(database)) as connection:
        connection.execute(f"PRAGMA application_id = {config.APPLICATION_ID}")
        if connection.execute("PRAGMA foreign_key_check").fetchone():
            raise RuntimeError("Invalid references in the generated demo.")
        if connection.execute("PRAGMA integrity_check").fetchone() != ("ok",):
            raise RuntimeError("Database integrity check failed.")
    config.verify_database(directory)
    _write_secret(directory / "demo-password.txt", password)
    _write_secret(directory / "admin-password.txt", admin_password)
    # A new signing key ensures generator sessions are never valid on the service.
    _write_secret(directory / "session.key", secrets.token_hex(32))


def ensure_demo():
    directory = config.DEMO_DIR
    config.check_local_path(directory)
    if directory.exists():
        config.verify_database(directory)
        return
    load_dotenv(config.PROJECT_ROOT / ".env")
    if os.getenv("FACET_ENV") == "production":
        raise RuntimeError("Automatic demo setup is disabled in production.")
    print("Creating fictional FACET accounts, claims and receipts...", flush=True)
    directory.parent.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(dir=directory.parent) as temp:
        staging = Path(temp).resolve() / "facet"
        staging.mkdir(mode=0o700)
        build_demo(staging)
        staging.rename(directory)
    print(
        "Demo ready. Sign in as demo_requester with instance/facet/demo-password.txt.",
        flush=True,
    )


if __name__ == "__main__":
    ensure_demo()

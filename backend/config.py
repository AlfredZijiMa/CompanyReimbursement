"""Project-local FACET demo settings, independent of any operational database."""

import os
import secrets
from datetime import timedelta
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parents[1]
INSTANCE = PROJECT_ROOT / "instance"
DEMO_DIR = INSTANCE / "facet"
DATABASE_NAME = "reimbursement.db"
APPLICATION_ID = 0x46435231  # FCR1, distinct from FACET procurement


def check_local_path(path: Path) -> None:
    if path.resolve() != path or (path.is_file() and path.stat().st_nlink > 1):
        raise RuntimeError(f"Refusing linked storage at {path}")


def verify_database(directory: Path) -> None:
    database = directory / DATABASE_NAME
    for path in (
        directory,
        database,
        directory / "attachments",
        directory / "session.key",
    ):
        check_local_path(path)
    for suffix in ("-wal", "-shm", "-journal"):
        check_local_path(directory / (DATABASE_NAME + suffix))
    if not database.is_file():
        raise RuntimeError("Demo database missing. Run python demo.py first.")
    with database.open("rb") as stream:
        header = stream.read(72)
    if (
        header[:16] != b"SQLite format 3\0"
        or int.from_bytes(header[68:72], "big") != APPLICATION_ID
    ):
        raise RuntimeError(
            "Unrecognized database. FACET only opens its generated reimbursement demo."
        )


def configuration(overrides=None) -> dict:
    overrides = dict(overrides or {})
    testing = overrides.get("TESTING") is True
    if testing:
        if "DATABASE" not in overrides:
            raise ValueError("Tests require an isolated DATABASE path.")
        database = Path(overrides["DATABASE"])
        if database.resolve() == (DEMO_DIR / DATABASE_NAME).resolve():
            raise ValueError("Tests cannot use the live demo.")
        attachments = database.with_suffix(".attachments")
        secret = secrets.token_hex(32)
    else:
        if {"DATABASE", "ATTACHMENT_ROOT", "LOG_DIRECTORY"} & overrides.keys():
            raise ValueError("Alternate storage is only available to isolated tests.")
        load_dotenv(PROJECT_ROOT / ".env")
        verify_database(DEMO_DIR)
        database = DEMO_DIR / DATABASE_NAME
        attachments = DEMO_DIR / "attachments"
        secret = (
            os.getenv("FACET_SECRET_KEY")
            or (DEMO_DIR / "session.key").read_text("ascii").strip()
        )
        if len(secret) < 32:
            raise RuntimeError(
                "FACET requires a session secret of at least 32 characters."
            )
    return {
        "SECRET_KEY": secret,
        "DATABASE": str(database),
        "ATTACHMENT_ROOT": str(attachments),
        "SESSION_COOKIE_NAME": "facet_reimbursement_session",
        "SESSION_COOKIE_HTTPONLY": True,
        "SESSION_COOKIE_SAMESITE": "Lax",
        "SESSION_COOKIE_SECURE": not testing
        and os.getenv("FACET_COOKIE_SECURE", "false").lower() == "true",
        # A late response from a background poll must not undo sign-out.
        "SESSION_REFRESH_EACH_REQUEST": False,
        "PERMANENT_SESSION_LIFETIME": timedelta(hours=8),
        "MAX_CONTENT_LENGTH": 34 * 1024 * 1024,
        "FACET_RAG_MODE": os.getenv("FACET_RAG_MODE", "off"),
        **overrides,
    }

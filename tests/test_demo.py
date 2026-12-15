"""Verify first launch and isolation without touching the installed demo."""

import json
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest
from werkzeug.security import check_password_hash

import demo
from backend import config, create_app
from scripts.storage import backup


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    root = tmp_path.resolve()
    folder = root / "instance" / "facet"
    monkeypatch.setattr(config, "PROJECT_ROOT", root)
    monkeypatch.setattr(config, "DEMO_DIR", folder)
    for key in ("FACET_ENV", "FACET_SECRET_KEY", "FACET_COOKIE_SECURE"):
        monkeypatch.delenv(key, raising=False)
    return folder


def test_generated_workspace_is_complete_and_reusable(workspace, monkeypatch):
    unrelated = workspace.parent.parent / "unrelated.db"
    monkeypatch.setenv("DATABASE_URL", unrelated.as_uri())
    monkeypatch.setenv("REIMBURSEMENT_DATABASE", str(unrelated))
    demo.ensure_demo()
    database = workspace / config.DATABASE_NAME
    settings = config.configuration()
    assert Path(settings["DATABASE"]) == database
    assert Path(settings["ATTACHMENT_ROOT"]) == workspace / "attachments"
    assert not unrelated.exists()
    assert settings["SESSION_COOKIE_HTTPONLY"]
    assert settings["SESSION_COOKIE_NAME"] == "facet_reimbursement_session"
    assert not settings["SESSION_COOKIE_SECURE"]
    assert settings["PERMANENT_SESSION_LIFETIME"].total_seconds() == 28800
    assert settings["SECRET_KEY"] == (workspace / "session.key").read_text()
    monkeypatch.setenv("FACET_COOKIE_SECURE", "true")
    assert config.configuration()["SESSION_COOKIE_SECURE"]
    monkeypatch.setenv("FACET_SECRET_KEY", "too-short")
    with pytest.raises(RuntimeError, match="at least 32"):
        config.configuration()
    monkeypatch.delenv("FACET_SECRET_KEY")

    standard = (workspace / "demo-password.txt").read_text()
    privileged = (workspace / "admin-password.txt").read_text()
    assert standard != privileged and min(len(standard), len(privileged)) >= 20
    with closing(sqlite3.connect(database)) as connection:
        query = connection.execute
        assert query("PRAGMA application_id").fetchone() == (config.APPLICATION_ID,)
        assert query("PRAGMA integrity_check").fetchall() == [("ok",)]
        assert not query("PRAGMA foreign_key_check").fetchall()
        migrations = Path(__file__).resolve().parents[1] / "migrations"
        assert {row[0] for row in query("SELECT version FROM schema_migrations")} == {
            path.name for path in migrations.glob("*.sql")
        }
        accounts = dict(query("SELECT username,password_hash FROM users"))
        assert set(accounts) == {"demo_" + name for name in demo.DEPARTMENTS}
        assert check_password_hash(accounts["demo_requester"], standard)
        assert check_password_hash(accounts["demo_admin"], privileged)
        assert not check_password_hash(accounts["demo_admin"], standard)
        assert set(query("SELECT name FROM companies")) == {
            ("FACET",),
            ("FACET Atelier",),
        }
        assert dict(query("SELECT status,count(*) FROM tickets GROUP BY status")) == {
            "Draft": 1,
            "Returned": 1,
            "Pending approval": 6,
            "Awaiting payment": 2,
            "Payment in progress": 1,
            "Paid": 2,
        }
        assert {
            node
            for (node,) in query("SELECT node FROM review_tasks WHERE status='Pending'")
        } == {
            "HR",
            "Arranger",
            "Department Head",
            "Accounting",
            "Executive",
            "Final Accounting",
        }
        assert query("SELECT count(*) FROM attachments WHERE active=1").fetchone() == (
            13,
        )
        assert query("SELECT count(*) FROM batch_reports").fetchone()[0] > 0
        with connection:
            query(
                "UPDATE users SET department='Sample edits' WHERE username='demo_requester'"
            )

    demo.ensure_demo()
    with closing(sqlite3.connect(database)) as connection:
        assert connection.execute(
            "SELECT department FROM users WHERE username='demo_requester'"
        ).fetchone() == ("Sample edits",)
    assert (workspace / "demo-password.txt").read_text() == standard
    assert (workspace / "admin-password.txt").read_text() == privileged
    assert config.configuration()["SECRET_KEY"] == settings["SECRET_KEY"]

    # Storage tools should find exactly the files used by the running app.
    snapshot = backup(database, workspace.parent / "snapshot.db")
    manifest = json.loads(snapshot.with_suffix(".manifest.json").read_text())
    assert len(manifest) == 13
    for entry in manifest:
        assert (snapshot.with_suffix(".attachments") / entry["path"]).is_file()
    restored = backup(snapshot, workspace.parent / "restored.db")
    assert json.loads(restored.with_suffix(".manifest.json").read_text()) == manifest
    with pytest.raises(FileExistsError):
        demo.build_demo(workspace)
    with pytest.raises(ValueError, match="live demo"):
        create_app({"TESTING": True, "DATABASE": str(database)})


def test_unrelated_storage_is_preserved(workspace):
    workspace.mkdir(parents=True)
    database = workspace / config.DATABASE_NAME
    with closing(sqlite3.connect(database)) as connection:
        connection.execute("CREATE TABLE unrelated (id INTEGER PRIMARY KEY)")
    original = database.read_bytes()
    with pytest.raises(RuntimeError, match="Unrecognized database"):
        demo.ensure_demo()
    with pytest.raises(RuntimeError, match="Unrecognized database"):
        create_app()
    assert database.read_bytes() == original
    assert list(workspace.iterdir()) == [database]


def test_production_guard_and_storage_overrides(workspace, monkeypatch):
    monkeypatch.setenv("FACET_ENV", "production")
    with pytest.raises(RuntimeError, match="disabled"):
        demo.ensure_demo()
    assert not workspace.exists()
    for key in ("DATABASE", "ATTACHMENT_ROOT", "LOG_DIRECTORY"):
        with pytest.raises(ValueError, match="Alternate storage"):
            config.configuration({key: str(workspace / "other")})
    with pytest.raises(ValueError, match="isolated DATABASE"):
        config.configuration({"TESTING": True})


def test_failed_setup_leaves_no_partial_demo(workspace, monkeypatch):
    def interrupt(staging):
        (staging / "incomplete").write_bytes(b"sample")
        raise RuntimeError("Interrupted")

    monkeypatch.setattr(demo, "build_demo", interrupt)
    with pytest.raises(RuntimeError, match="Interrupted"):
        demo.ensure_demo()
    assert not workspace.exists()
    assert not list(workspace.parent.iterdir())


def test_linked_database_is_rejected(workspace):
    workspace.mkdir(parents=True)
    other = workspace.parent / "unrelated.db"
    other.write_bytes(b"sample")
    (workspace / config.DATABASE_NAME).hardlink_to(other)
    with pytest.raises(RuntimeError, match="linked storage"):
        demo.ensure_demo()
    assert other.read_bytes() == b"sample"


def test_private_files_have_no_web_routes(tmp_path):
    app = create_app(
        {
            "TESTING": True,
            "DATABASE": str(tmp_path / "tests.db"),
            "RUNTIME_LOGGING": False,
        }
    )
    client = app.test_client()
    for name in (
        "demo-password.txt",
        "admin-password.txt",
        "session.key",
        config.DATABASE_NAME,
    ):
        assert client.get("/instance/facet/" + name).status_code == 404
    assert client.get("/instance/logs/backend.log").status_code == 404
    assert client.get("/api/v1/health").json["status"] == "ok"


@pytest.mark.parametrize("suffix", [".manifest.json", ".attachments"])
def test_backup_preserves_existing_companions(tmp_path, suffix):
    database = tmp_path / "original.db"
    database.touch()
    target = tmp_path / "copy.db"
    existing = target.with_suffix(suffix)
    existing.write_bytes(b"keep this file")
    with pytest.raises(ValueError, match="companion"):
        backup(database, target)
    assert existing.read_bytes() == b"keep this file"
    assert not target.exists()

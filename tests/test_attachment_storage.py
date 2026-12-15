import hashlib
import json
import sqlite3
from pathlib import Path

import pytest
from samples import draft, image_bytes

from backend.attachment_storage import resolve_file
from backend.models import db
from scripts.storage import backup, externalize


def test_duplicate_bytes_share_storage_across_tickets_and_independent_backups(
    system, tmp_path
):
    from samples import post

    app, clients = system
    owner = clients["employee"]
    tickets = [draft(owner), draft(clients["outsider"])]
    with app.app_context():
        paths = [
            row[0]
            for row in db().execute("SELECT storage_path FROM attachments ORDER BY id")
        ]
    root = Path(app.config["ATTACHMENT_ROOT"])
    first, second = [root / p for p in paths]
    assert first != second and first.samefile(second)
    other_file = (
        f"/tickets/{tickets[1]['id']}/files/{tickets[1]['attachments'][0]['id']}"
    )
    assert owner.get("/api/v1" + other_file).status_code == 404
    snapshot = backup(app.config["DATABASE"], tmp_path / "copy.db")
    restored = backup(snapshot, tmp_path / "restore.db")
    for dbpath in (snapshot, restored):
        a, b = [dbpath.with_suffix(".attachments") / p for p in paths]
        assert a.samefile(b) and not a.samefile(first)
    t = tickets[0]
    assert (
        post(
            owner,
            f"/tickets/{t['id']}/files/{t['attachments'][0]['id']}",
            {"revision": t["revision"], "remove": True},
        ).status_code
        == 200
    )
    assert (
        not first.exists()
        and clients["outsider"].get("/api/v1" + other_file).data == image_bytes()
    )


def test_legacy_blob_checksum_blocks_corrupt_download(system):
    app, clients = system
    t = draft(clients["employee"])
    aid = t["attachments"][0]["id"]
    with app.app_context(), db():
        db().execute(
            "UPDATE attachments SET storage_path=NULL, content=? WHERE id=?",
            (bytes(len(image_bytes())), aid),
        )
    assert (
        clients["employee"].get(f"/api/v1/tickets/{t['id']}/files/{aid}").status_code
        == 503
    )


def test_file_access_integrity_and_containment(system):
    app, clients = system
    ticket = draft(clients["employee"])
    aid = ticket["attachments"][0]["id"]
    url = f"/api/v1/tickets/{ticket['id']}/files/{aid}"
    assert clients["employee"].get(url).data == image_bytes()
    assert clients["outsider"].get(url).status_code == 404
    with app.app_context():
        row = db().execute("SELECT * FROM attachments WHERE id=?", (aid,)).fetchone()
        assert row["content"] == b"" and row["storage_path"]
        path = resolve_file(app.config["ATTACHMENT_ROOT"], row["storage_path"])
        path.write_bytes(b"changed by administrator")
    assert clients["employee"].get(url).status_code == 503
    with pytest.raises(ValueError):
        resolve_file(app.config["ATTACHMENT_ROOT"], "../outside.pdf")


def test_deployment_attachment_root_and_paired_backup(tmp_path, monkeypatch, request):
    root = tmp_path / "persistent-files"
    app, clients = request.getfixturevalue("system")
    monkeypatch.setitem(app.config, "ATTACHMENT_ROOT", str(root))
    ticket = draft(clients["employee"])
    attachment_id = ticket["attachments"][0]["id"]
    with app.app_context():
        relative, content = (
            db()
            .execute(
                "SELECT storage_path,content FROM attachments WHERE id=?",
                (attachment_id,),
            )
            .fetchone()
        )
    assert content == b""
    assert resolve_file(root, relative).read_bytes() == image_bytes()
    snapshot = backup(
        app.config["DATABASE"], tmp_path / "backup" / "snapshot.sqlite3", root
    )
    manifest = json.loads(
        snapshot.with_suffix(".manifest.json").read_text(encoding="utf-8")
    )
    assert manifest == [
        {
            "id": attachment_id,
            "path": relative,
            "size": len(image_bytes()),
            "sha256": hashlib.sha256(image_bytes()).hexdigest(),
        }
    ]
    restored = backup(snapshot, tmp_path / "restore" / "restored.sqlite3")
    assert (
        resolve_file(restored.with_suffix(".attachments"), relative).read_bytes()
        == image_bytes()
    )


def test_legacy_migration_and_restore(system, tmp_path):
    app, clients = system
    ticket = draft(clients["employee"])
    aid = ticket["attachments"][0]["id"]
    with app.app_context(), db():
        db().execute(
            "UPDATE attachments SET storage_path=NULL,content=? WHERE id=?",
            (image_bytes(), aid),
        )
    original = backup(app.config["DATABASE"], tmp_path / "before.db")
    assert externalize(original) == 1
    assert externalize(original) == 0
    with sqlite3.connect(original) as conn:
        relative, raw = conn.execute(
            "SELECT storage_path,content FROM attachments"
        ).fetchone()
        assert raw == b""
        assert (
            original.with_suffix(".attachments") / relative
        ).read_bytes() == image_bytes()
    restored = backup(original, tmp_path / "restored.db")
    assert (
        restored.with_suffix(".attachments") / relative
    ).read_bytes() == image_bytes()


def test_failed_export_keeps_blob(system, tmp_path, monkeypatch):
    app, clients = system
    draft(clients["employee"])
    with app.app_context(), db():
        db().execute(
            "UPDATE attachments SET storage_path=NULL,content=?", (image_bytes(),)
        )

    def disk_full(*args):
        raise OSError("disk full")

    monkeypatch.setattr("scripts.storage.store_file", disk_full)
    with pytest.raises(OSError):
        externalize(app.config["DATABASE"])
    with sqlite3.connect(app.config["DATABASE"]) as conn:
        assert conn.execute(
            "SELECT content,storage_path FROM attachments"
        ).fetchone() == (image_bytes(), None)


def test_interrupted_draft_removal_recovers_only_the_requested_path(
    system, tmp_path, monkeypatch
):
    from samples import attachment, get, post

    from backend.attachment_storage import finish_file_deletions

    app, clients = system
    client = clients["employee"]
    ticket = draft(client)
    aid = ticket["attachments"][0]["id"]
    route = f"/tickets/{ticket['id']}/files/{aid}"

    def locked(*args):
        raise PermissionError("Synthetic sharing violation")

    with monkeypatch.context() as patch:
        patch.setattr("backend.files.finish_file_deletions", locked)
        assert (
            post(
                client, route, {"revision": ticket["revision"], "remove": True}
            ).status_code
            == 503
        )
    with app.app_context():
        pending = (
            db()
            .execute("SELECT storage_path FROM pending_file_deletions")
            .fetchone()[0]
        )
        old_file = resolve_file(app.config["ATTACHMENT_ROOT"], pending)
        assert old_file.is_file()
    response = attachment(client, get(client, ticket["id"]))
    assert response.json == {"attachment_id": aid, "duplicate": False}
    with app.app_context(), db():
        snapshot = backup(app.config["DATABASE"], tmp_path / "after.db")
        restored = backup(snapshot, tmp_path / "restored.db")
        assert externalize(restored) == 0
        finish_file_deletions(db(), app.config["ATTACHMENT_ROOT"])
        assert not old_file.exists()
    assert client.get("/api/v1" + route).data == image_bytes()

"""Consistent database + attachment backup and restore to a NEW database path.

Usage: python scripts/storage.py backup --database instance/facet/reimbursement.db --attachment-root instance/facet/attachments --output backups/reimbursement.sqlite3
       python scripts/storage.py restore --source backups/reimbursement.sqlite3 --output instance/restored.sqlite3
       python scripts/storage.py cleanup --database instance/facet/reimbursement.db
Keep the output database, sibling .attachments directory and manifest together.
Legacy BLOBs are included; externalize exports them after migration 013.
"""

import argparse
import hashlib
import json
import os
import sqlite3
import sys
import uuid
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend import config
from backend.attachment_storage import (
    file_references_sql,
    resolve_file,
    store_file,
    verified_bytes,
    verify_content,
)


def attachment_directory(database, override=None):
    if override:
        return Path(override)
    if database == config.DEMO_DIR / config.DATABASE_NAME:
        return config.DEMO_DIR / "attachments"
    return database.with_suffix(".attachments")


def backup(source, destination, attachment_root=None):
    source = Path(source).resolve()
    destination = Path(destination).resolve()
    if not source.is_file():
        raise ValueError("Source database does not exist.")
    if destination.exists():
        raise ValueError("Destination already exists. Choose a new path.")
    for suffix in (".manifest.json", ".attachments"):
        companion = destination.with_suffix(suffix)
        if companion.exists() or companion.is_symlink():
            raise ValueError("A companion file already exists. Choose a new path.")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with (
        closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as src,
        closing(sqlite3.connect(destination)) as dst,
        dst,
    ):
        src.backup(dst)
        if dst.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ValueError("Database integrity check failed.")
        if dst.execute("PRAGMA foreign_key_check").fetchall():
            raise ValueError("Foreign-key integrity check failed.")
        columns = {r[1] for r in dst.execute("PRAGMA table_info(attachments)")}
        if "storage_path" in columns:
            root = attachment_directory(source, attachment_root)
            target = destination.with_suffix(".attachments")
            if target.exists():
                raise ValueError("Destination attachment folder already exists.")
            manifest = []
            copies = {}
            for content, size, digest in dst.execute(
                "SELECT content,size,digest FROM attachments WHERE length(content)>0"
            ):
                verify_content(content, size, digest)
            for aid, relative, size, digest in dst.execute(file_references_sql(dst)):
                raw = verified_bytes(root, relative, size, digest)
                path = resolve_file(target, relative)
                path.parent.mkdir(parents=True, exist_ok=True)
                if digest in copies:
                    os.link(copies[digest], path)
                else:
                    with path.open("xb") as stream:
                        stream.write(raw)
                    copies[digest] = path
                verified_bytes(target, relative, size, digest)
                manifest.append(
                    {"id": aid, "path": relative, "size": size, "sha256": digest}
                )
            with destination.with_suffix(".manifest.json").open(
                "x", encoding="utf-8"
            ) as output:
                json.dump(manifest, output, indent=2)
            # This fresh destination contains only referenced files. Pending
            # deletions in the source belong to the source storage directory.
            if dst.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='pending_file_deletions'"
            ).fetchone():
                dst.execute("DELETE FROM pending_file_deletions")
    return destination


def externalize(database, attachment_root=None):
    """Run with service stopped, AFTER backup. Repeatable; originals kept until verified."""
    database = Path(database).resolve()
    if not database.is_file():
        raise ValueError("Database does not exist")
    root = attachment_directory(database, attachment_root)
    with sqlite3.connect(database) as conn:
        if "storage_path" not in {
            r[1] for r in conn.execute("PRAGMA table_info(attachments)")
        }:
            raise ValueError(
                "Apply schema migration 013 first on the backed-up database."
            )
        conn.execute("BEGIN IMMEDIATE")
        count = 0
        for aid, filename, size, digest, raw, relative, number, tid in conn.execute(
            "SELECT a.id,a.filename,a.size,a.digest,a.content,a.storage_path,t.ticket_number,t.id FROM attachments a JOIN tickets t ON t.id=a.ticket_id WHERE a.active=1 OR a.storage_path IS NOT NULL OR length(a.content)>0"
        ).fetchall():
            if relative:
                verified_bytes(root, relative, size, digest)
                continue
            if len(raw) != size or hashlib.sha256(raw).hexdigest() != digest:
                raise ValueError(f"Attachment {aid} failed source verification")
            relative = store_file(root, number or tid, filename, raw, conn)
            verified_bytes(root, relative, size, digest)
            conn.execute(
                "UPDATE attachments SET storage_path=?,content=X'' WHERE id=?",
                (relative, aid),
            )
            count += 1
        return count


def deduplicate(database, attachment_root=None):
    """Relink only verified, referenced files. Each replacement is atomic and repeatable."""
    database = Path(database).resolve(strict=True)
    root = attachment_directory(database, attachment_root)
    with closing(sqlite3.connect(database)) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        originals = {}
        changed = 0
        for _, relative, size, digest in conn.execute(file_references_sql(conn)):
            verified_bytes(root, relative, size, digest)
            path = resolve_file(root, relative)
            original = originals.setdefault(digest, path)
            if original.samefile(path):
                continue
            temporary = path.parent / (uuid.uuid4().hex + ".link")
            os.link(original, temporary)
            try:
                os.replace(temporary, path)
            finally:
                temporary.unlink(missing_ok=True)
            changed += 1
        return changed


def cleanup(database):
    with sqlite3.connect(database) as conn:
        # Abandoned jobs stay visible as Failed,
        # so submission cannot silently ignore an unfinished upload.
        count = conn.execute(
            "UPDATE upload_jobs SET status='Failed',error='Upload interrupted. Retry or remove this item.',updated_at=CURRENT_TIMESTAMP WHERE status IN ('Queued','Uploading','Checking') AND updated_at < datetime('now','-1 day')"
        ).rowcount
    return count


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "action", choices=["backup", "restore", "cleanup", "externalize", "deduplicate"]
    )
    parser.add_argument("--database")
    parser.add_argument("--source")
    parser.add_argument("--output")
    parser.add_argument("--attachment-root")
    a = parser.parse_args()
    if a.action == "deduplicate":
        if not a.database:
            parser.error("--database required")
        print(
            "Existing duplicate files linked:",
            deduplicate(a.database, a.attachment_root),
        )
        return
    if a.action == "externalize":
        if not a.database:
            parser.error("--database required")
        print("Attachments externalized:", externalize(a.database, a.attachment_root))
        return
    if a.action == "cleanup":
        if not a.database:
            parser.error("--database required")
        print("Abandoned uploads marked failed:", cleanup(a.database))
    else:
        source = a.source if a.action == "restore" else a.database
        if not source or not a.output:
            parser.error("Source/database and --output required")
        print(backup(source, a.output, a.attachment_root))


if __name__ == "__main__":
    main()

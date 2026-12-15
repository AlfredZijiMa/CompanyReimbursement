"""Immutable file storage. Only relative, contained paths are persisted in SQLite."""

import hashlib
import os
import unicodedata
import uuid
from pathlib import Path

from werkzeug.utils import secure_filename


def valid_upload_name(name):
    return (
        isinstance(name, str)
        and bool(name.strip())
        and len(name) <= 240
        and "/" not in name
        and "\\" not in name
        and all(unicodedata.category(ch) not in ("Cc", "Cs") for ch in name)
    )


def attachment_names(conn, ticket_id, attachments):
    """Recover a legacy display name only when its linked uploads agree."""
    names = {a["id"]: a["filename"] for a in attachments}
    candidates = {}
    for aid, source in conn.execute(
        "SELECT attachment_id,filename FROM upload_jobs WHERE ticket_id=? AND status='Ready'",
        (ticket_id,),
    ):
        if aid in names:
            candidates.setdefault(aid, set()).add(source)
    for aid, sources in candidates.items():
        if len(sources) == 1:
            source = next(iter(sources))
            if valid_upload_name(source) and secure_filename(source) == names[aid]:
                names[aid] = source
    return names


def resolve_file(root, relative):
    root = Path(root).resolve()
    relative = Path(relative)
    if relative.is_absolute() or relative.drive or ".." in relative.parts:
        raise ValueError("Unsafe attachment path")
    path = (root / relative).resolve()
    if not path.is_relative_to(root) or path == root:
        raise ValueError("Attachment path escapes storage")
    return path


def file_references_sql(conn):
    sources = [
        "SELECT id,storage_path,size,digest FROM attachments WHERE storage_path IS NOT NULL"
    ]
    tables = {
        row[0]
        for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    if "signed_report_files" in tables:
        sources.append(
            "SELECT 'report-' || report_id,storage_path,size,digest FROM signed_report_files"
        )
    if "legacy_signed_report_files" in tables:
        sources.append(
            "SELECT report_key,storage_path,size,digest FROM legacy_signed_report_files"
        )
    return " UNION ALL ".join(sources)


def store_file(root, ticket_number, filename, content, conn):
    """Called under the writer transaction, so competing uploads see the first committed link."""
    digest = hashlib.sha256(content).hexdigest()
    existing = conn.execute(
        "SELECT storage_path,size FROM ("
        + file_references_sql(conn)
        + ") WHERE digest=? LIMIT 1",
        (digest,),
    ).fetchone()
    folder = secure_filename(str(ticket_number)) or "legacy"
    name = secure_filename(filename) or "attachment"
    # Leave room for the directory and unique prefix on Windows.
    suffix = Path(name).suffix
    name = Path(name).stem[:100] + suffix[:12]
    relative = f"{folder}/{uuid.uuid4().hex}_{name}"
    path = resolve_file(root, relative)
    path.parent.mkdir(parents=True, exist_ok=True)
    if existing:
        relative_source, size = existing
        if verified_bytes(root, relative_source, size, digest) != content:
            raise ValueError("Matching digest has different bytes")
        os.link(resolve_file(root, relative_source), path)
        return relative
    temporary = path.with_suffix(path.suffix + ".partial")
    try:
        with temporary.open("xb") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        verify_content(temporary.read_bytes(), len(content), digest)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
    return relative


def verified_bytes(root, relative, size, digest):
    path = resolve_file(root, relative)
    if path.stat().st_size != size:
        raise ValueError("Attachment size mismatch")
    return verify_content(path.read_bytes(), size, digest)


def verify_content(content, size, digest):
    if len(content) != size:
        raise ValueError("Attachment size mismatch")
    if hashlib.sha256(content).hexdigest() != digest:
        raise ValueError("Attachment checksum mismatch")
    return content


def finish_file_deletions(conn, root, attachment_id=None):
    sql = "SELECT storage_path FROM pending_file_deletions"
    rows = (
        conn.execute(sql)
        if attachment_id is None
        else conn.execute(sql + " WHERE attachment_id=?", (attachment_id,))
    ).fetchall()
    for (relative,) in rows:
        if conn.execute(
            "SELECT 1 FROM attachments WHERE storage_path=?", (relative,)
        ).fetchone():
            raise ValueError("Deletion path is still referenced")
        resolve_file(root, relative).unlink(missing_ok=True)
        conn.execute(
            "DELETE FROM pending_file_deletions WHERE storage_path=?", (relative,)
        )

"""Validated attachments stored as immutable files with metadata in SQLite."""

import hashlib
import io
import json
import uuid
import zipfile
from pathlib import PurePath
from xml.etree import ElementTree

from flask import Blueprint, current_app, g, request, send_file

from .attachment_storage import (
    attachment_names,
    finish_file_deletions,
    store_file,
    valid_upload_name,
    verified_bytes,
    verify_content,
)
from .authorization import require_role
from .domain import (
    DomainError,
    atomic,
    bump,
    current,
    dumps,
    event,
    fail,
    grant,
    read_ticket,
    visible_attachment_ids,
    writable,
)
from .models import db
from .tickets import detail, domain_error

files = Blueprint("files", __name__, url_prefix="/api/v1/tickets")
files.register_error_handler(DomainError, domain_error)
LIMIT = 10_000_000


def check_link_capacity(tid, lines, excluded):
    if not lines:
        return
    counts = dict.fromkeys(lines, 0)
    for row in db().execute(
        "SELECT id,line_ids FROM attachments WHERE ticket_id=? AND active=1", (tid,)
    ):
        if row["id"] in excluded:
            continue
        for lid in counts.keys() & set(json.loads(row["line_ids"])):
            counts[lid] += 1
            if counts[lid] >= 20:
                fail("Maximum 20 attachments per expense.")


def allowed(t, replace=False):
    if t["status"] in ("Paid", "Payment in progress"):
        fail("Evidence is read-only in this state.", 409)
    if t["claimant_id"] == g.user["id"]:
        writable(t)
    elif (
        replace
        or t["status"] != "Awaiting payment"
        or not grant("ACCOUNTING", t["department"])
    ):
        fail("Evidence permission required.", 403)


def validate(filename, content):
    if not content or len(content) > LIMIT:
        fail("Maximum file size is 10,000,000 bytes; empty files are not accepted.")
    ext = PurePath(filename).suffix.lower()
    if ext in (".png", ".jpg", ".jpeg", ".bmp"):
        from PIL import Image

        try:
            with Image.open(io.BytesIO(content)) as im:
                expected = {
                    ".png": "PNG",
                    ".jpg": "JPEG",
                    ".jpeg": "JPEG",
                    ".bmp": "BMP",
                }[ext]
                if im.format != expected or im.width * im.height > 40_000_000:
                    fail(
                        "Image content does not match its extension or exceeds image dimensions."
                    )
                im.verify()
        except DomainError:
            raise
        except Exception:
            fail("Image validation failed.")
        return {
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".bmp": "image/bmp",
        }[ext]
    if ext == ".pdf":
        from pypdf import PdfReader

        try:
            reader = PdfReader(io.BytesIO(content), strict=True)
            if reader.is_encrypted or not reader.pages:
                fail("Encrypted or empty PDFs are not accepted.")
            # Keep originals with interactive features as download-only evidence.
            from pypdf.generic import (
                ArrayObject,
                DictionaryObject,
                IndirectObject,
                NameObject,
            )

            visited = set()

            def inspect(value, depth=0):
                if depth > 100:
                    return True
                if isinstance(value, IndirectObject):
                    key = (value.idnum, value.generation)
                    if key in visited:
                        return False
                    visited.add(key)
                    return inspect(value.get_object(), depth + 1)
                elif isinstance(value, DictionaryObject):
                    if set(value) & {
                        "/JavaScript",
                        "/JS",
                        "/Launch",
                        "/EmbeddedFiles",
                        "/OpenAction",
                        "/AA",
                        "/RichMedia",
                        "/XFA",
                        "/EF",
                    }:
                        return True
                    return any(inspect(child, depth + 1) for child in value.values())
                elif isinstance(value, ArrayObject):
                    return any(inspect(child, depth + 1) for child in value)
                return isinstance(value, NameObject) and value in {
                    "/EmbeddedFile",
                    "/JavaScript",
                    "/Launch",
                    "/RichMedia",
                }

            if inspect(reader.trailer):
                return "application/octet-stream"
        except DomainError:
            raise
        except Exception:
            fail("PDF validation failed.")
        return "application/pdf"
    if ext == ".docx":
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as archive:
                infos = archive.infolist()
                names = {x.filename for x in infos}
                if (
                    len(infos) > 2000
                    or sum(x.file_size for x in infos) > 50_000_000
                    or not {"[Content_Types].xml", "word/document.xml"} <= names
                ):
                    fail("Invalid DOCX package.")
                if any(
                    "vbaproject" in x.lower()
                    or "/embeddings/" in x.lower()
                    or ".." in PurePath(x).parts
                    for x in names
                ):
                    fail("Active or embedded DOCX content is not accepted.")
                for name in ("[Content_Types].xml", "word/document.xml"):
                    raw = archive.read(name)
                    if b"<!DOCTYPE" in raw or b"<!ENTITY" in raw:
                        fail("Unsafe DOCX XML.")
                    root = ElementTree.fromstring(raw)
                    if (
                        name == "word/document.xml"
                        and root.tag
                        != "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}document"
                    ):
                        fail("Invalid DOCX package.")
                    if name == "[Content_Types].xml" and not any(
                        x.attrib.get("PartName") == "/word/document.xml"
                        and x.attrib.get("ContentType")
                        == "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
                        for x in root
                    ):
                        fail("Invalid DOCX package.")
        except DomainError:
            raise
        except Exception:
            fail("DOCX validation failed.")
        return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    fail("Supported formats: PDF, JPG, JPEG, PNG, BMP and DOCX.")


@files.post("/<int:tid>/uploads")
@require_role()
@atomic
def queue(tid):
    t = read_ticket(tid)
    data = request.get_json() or {}
    current(t, data)
    allowed(t)
    name = data.get("filename", "")
    if not valid_upload_name(name):
        fail("Invalid filename.")
    lines = data.get("line_ids", [])
    replacement = data.get("replaces_id")
    if (
        not isinstance(lines, list)
        or not all(isinstance(x, str) for x in lines)
        or not set(lines) <= {line["id"] for line in t["lines"]}
    ):
        fail("Invalid expense links.")
    if replacement is not None and (
        type(replacement) is not int
        or not db()
        .execute(
            "SELECT 1 FROM attachments WHERE id=? AND ticket_id=? AND active=1",
            (replacement, tid),
        )
        .fetchone()
    ):
        fail("Replacement target not found.")
    jid = uuid.uuid4().hex
    db().execute(
        "INSERT INTO upload_jobs(id,ticket_id,actor_id,filename,status,line_ids,replaces_id) VALUES (?,?,?,?,'Queued',?,?)",
        (jid, tid, g.user["id"], name, dumps(lines), replacement),
    )
    event(t, "UPLOAD_QUEUED", {"job_id": jid, "filename": name})
    return {"id": jid}


@files.post("/<int:tid>/uploads/<jid>")
@require_role()
def upload(tid, jid):
    conn = db()
    conn.execute("BEGIN IMMEDIATE")
    job = None
    try:
        t = read_ticket(tid)
        allowed(t)
        job = conn.execute(
            "SELECT * FROM upload_jobs WHERE id=? AND ticket_id=? AND actor_id=?",
            (jid, tid, g.user["id"]),
        ).fetchone()
        if not job:
            fail("Upload not found.", 404)
        if job["status"] == "Ready":
            conn.rollback()
            return {"attachment_id": job["attachment_id"], "duplicate": True}
        if job["status"] == "Removed":
            fail("Upload was cancelled.", 409)
        try:
            revision = int(request.form.get("revision", ""))
        except ValueError:
            fail("Current revision required.", 409)
        current(t, {"revision": revision})
        f = request.files.get("file")
        if not f:
            fail("Select a file.")
        name = job["filename"]
        if not valid_upload_name(name):
            fail("Invalid filename.")
        raw = f.read(LIMIT + 1)
        mime = validate(name, raw)
        digest = hashlib.sha256(raw).hexdigest()
        duplicate = conn.execute(
            "SELECT id,active,size,storage_path,length(content) AS blob_size FROM attachments WHERE ticket_id=? AND digest=?",
            (tid, digest),
        ).fetchone()
        replacement = request.form.get("replaces_id")
        try:
            lines = json.loads(request.form.get("line_ids", "[]"))
        except (ValueError, TypeError):
            fail("Invalid expense links.")
        if (
            not isinstance(lines, list)
            or not all(isinstance(x, str) for x in lines)
            or not set(lines) <= {line["id"] for line in t["lines"]}
        ):
            fail("Invalid expense links.")
        if replacement:
            allowed(t, True)
            old = conn.execute(
                "SELECT * FROM attachments WHERE id=? AND ticket_id=? AND active=1",
                (replacement, tid),
            ).fetchone()
            if not old:
                fail("Replacement target not found.")
        if replacement:
            lines = json.loads(old["line_ids"])
        check_link_capacity(
            tid,
            lines,
            {
                old["id"] if replacement else None,
                duplicate["id"] if duplicate else None,
            },
        )
        count = conn.execute(
            "SELECT count(*) FROM attachments WHERE ticket_id=? AND active=1", (tid,)
        ).fetchone()[0]
        if (
            count >= 100
            and not replacement
            and (not duplicate or not duplicate["active"])
        ):
            fail("Maximum 100 active attachments per ticket.")
        reuploaded = (
            duplicate
            and not duplicate["active"]
            and not duplicate["storage_path"]
            and not duplicate["blob_size"]
        )
        if reuploaded:
            aid = duplicate["id"]
            relative = store_file(
                current_app.config["ATTACHMENT_ROOT"],
                t.get("ticket_number") or tid,
                name,
                raw,
                conn,
            )
            conn.execute(
                "UPDATE attachments SET active=1,storage_path=?,filename=?,mime=?,line_ids=?,replaces_id=?,uploader_id=? WHERE id=?",
                (relative, name, mime, dumps(lines), replacement, g.user["id"], aid),
            )
        elif duplicate:
            aid = duplicate["id"]
            if duplicate["storage_path"]:
                verified_bytes(
                    current_app.config["ATTACHMENT_ROOT"],
                    duplicate["storage_path"],
                    duplicate["size"],
                    digest,
                )
            else:
                verify_content(
                    conn.execute(
                        "SELECT content FROM attachments WHERE id=?", (aid,)
                    ).fetchone()[0],
                    duplicate["size"],
                    digest,
                )
            if lines or replacement or not duplicate["active"]:
                current_links = (
                    json.loads(
                        conn.execute(
                            "SELECT line_ids FROM attachments WHERE id=?", (aid,)
                        ).fetchone()[0]
                    )
                    if duplicate["active"]
                    else []
                )
                conn.execute(
                    "UPDATE attachments SET active=1,line_ids=? WHERE id=?",
                    (dumps(list(dict.fromkeys(current_links + lines))), aid),
                )
        else:
            relative = store_file(
                current_app.config["ATTACHMENT_ROOT"],
                t.get("ticket_number") or tid,
                name,
                raw,
                conn,
            )
            aid = conn.execute(
                "INSERT INTO attachments(ticket_id,filename,mime,size,digest,content,uploader_id,replaces_id,line_ids,storage_path) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (
                    tid,
                    name,
                    mime,
                    len(raw),
                    digest,
                    b"",
                    g.user["id"],
                    replacement,
                    dumps(lines),
                    relative,
                ),
            ).lastrowid
        if replacement and int(replacement) != aid:
            conn.execute("UPDATE attachments SET active=0 WHERE id=?", (replacement,))
        conn.execute(
            "UPDATE upload_jobs SET status='Ready',error=NULL,attachment_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
            (aid, jid),
        )
        reused = bool(duplicate and not reuploaded)
        bump(t)
        event(
            t,
            "ATTACHMENT_READY",
            {
                "id": aid,
                "filename": name,
                "replaces_id": replacement,
                "duplicate": reused,
            },
        )
        conn.commit()
        return {"attachment_id": aid, "duplicate": reused}
    except DomainError as e:
        conn.rollback()
        if job:
            with conn:
                conn.execute(
                    "UPDATE upload_jobs SET status='Failed',error=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND actor_id=? AND status NOT IN ('Ready','Removed')",
                    (e.message, jid, g.user["id"]),
                )
        raise
    except Exception:
        conn.rollback()
        raise


@files.post("/<int:tid>/uploads/<jid>/remove")
@require_role()
@atomic
def remove_job(tid, jid):
    t = read_ticket(tid)
    current(t, request.get_json() or {})
    allowed(t)
    db().execute(
        "UPDATE upload_jobs SET status='Removed' WHERE id=? AND ticket_id=? AND actor_id=? AND status!='Ready'",
        (jid, tid, g.user["id"]),
    )
    bump(t)
    event(t, "UPLOAD_REMOVED", {"job_id": jid})
    return {"ok": True}


@files.post("/<int:tid>/files/<int:aid>")
@require_role()
def edit_file(tid, aid):
    result = edit_file_record(tid, aid)
    if (request.get_json() or {}).get("remove"):
        try:
            with db():
                finish_file_deletions(db(), current_app.config["ATTACHMENT_ROOT"], aid)
        except (OSError, ValueError):
            current_app.logger.exception("Draft attachment deletion pending: %s", aid)
            fail(
                "Attachment removed from the draft. Server file deletion is pending.",
                503,
            )
    return result


@atomic
def edit_file_record(tid, aid):
    t = read_ticket(tid)
    data = request.get_json() or {}
    current(t, data)
    allowed(t, True)
    a = (
        db()
        .execute("SELECT * FROM attachments WHERE id=? AND ticket_id=?", (aid, tid))
        .fetchone()
    )
    if not a:
        fail("Attachment not found.", 404)
    if data.get("remove"):
        if not a["active"]:
            fail("Attachment not found.", 404)
        if t["status"] == "Returned":
            db().execute(
                "UPDATE attachments SET active=0,line_ids='[]' WHERE id=?", (aid,)
            )
        else:
            if a["storage_path"]:
                db().execute(
                    "INSERT INTO pending_file_deletions(storage_path,attachment_id) VALUES (?,?)",
                    (a["storage_path"], aid),
                )
            db().execute(
                "UPDATE attachments SET active=0,storage_path=NULL,content=X'',line_ids='[]' WHERE id=?",
                (aid,),
            )
        db().execute(
            "UPDATE upload_jobs SET status='Removed' WHERE attachment_id=? AND status='Ready'",
            (aid,),
        )
    else:
        links = data.get("line_ids", [])
        if not a["active"]:
            fail("Attachment not found.", 404)
        if (
            not isinstance(links, list)
            or not all(isinstance(lid, str) for lid in links)
            or not set(links) <= {line["id"] for line in t["lines"]}
        ):
            fail("Invalid expense links.")
        links = list(dict.fromkeys(links))
        check_link_capacity(tid, links, {aid})
        db().execute(
            "UPDATE attachments SET line_ids=? WHERE id=?", (dumps(links), aid)
        )
    bump(t)
    event(
        t,
        "ATTACHMENT_CHANGED",
        {"id": aid, "before_links": json.loads(a["line_ids"]), "change": data},
    )
    return detail(read_ticket(tid))


@files.get("/<int:tid>/files/<int:aid>")
@require_role()
def download(tid, aid):
    read_ticket(tid)
    if aid not in visible_attachment_ids(tid):
        fail("Attachment not found.", 404)
    return attachment_response(tid, aid)


def attachment_response(tid, aid):
    """Serve verified bytes after the calling route authorizes the specific attachment."""
    a = (
        db()
        .execute("SELECT * FROM attachments WHERE id=? AND ticket_id=?", (aid, tid))
        .fetchone()
    )
    if not a:
        fail("Attachment not found.", 404)
    inline = request.args.get("preview") == "1" and a["mime"] in (
        "application/pdf",
        "image/png",
        "image/jpeg",
        "image/bmp",
    )
    try:
        raw = (
            verified_bytes(
                current_app.config["ATTACHMENT_ROOT"],
                a["storage_path"],
                a["size"],
                a["digest"],
            )
            if a["storage_path"]
            else verify_content(a["content"], a["size"], a["digest"])
        )
    except (OSError, ValueError):
        current_app.logger.error("Attachment unavailable or modified: %s", aid)
        fail(
            "Attachment unavailable or changed on disk. Contact the administrator.", 503
        )
    name = attachment_names(db(), tid, [a])[aid]
    if request.args.get("view") == "1":
        from .document_preview import document_preview

        ext = PurePath(name).suffix.lower()
        if ext == ".docx":
            validate(name, raw)
            return document_preview(name, raw, pdf=False)
        if ext == ".pdf":
            return document_preview(name, raw, pdf=True)
        inline = a["mime"] in (
            "application/pdf",
            "image/png",
            "image/jpeg",
            "image/bmp",
        )
    response = send_file(
        io.BytesIO(raw),
        mimetype=a["mime"],
        as_attachment=not inline,
        download_name=name,
    )
    response.headers["Content-Security-Policy"] = (
        "sandbox; default-src 'none'; frame-ancestors 'self'"
    )
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    return response

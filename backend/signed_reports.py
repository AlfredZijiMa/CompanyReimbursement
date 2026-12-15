import hashlib
from pathlib import PurePath

from flask import current_app

from .attachment_storage import store_file
from .domain import fail
from .models import db


def signed_file_record(report_key):
    if isinstance(report_key, int):
        return (
            db()
            .execute(
                "SELECT * FROM signed_report_files WHERE report_id=?", (report_key,)
            )
            .fetchone()
        )
    return (
        db()
        .execute(
            "SELECT * FROM legacy_signed_report_files WHERE report_key=?", (report_key,)
        )
        .fetchone()
    )


def attach_signed_file(report_key, upload):
    from .files import LIMIT, validate

    if signed_file_record(report_key):
        fail("This report already has a signed copy.", 409)
    name = (upload.filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    if (
        len(name) > 240
        or any(ord(c) < 32 for c in name)
        or PurePath(name).suffix.lower() not in (".pdf", ".jpg", ".jpeg", ".png")
    ):
        fail("Choose a PDF, JPG or PNG signed report.")
    content = upload.read(LIMIT + 1)
    validate(name, content)
    path = store_file(
        current_app.config["ATTACHMENT_ROOT"], "signed-reports", name, content, db()
    )
    values = (report_key, name, path, len(content), hashlib.sha256(content).hexdigest())
    if isinstance(report_key, int):
        db().execute("INSERT INTO signed_report_files VALUES (?,?,?,?,?)", values)
    else:
        db().execute(
            "INSERT INTO legacy_signed_report_files VALUES (?,?,?,?,?)", values
        )

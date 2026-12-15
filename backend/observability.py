"""Operational logs: one safe structured line per request, console + rotating file."""

import json
import logging
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path

from flask import g, request, session
from flask.signals import got_request_exception

from .models import db

HK = timezone(timedelta(hours=8))


class HongKongFormatter(logging.Formatter):
    def formatTime(self, record, datefmt=None):
        return datetime.fromtimestamp(record.created, HK).isoformat(
            timespec="milliseconds"
        )


def configure_logging(app):
    from . import logging_setup

    if not app.testing:
        logger = logging_setup.configure_logging()
        logging_setup.attach_request_logging(app, logger)
        log_path = logger.handlers[1].baseFilename
    else:
        folder = Path(
            app.config.get(
                "LOG_DIRECTORY", Path(app.config["DATABASE"]).parent / "logs"
            )
        )
        folder.mkdir(parents=True, exist_ok=True)
        logger = logging.Logger("reimbursement", level=logging.INFO)
        logger.propagate = False
        formatter = HongKongFormatter("%(asctime)s %(levelname)s %(message)s")
        console = logging.StreamHandler(sys.stdout)
        file = RotatingFileHandler(
            folder / "application.log",
            maxBytes=5_000_000,
            backupCount=5,
            encoding="utf-8",
        )
        for handler in (console, file):
            handler.setFormatter(formatter)
            logger.addHandler(handler)
        log_path = str(folder / "application.log")
    app.extensions["operational_logger"] = logger
    app.extensions["log_path"] = log_path

    @app.before_request
    def begin_request():
        g.request_started = time.perf_counter()
        g.request_id = uuid.uuid4().hex
        g.log_user = "anonymous"
        g.log_user_id = None
        if session.get("user_id"):
            user = (
                db()
                .execute(
                    "SELECT id,username FROM users WHERE id=?", (session["user_id"],)
                )
                .fetchone()
            )
            if user:
                g.log_user = user["username"]
                g.log_user_id = user["id"]

    @app.after_request
    def log_request(response):
        payload = {
            "event": getattr(g, "log_event", "REQUEST"),
            "request_id": g.request_id,
            "user": g.log_user,
            "user_id": g.log_user_id,
            "ip": logging_setup.request_client_ip(),
            "method": request.method,
            "function": request.endpoint or "unmatched",
            "path": request.url_rule.rule if request.url_rule else "unmatched",
            "status": response.status_code,
            "duration_ms": round((time.perf_counter() - g.request_started) * 1000, 2),
        }
        if getattr(g, "log_last_login", None):
            payload["last_login_at"] = g.log_last_login
        if getattr(g, "log_previous_login", None):
            payload["previous_login_at"] = g.log_previous_login
        level = (
            logging.ERROR
            if response.status_code >= 500
            else logging.WARNING
            if response.status_code >= 400
            else logging.INFO
        )
        logger.log(level, json.dumps(payload, ensure_ascii=True))
        response.headers["X-Request-ID"] = g.request_id
        return response

    def exception_log(sender, exception, **kwargs):
        # Do not serialize exception messages or locals: they can contain submitted data.
        import traceback

        frames = [
            {"file": Path(f.filename).name, "line": f.lineno, "function": f.name}
            for f in traceback.extract_tb(exception.__traceback__)
        ]
        logger.error(
            json.dumps(
                {
                    "event": "UNHANDLED_EXCEPTION",
                    "request_id": getattr(g, "request_id", None),
                    "exception_type": type(exception).__name__,
                    "frames": frames,
                }
            )
        )

    got_request_exception.connect(exception_log, app, weak=False)
    logger.info(
        json.dumps(
            {
                "event": "APPLICATION_READY",
                "log_file": log_path,
                "timezone": "Asia/Hong_Kong",
            }
        )
    )

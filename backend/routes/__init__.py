import secrets
import time

from flask import Blueprint, current_app, g, request, session
from werkzeug.security import check_password_hash, generate_password_hash

from ..authorization import require_role
from ..models import db

api = Blueprint("api", __name__, url_prefix="/api/v1")


@api.get("/health")
def health():
    db().execute("SELECT 1")
    return {"status": "ok", "service": "reimbursement", "prd_version": "1.2"}


@api.get("/auth/csrf")
def csrf():
    session.setdefault("csrf", secrets.token_urlsafe(32))
    return {"token": session["csrf"]}


@api.post("/auth/login")
def login():
    g.log_event = "LOGIN_FAILED"
    data = request.get_json(silent=True) or {}
    username = data.get("username", "")
    password = data.get("password", "")
    if not isinstance(username, str) or not isinstance(password, str):
        return {"error": {"message": "請輸入帳號及密碼。"}}, 422
    key = request.remote_addr or "local"
    conn = db()
    attempt = conn.execute(
        "SELECT * FROM login_attempts WHERE key=?", (key,)
    ).fetchone()
    if (
        attempt
        and attempt["failures"] >= 10
        and time.time() - attempt["last_attempt"] < 300
    ):
        g.log_event = "LOGIN_RATE_LIMITED"
        return {"error": {"message": "嘗試次數過多，請五分鐘後再試。"}}, 429
    user = conn.execute(
        "SELECT * FROM users WHERE username=? AND active=1", (username,)
    ).fetchone()
    if not user or not check_password_hash(user["password_hash"], password):
        with conn:
            conn.execute(
                "INSERT INTO login_attempts VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET failures=CASE WHEN last_attempt < ? THEN 1 ELSE failures+1 END,last_attempt=excluded.last_attempt",
                (key, time.time(), time.time() - 300),
            )
        return {"error": {"message": "帳號或密碼不正確。"}}, 401
    session.clear()
    session["user_id"] = user["id"]
    session["csrf"] = secrets.token_urlsafe(32)
    session.permanent = True
    session["session_version"] = user["session_version"]
    with conn:
        conn.execute("DELETE FROM login_attempts WHERE key=?", (key,))
        conn.execute(
            "INSERT INTO audit_logs(actor_id,operation) VALUES (?,?)",
            (user["id"], "LOGIN"),
        )
        from datetime import datetime, timezone

        last_login = datetime.now(timezone.utc).isoformat()
        conn.execute(
            "UPDATE users SET last_login_at=?,last_login_ip=? WHERE id=?",
            (last_login, request.remote_addr, user["id"]),
        )
    g.log_event = "LOGIN_SUCCESS"
    g.log_user = user["username"]
    g.log_user_id = user["id"]
    g.log_last_login = last_login
    g.log_previous_login = user["last_login_at"]
    return {"token": session["csrf"]}


@api.get("/auth/me")
@require_role()
def me():
    from ..insights import analytics_scope

    final_reviewer = (
        db()
        .execute(
            """SELECT 1 FROM review_tasks r JOIN live_tickets t ON t.id=r.ticket_id,
        json_each(r.assignees) a WHERE r.node='Final Accounting' AND r.workflow_revision=t.workflow_revision AND a.value=? LIMIT 1""",
            (g.user["id"],),
        )
        .fetchone()
    )
    mode = current_app.config["FACET_RAG_MODE"]
    return {
        **({"assistant": mode} if mode in ("fixture", "deepseek") else {}),
        "weekly_reports": bool(final_reviewer),
        "analytics": bool(analytics_scope()),
        "id": g.user["id"],
        "username": g.user["username"],
        "department": g.user["department"],
        "roles": g.roles,
        "last_login_at": g.user["last_login_at"],
        "last_login_ip": g.user["last_login_ip"],
        "permissions": [
            r[0]
            for r in db().execute(
                "SELECT DISTINCT permission FROM operational_grants WHERE user_id=?",
                (g.user["id"],),
            )
        ],
    }


@api.post("/auth/logout")
@require_role()
def logout():
    g.log_event = "LOGOUT"
    if set(g.roles) & {"HR_ADMIN", "ACCOUNTING_ADMIN"}:
        with db():
            db().execute(
                "INSERT INTO audit_logs(actor_id,operation) VALUES (?,'LOGOUT')",
                (g.user["id"],),
            )
    session.clear()
    return {"ok": True}


@api.post("/auth/logout-all")
@require_role()
def logout_all():
    with db():
        db().execute(
            "UPDATE users SET session_version=session_version+1 WHERE id=?",
            (g.user["id"],),
        )
        db().execute(
            "INSERT INTO audit_logs(actor_id,operation) VALUES (?,?)",
            (g.user["id"], "LOGOUT_ALL"),
        )
    session.clear()
    return {"ok": True}


@api.post("/auth/password")
@require_role()
def change_password():
    data = request.get_json() or {}
    old = data.get("current_password")
    new = data.get("new_password")
    if not isinstance(old, str) or not isinstance(new, str) or not new:
        return {"error": {"message": "Enter a new password."}}, 422
    conn = db()
    key = f"password:{g.user['id']}"
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        user = conn.execute(
            "SELECT * FROM users WHERE id=?", (g.user["id"],)
        ).fetchone()
        if user["session_version"] != session.get("session_version", 0):
            return {"error": {"message": "Session expired. Please sign in again."}}, 401
        attempt = conn.execute(
            "SELECT * FROM login_attempts WHERE key=?", (key,)
        ).fetchone()
        if (
            attempt
            and attempt["failures"] >= 10
            and time.time() - attempt["last_attempt"] < 300
        ):
            return {
                "error": {"message": "Too many attempts. Try again in five minutes."}
            }, 429
        if not check_password_hash(user["password_hash"], old):
            conn.execute(
                "INSERT INTO login_attempts VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET failures=CASE WHEN last_attempt < ? THEN 1 ELSE failures+1 END,last_attempt=excluded.last_attempt",
                (key, time.time(), time.time() - 300),
            )
            return {"error": {"message": "Current password is incorrect."}}, 422
        if new == old:
            return {"error": {"message": "Choose a different password."}}, 422
        conn.execute(
            "UPDATE users SET password_hash=?,session_version=session_version+1 WHERE id=?",
            (generate_password_hash(new), user["id"]),
        )
        conn.execute("DELETE FROM login_attempts WHERE key=?", (key,))
        conn.execute(
            "INSERT INTO audit_logs(actor_id,operation) VALUES (?,?)",
            (user["id"], "PASSWORD_CHANGED"),
        )
    session.clear()
    session["user_id"] = user["id"]
    session["session_version"] = user["session_version"] + 1
    session["csrf"] = secrets.token_urlsafe(32)
    session.permanent = True
    return {"ok": True, "token": session["csrf"]}


@api.get("/admin/users")
@require_role("HR_ADMIN")
def users():
    return {
        "users": [
            dict(r)
            for r in db().execute(
                "SELECT id,username,department,active,last_login_at,last_login_ip FROM users"
            )
        ]
    }


@api.get("/admin/approval-policies")
@require_role("ACCOUNTING_ADMIN")
def policies():
    import json

    rows = [
        {**dict(r), "definition": json.loads(r["definition"])}
        for r in db().execute("SELECT * FROM approval_policies")
    ]
    return {"policies": rows, "configured": bool(rows)}

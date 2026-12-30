from functools import wraps

from flask import g, request, session

from .models import db


def require_role(role=None):
    def decorate(fn):
        @wraps(fn)
        def wrapped(*args, **kwargs):
            user = (
                db()
                .execute(
                    "SELECT * FROM users WHERE id=? AND active=1",
                    (session.get("user_id"),),
                )
                .fetchone()
            )
            if not user:
                return {"error": {"message": "請先登入。"}}, 401
            if session.get("session_version", 0) != user["session_version"]:
                session.clear()
                return {
                    "error": {"message": "Session expired. Please sign in again."}
                }, 401
            g.user = user
            g.roles = [
                r[0]
                for r in db().execute(
                    "SELECT role FROM user_roles WHERE user_id=?", (user["id"],)
                )
            ]
            # Administrative identities are functional accounts, never claimants/operators.
            if set(g.roles) & {"HR_ADMIN", "ACCOUNTING_ADMIN"}:
                path = request.path
                if not (
                    path.startswith("/api/v1/auth/")
                    or path.startswith("/api/v1/admin/")
                    or path == "/api/v1/configuration"
                    or request.endpoint
                    in {
                        "insights.chat_ask",
                        "insights.chat_history",
                        "insights.chat_delete",
                    }
                ):
                    return {
                        "error": {
                            "message": "Administrative accounts cannot perform reimbursement operations."
                        }
                    }, 403
            if role and role not in g.roles:
                return {"error": {"message": "沒有操作權限。"}}, 403
            return fn(*args, **kwargs)

        return wrapped

    return decorate

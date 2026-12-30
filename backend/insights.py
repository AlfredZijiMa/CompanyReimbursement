"""In-app notifications and scoped aggregate reporting."""

import json
from datetime import date
from decimal import Decimal

from flask import Blueprint, current_app, g, request

from .authorization import require_role
from .domain import (
    PROVISIONAL_DRAFT_SQL,
    STATUSES,
    TYPES,
    DomainError,
    can_settle,
    fail,
    grant,
    money,
    payout_permission,
    ticket_query,
)
from .models import db

insights = Blueprint("insights", __name__, url_prefix="/api/v1")


@insights.errorhandler(DomainError)
def error(e):
    return {"error": {"message": e.message}}, e.status


def analytics_scope():
    if set(g.roles) & {"HR_ADMIN", "ACCOUNTING_ADMIN"}:
        return []
    # Executive means an explicit current Executive assignment, not job-title text.
    if any(
        g.user["id"] in json.loads(r[0]).get("Executive", [])
        for r in db().execute("SELECT definition FROM approval_policies")
    ):
        return ["*"]
    return [
        r[0]
        for r in db().execute(
            "SELECT department FROM operational_grants WHERE user_id=? AND permission='ACCOUNTING'",
            (g.user["id"],),
        )
    ]


def notify(t, users, kind, node=""):
    for uid in set(users):
        db().execute(
            "INSERT OR IGNORE INTO notifications(user_id,ticket_id,revision,kind,node) VALUES (?,?,?,?,?)",
            (uid, t["id"], t["revision"], kind, node),
        )
        trim_notifications(uid)


def trim_notifications(uid):
    db().execute(
        "DELETE FROM notifications WHERE user_id=? AND id NOT IN (SELECT id FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 200)",
        (uid, uid),
    )


@insights.get("/arrangers")
@require_role()
def arrangers():
    return {
        "users": [
            dict(r)
            for r in db().execute(
                "SELECT id,username,department FROM users u WHERE active=1 AND id!=? AND NOT EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role IN ('HR_ADMIN','ACCOUNTING_ADMIN')) ORDER BY username",
                (g.user["id"],),
            )
        ]
    }


@insights.get("/notifications")
@require_role()
def inbox():
    # Return no financial content; ticket access is independently rechecked on open.
    with db():
        trim_notifications(g.user["id"])
    uid = g.user["id"]
    pending = set(
        tuple(r)
        for r in db().execute(
            """SELECT rt.ticket_id,rt.node FROM review_tasks rt
        JOIN live_tickets t ON t.id=rt.ticket_id AND t.workflow_revision=rt.workflow_revision
        JOIN json_each(rt.assignees) reviewer
        WHERE reviewer.value=?1 AND t.claimant_id!=?1 AND t.deleted_at IS NULL
          AND t.status='Pending approval' AND rt.status='Pending'""",
            (uid,),
        )
    )
    outcomes = {
        "Pending approval": {"PRINT_SUMMARY"},
        "Returned": {"RETURNED"},
        "Awaiting payment": {"READY_FOR_PAYMENT", "PAYMENT_FAILED"},
        "Paid": {"PAYMENT_RECORDED", "PAYMENT_SUCCEEDED"},
    }
    rows = []
    seen = set()
    for row in db().execute(
        """SELECT n.*,t.ticket_number,t.status,t.claimant_id,t.approved_amount,t.claimed_amount,
            COALESCE(t.claimant_department,u.department) department FROM notifications n
            JOIN live_tickets t ON t.id=n.ticket_id JOIN users u ON u.id=t.claimant_id
            WHERE n.user_id=? AND t.deleted_at IS NULL AND (n.kind!='PRINT_SUMMARY' OR NOT EXISTS(
              SELECT 1 FROM ticket_events e WHERE e.ticket_id=t.id AND e.kind='RESUBMITTED' AND e.revision>n.revision))
            ORDER BY n.id DESC LIMIT 200""",
        (uid,),
    ):
        tid = row["ticket_id"]
        if tid in seen:
            continue
        if row["kind"] == "ACTION_REQUIRED":
            if row["node"] == "Payment":
                ticket = {**dict(row), "id": tid}
                if row["status"] == "Payment in progress":
                    if not can_settle(ticket):
                        continue
                elif row["status"] != "Awaiting payment" or not grant(
                    payout_permission(ticket), row["department"]
                ):
                    continue
            elif (tid, row["node"]) not in pending:
                continue
        elif row["claimant_id"] != uid or row["kind"] not in outcomes.get(
            row["status"], ()
        ):
            continue
        seen.add(tid)
        rows.append(
            {
                k: row[k]
                for k in (
                    "id",
                    "ticket_id",
                    "ticket_number",
                    "kind",
                    "node",
                    "read_at",
                    "created_at",
                    "revision",
                    "user_id",
                )
            }
        )
    unread = [notice for notice in rows if notice["read_at"] is None]
    return {
        "items": rows,
        "unread": len(unread),
        "activity": {
            "mine": any(n["kind"] != "ACTION_REQUIRED" for n in unread),
            "review": bool(pending),
            "reports": any(
                n["kind"] == "ACTION_REQUIRED" and n["node"] == "Payment"
                for n in unread
            ),
        },
    }


@insights.post("/notifications/<int:nid>/read")
@require_role()
def mark_read(nid):
    with db():
        if (
            not db()
            .execute(
                "SELECT 1 FROM notifications WHERE id=? AND user_id=?",
                (nid, g.user["id"]),
            )
            .fetchone()
        ):
            fail("Notification not found.", 404)
        db().execute(
            "UPDATE notifications SET read_at=COALESCE(read_at,CURRENT_TIMESTAMP) WHERE id=? AND user_id=?",
            (nid, g.user["id"]),
        )
    return {"ok": True}


@insights.post("/notifications/read-all")
@require_role()
def mark_all_read():
    with db():
        db().execute(
            "UPDATE notifications SET read_at=CURRENT_TIMESTAMP WHERE user_id=? AND read_at IS NULL",
            (g.user["id"],),
        )
    return {"ok": True}


@insights.post("/notifications/delete-all")
@require_role()
def delete_all_notifications():
    with db():
        db().execute("DELETE FROM notifications WHERE user_id=?", (g.user["id"],))
    return {"ok": True}


@insights.get("/analytics")
@require_role()
def analytics():
    summary = analytics_summary(request.args)
    mode = current_app.config["FACET_RAG_MODE"]
    if mode in ("fixture", "deepseek"):
        summary["assistant"] = mode
    return summary


@insights.post("/analytics/ask")
@require_role()
def analytics_ask():
    mode = chat_mode()
    if not analytics_scope():
        fail("Analytics permission required.", 403)
    result = answer_question(request.get_json(silent=True), analytics_summary, mode)
    if "analysis" in result:
        result["report"] = claim_report(result)
    return result


def answer_question(body, snapshot, mode):
    from .ba_assistant.service import BadInput, Fixture, respond

    try:
        if mode == "deepseek":
            from .ba_assistant.deepseek import DeepSeek

            provider = DeepSeek()
        else:
            provider = Fixture()
        return respond(body, snapshot, provider)
    except BadInput:
        fail("Invalid assistant question or filters.", 422)
    except DomainError:
        raise
    except Exception:
        # Do not echo model errors, prompts, keys or claims to the caller.
        fail("Assistant unavailable. Use dashboard totals.", 503)


def analytics_summary(filters):
    scope = analytics_scope()
    if not scope:
        fail("Analytics permission required.", 403)
    return scoped_totals(filters, scope)


def scoped_rows(filters, scope):
    start = filters.get("from", "")
    end = filters.get("to", "")
    kind = filters.get("type", "")
    department = filters.get("department", "")
    try:
        for value in (start, end):
            if value:
                date.fromisoformat(value)
    except ValueError:
        fail("Valid date required.")
    if start and end and start > end:
        fail("Start date must not follow end date.")
    if kind and kind not in TYPES:
        fail("Invalid reimbursement type.")
    rows = []
    query = f"SELECT t.*,COALESCE(t.claimant_department,u.department) scope_department,date(COALESCE(t.submitted_at,(SELECT MIN(e.created_at) FROM ticket_events e WHERE e.ticket_id=t.id AND e.kind='CREATED'),t.updated_at),'+8 hours') report_date FROM live_tickets t JOIN users u ON u.id=t.claimant_id WHERE t.deleted_at IS NULL AND NOT {PROVISIONAL_DRAFT_SQL}"
    params = ()
    if scope is None:
        query += " AND t.id IN (SELECT id FROM (" + ticket_query() + "))"
        params = (g.user["id"],)
    for r in db().execute(query, params):
        if (
            scope is not None
            and "*" not in scope
            and r["scope_department"] not in scope
        ):
            continue
        if (
            department
            and r["scope_department"] != department
            or kind
            and r["claim_type"] != kind
        ):
            continue
        if start and r["report_date"] < start or end and r["report_date"] > end:
            continue
        row = dict(r)
        row["paid"] = row["approved_amount"] if row["status"] == "Paid" else "0.00"
        row["unpaid"] = "0.00"
        if row["status"] in ("Awaiting payment", "Payment in progress"):
            if row.get("approved_payouts"):
                settled = {
                    p[0]
                    for p in db().execute(
                        "SELECT currency FROM payment_attempts WHERE ticket_id=? AND status='Succeeded'",
                        (row["id"],),
                    )
                }
                row["paid"] = sum(
                    (
                        money(p["hkd"])
                        for p in json.loads(row["approved_payouts"])
                        if p["currency"] in settled
                    ),
                    Decimal("0.00"),
                )
            row["unpaid"] = money(row["approved_amount"]) - money(row["paid"])
        rows.append(row)

    return rows


def scoped_totals(filters, scope):
    rows = scoped_rows(filters, scope)

    def total(field, selected):
        return str(
            sum((money(r[field] or "0") for r in selected), Decimal("0.00")).quantize(
                Decimal(".01")
            )
        )

    return {
        "count": len(rows),
        "claimed": total("claimed_amount", rows),
        "approved": total("approved_amount", rows),
        "paid": total("paid", rows),
        "unpaid": total("unpaid", rows),
        "statuses": {s: sum(r["status"] == s for r in rows) for s in STATUSES},
        "scope": "tickets"
        if scope is None
        else "company"
        if "*" in scope
        else "departments",
    }


def chat_snapshot(filters):
    scope = analytics_scope()
    if scope:
        return scoped_totals(filters, scope)
    if set(g.roles) & {"ACCOUNTING_ADMIN", "TICKET_REGISTER"}:
        from .management import register_report
        from werkzeug.datastructures import MultiDict

        if any(filters.values()):
            fail("Register filters are not supported here.", 422)
        return dict(
            register_report(MultiDict(), True, totals_only=True),
            scope="register",
            source="GET /api/v1/admin/accounting-analysis",
        )
    if "HR_ADMIN" in g.roles:
        return {"scope": "policy"}
    return dict(scoped_totals(filters, None), source="GET /api/v1/tickets")


def claim_report(result):
    from .ba_assistant.analysis import summarize

    plan = result["analysis"]
    if result["scope"] == "register":
        from .management import register_report
        from werkzeug.datastructures import MultiDict

        rows = register_report(MultiDict(), True, breakdown=True)
    else:
        rows = scoped_rows(result["filters"], analytics_scope() or None)
    return summarize(
        rows, plan, g.user["id"], show_numbers=result["scope"] == "tickets"
    )


def chat_mode():
    mode = current_app.config["FACET_RAG_MODE"]
    if mode not in ("fixture", "deepseek"):
        fail("Assistant disabled.", 404)
    return mode


def conversation_exists(cid):
    return (
        db()
        .execute(
            "SELECT 1 FROM assistant_messages WHERE user_id=? AND conversation=? LIMIT 1",
            (g.user["id"], cid),
        )
        .fetchone()
        is not None
    )


@insights.post("/assistant/ask")
@insights.post("/assistant/ask/<cid>")
@require_role()
def chat_ask(cid=None):
    mode = chat_mode()
    if cid and not conversation_exists(cid):
        fail("Chat not found.", 404)
    body = request.get_json(silent=True)
    result = answer_question(body, chat_snapshot, mode)
    return save_answer(cid, body["question"].strip(), result)


@require_role()
def save_answer(cid, question, result):
    """Recheck the session and grants after a potentially slow provider call."""
    from uuid import uuid4

    # Never persist calculated amounts. Rehydrate each fact under current permissions.
    saved = dict(result)
    if "analysis" in result:
        if chat_snapshot(result["filters"])["scope"] != result["scope"]:
            fail("Access changed. Ask again.", 403)
        result["report"] = claim_report(result)
    if result["fact"]:
        current = chat_snapshot(result["filters"])
        metric = result["fact"]["metric"]
        if current["scope"] != result["scope"] or metric not in current:
            fail("Access changed. Ask again.", 403)
        result["fact"]["value"] = str(current[metric])
        saved["fact"] = {
            "metric": metric,
            "unit": result["fact"]["unit"],
        }
    with db():
        db().execute("BEGIN IMMEDIATE")
        if cid is None:
            cid = uuid4().hex
        elif not conversation_exists(cid):
            fail("Chat not found.", 404)
        db().execute(
            "INSERT INTO assistant_messages(user_id,conversation,question,response) VALUES (?,?,?,?)",
            (
                g.user["id"],
                cid,
                question,
                json.dumps(saved, ensure_ascii=False),
            ),
        )
    return dict(result, conversation=cid)


@insights.get("/assistant/history")
@insights.get("/assistant/history/<cid>")
@require_role()
def chat_history(cid=None):
    chat_mode()
    uid = g.user["id"]
    if cid is None:
        rows = db().execute(
            """SELECT conversation,question FROM assistant_messages
            WHERE user_id=? AND id IN (SELECT MIN(id) FROM assistant_messages WHERE user_id=? GROUP BY conversation)
            ORDER BY (SELECT MAX(m.id) FROM assistant_messages m WHERE m.user_id=? AND m.conversation=assistant_messages.conversation) DESC""",
            (uid, uid, uid),
        )
        return {"sessions": [dict(r) for r in rows]}
    messages = []
    snapshots = {}
    for row in db().execute(
        "SELECT question,response FROM assistant_messages WHERE user_id=? AND conversation=? ORDER BY id",
        (uid, cid),
    ):
        result = json.loads(row["response"])
        fact = result["fact"]
        if fact or "analysis" in result:
            key = tuple(sorted(result["filters"].items()))
            if key not in snapshots:
                snapshots[key] = chat_snapshot(result["filters"])
            snap = snapshots[key]
            if snap["scope"] != result["scope"] or (
                fact and fact["metric"] not in snap
            ):
                result["fact"] = None
                result["unavailable"] = True
            elif "analysis" in result:
                result["report"] = claim_report(result)
            else:
                fact.update(
                    value=str(snap[fact["metric"]]),
                    source=snap.get("source", "GET /api/v1/analytics"),
                )
        messages.append(dict(result, question=row["question"]))
    if not messages:
        fail("Chat not found.", 404)
    return {"messages": messages}


@insights.post("/assistant/delete/<cid>")
@require_role()
def chat_delete(cid):
    chat_mode()
    with db():
        if (
            not db()
            .execute(
                "DELETE FROM assistant_messages WHERE conversation=? AND user_id=?",
                (cid, g.user["id"]),
            )
            .rowcount
        ):
            fail("Chat not found.", 404)
    return {"ok": True}

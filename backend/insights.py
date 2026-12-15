"""In-app notifications and scoped aggregate reporting."""

import json
from datetime import date
from decimal import Decimal

from flask import Blueprint, g, request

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
    scope = analytics_scope()
    if not scope:
        fail("Analytics permission required.", 403)
    start = request.args.get("from", "")
    end = request.args.get("to", "")
    kind = request.args.get("type", "")
    department = request.args.get("department", "")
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
    for r in db().execute(
        f"SELECT t.*,COALESCE(t.claimant_department,u.department) scope_department,date(COALESCE(t.submitted_at,(SELECT MIN(e.created_at) FROM ticket_events e WHERE e.ticket_id=t.id AND e.kind='CREATED'),t.updated_at),'+8 hours') report_date FROM live_tickets t JOIN users u ON u.id=t.claimant_id WHERE t.deleted_at IS NULL AND NOT {PROVISIONAL_DRAFT_SQL}"
    ):
        if "*" not in scope and r["scope_department"] not in scope:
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
        "scope": "company" if "*" in scope else "departments",
    }

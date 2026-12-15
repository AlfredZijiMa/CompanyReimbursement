"""Transactional reimbursement domain rules. All amounts are decimal strings."""

import hashlib
import json
import re
import uuid
from datetime import date
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation, localcontext
from functools import wraps
from graphlib import TopologicalSorter

from flask import g, request

from . import workflow_graph as graphs
from .models import db

STATUSES = [
    "Draft",
    "Returned",
    "Pending approval",
    "Awaiting payment",
    "Payment in progress",
    "Paid",
]
TYPES = ["Trip / Car", "Commuting", "Others"]
PERMISSIONS = ["ACCOUNTING", "SIGNATURE", "PAYOUT_LOW", "PAYOUT_HIGH", "BATCH"]


class DomainError(Exception):
    def __init__(self, message, status=422):
        self.message, self.status = message, status


def fail(message, status=422):
    raise DomainError(message, status)


def money(value, positive=False, precision=True):
    try:
        value = Decimal(str(value))
        if (
            not value.is_finite()
            or value < 0
            or value > Decimal("999999999")
            or (positive and value <= 0)
            or (precision and value.as_tuple().exponent < -2)
        ):
            raise ValueError()
        return value
    except (InvalidOperation, ValueError, TypeError):
        fail(
            "Invalid amount: use a positive finite decimal and at most two HKD decimal places."
        )


def dumps(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def event(ticket, kind, payload):
    db().execute(
        "INSERT INTO ticket_events(ticket_id,actor_id,kind,revision,payload) VALUES (?,?,?,?,?)",
        (ticket["id"], g.user["id"], kind, ticket["revision"], dumps(payload)),
    )
    from .insights import notify

    applicant_update = (
        kind in ("RETURNED", "READY_FOR_PAYMENT", "SETTLEMENT")
        or kind == "PAYMENT_RECORDED"
        and ticket["status"] == "Paid"
    )
    if applicant_update and ticket["claimant_id"] != g.user["id"]:
        notify(
            ticket,
            [ticket["claimant_id"]],
            "PAYMENT_" + payload["outcome"].upper() if kind == "SETTLEMENT" else kind,
        )
    if (
        kind in ("READY_FOR_PAYMENT", "PAYOUT_ROUTE_CHANGED")
        or kind == "SETTLEMENT"
        and payload.get("outcome") == "Failed"
    ):
        recipients = [
            r[0]
            for r in db().execute(
                "SELECT user_id FROM operational_grants WHERE permission=? AND department IN ('*',?)",
                (payout_permission(ticket), ticket["department"]),
            )
        ]
        notify(ticket, recipients, "ACTION_REQUIRED", "Payment")


def grant(permission, department):
    return bool(
        db()
        .execute(
            "SELECT 1 FROM operational_grants WHERE user_id=? AND permission=? AND department IN ('*',?)",
            (g.user["id"], permission, department),
        )
        .fetchone()
    )


def user_active(uid):
    # Only real-user identities can be assigned reimbursement work.
    return bool(
        db()
        .execute(
            "SELECT 1 FROM users u WHERE u.id=? AND u.active=1 AND NOT EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role IN ('HR_ADMIN','ACCOUNTING_ADMIN'))",
            (uid,),
        )
        .fetchone()
    )


def can_settle(t):
    # A threshold change must not transfer ownership of an unresolved attempt.
    pending = (
        db()
        .execute(
            "SELECT operator_id FROM payment_attempts WHERE ticket_id=? AND status='Pending'",
            (t["id"],),
        )
        .fetchone()
    )
    return bool(
        pending
        and pending["operator_id"] == g.user["id"]
        and any(grant(p, t["department"]) for p in ("PAYOUT_LOW", "PAYOUT_HIGH"))
    )


PROVISIONAL_DRAFT_SQL = """(t.status='Draft' AND t.workflow_revision=0
    AND EXISTS(SELECT 1 FROM ticket_events e WHERE e.ticket_id=t.id AND e.kind='DRAFT_STARTED')
    AND NOT EXISTS(SELECT 1 FROM ticket_events e WHERE e.ticket_id=t.id AND e.kind='DRAFT_SAVED'))"""

DRAFT_DAY_SQL = "CASE WHEN t.ticket_number IS NULL THEN t.draft_created_day END"


def ticket_query(*, historical=False):
    """Shared list/detail visibility; historical assignments intentionally retain access."""
    return f"""SELECT t.*,u.username claimant,{DRAFT_DAY_SQL} draft_day,COALESCE(t.claimant_department,u.department) department,
      EXISTS(SELECT 1 FROM ticket_events e WHERE e.ticket_id=t.id AND e.kind='ARCHIVED') archived,
      {PROVISIONAL_DRAFT_SQL} provisional,
      EXISTS (SELECT 1 FROM json_each((
        SELECT p.definition FROM approval_policies p
        WHERE p.claim_type=t.claim_type AND p.department IN ('*',COALESCE(t.claimant_department,u.department))
        ORDER BY p.department='*' LIMIT 1
      ), '$.Accounting') reviewer WHERE reviewer.value=?1) AS accounting_reviewer
      FROM {"tickets" if historical else "live_tickets"} t JOIN users u ON u.id=t.claimant_id
      WHERE t.deleted_at IS NULL AND (
        accounting_reviewer OR t.claimant_id=?1 OR EXISTS (
          SELECT 1 FROM review_tasks rt,json_each(rt.assignees) reviewer
          WHERE rt.ticket_id=t.id AND reviewer.value=?1
        ) OR EXISTS (
          SELECT 1 FROM operational_grants og WHERE og.user_id=?1
          AND og.department IN ('*',COALESCE(t.claimant_department,u.department))
          AND (og.permission='ACCOUNTING' OR (t.status IN ('Awaiting payment','Payment in progress','Paid')
          AND og.permission IN ('SIGNATURE','PAYOUT_LOW','PAYOUT_HIGH','BATCH')))
        ))"""


def generated_title(number, applicant, kind):
    return f"{number}-{applicant}-{kind}"


def draft_number(day, sequence, applicant, kind):
    return generated_title(f"DRAFT-{day}-{sequence}", applicant, kind)


def decode_ticket(row):
    t = dict(row)
    tid = t["id"]
    if t["draft_day"]:
        t["draft_number"] = draft_number(
            t["draft_day"], t["draft_sequence"], t["claimant"], t["claim_type"]
        )
    if t["status"] == "Draft":
        t["title"] = (
            "#" + t["draft_number"]
            if t["draft_day"]
            else generated_title(
                t["ticket_number"] or tid, t["claimant"], t["claim_type"]
            )
        )
    t.pop("accounting_reviewer", None)
    t["archived"] = bool(t["archived"])
    t["provisional"] = bool(t["provisional"])
    for key in ("lines", "return_scope", "policy_snapshot"):
        t[key] = json.loads(t[key]) if t[key] else None
    if t["status"] == "Returned" and t["return_scope"]:
        # Older returns may have limited corrections to a particular expense.
        scope = t["return_scope"]
        scope["fields"] = list(
            dict.fromkeys([*scope["fields"], "lines", "attachments"])
        )
        scope["line_ids"] = []
    for index, line in enumerate(t["lines"]):
        line.setdefault("id", f"legacy-{tid}-{index}")
        line.setdefault("currency", "HKD")
        for key in ("original_amount", "rate", "rate_reference", "merchant"):
            line.setdefault(key, "")
    return t


def read_ticket(tid):
    row = db().execute(ticket_query() + " AND t.id=?", (g.user["id"], tid)).fetchone()
    if not row or (row["provisional"] and row["claimant_id"] != g.user["id"]):
        fail("Ticket not found.", 404)
    return decode_ticket(row)


def current(t, data):
    if data.get("revision") != t["revision"]:
        fail("This ticket changed. Reload and try again.", 409)


def selected_tickets(data):
    rows = data.get("tickets") if isinstance(data, dict) else None
    if not isinstance(rows, list) or not 1 <= len(rows) <= 100:
        fail("Select between 1 and 100 tickets.")
    seen = set()
    for row in rows:
        if not isinstance(row, dict) or any(
            type(row.get(k)) is not int or not 1 <= row[k] <= 2**63 - 1
            for k in ("id", "revision")
        ):
            fail("Invalid ticket selection.")
        if row["id"] in seen:
            fail("Duplicate ticket selection.")
        seen.add(row["id"])
    return rows


def visible_attachment_ids(tid):
    """Keep active files and originals replaced after the first submission.

    Draft removals/replacements remain stored for audit, but are not evidence
    merely because the ticket is submitted later.
    """
    return {
        row[0]
        for row in db().execute(
            """
        SELECT a.id FROM attachments a WHERE a.ticket_id=? AND (
            a.active=1 OR EXISTS (
                SELECT 1 FROM ticket_events e
                WHERE e.ticket_id=a.ticket_id AND e.kind='ATTACHMENT_READY'
                  AND CAST(json_extract(e.payload,'$.replaces_id') AS INTEGER)=a.id
                  AND e.revision > (SELECT MIN(s.revision) FROM ticket_events s
                      WHERE s.ticket_id=a.ticket_id AND s.kind='SUBMITTED')
            )
        )""",
            (tid,),
        )
    }


def company_options():
    return [
        dict(row) for row in db().execute("SELECT id,name FROM companies ORDER BY id")
    ]


def bump(t, **fields):
    fields["revision"] = t["revision"] + 1
    assignments = ",".join(k + "=?" for k in fields)
    db().execute(
        f"UPDATE tickets SET {assignments},updated_at=CURRENT_TIMESTAMP WHERE id=?",
        (*fields.values(), t["id"]),
    )
    t.update(fields)


def writable(t):
    if t["claimant_id"] != g.user["id"] or t["status"] not in ("Draft", "Returned"):
        fail("This ticket is not editable.", 403)


def atomic(fn):
    @wraps(fn)
    def wrapped(*args, **kwargs):
        conn = db()
        conn.execute("BEGIN IMMEDIATE")
        try:
            data = request.get_json(silent=True) or {}
            for field in (
                "title",
                "claim_type",
                "reason",
                "reference",
                "text",
                "evidence",
                "date",
                "week",
                "method",
                "outcome",
                "username",
                "department",
                "permission",
                "filename",
            ):
                if field in data and (
                    not isinstance(data[field], str) or len(data[field]) > 4000
                ):
                    fail("Invalid text field: " + field)
            for field in ("revision", "task_id", "operator_id", "user_id", "id"):
                if field in data and (type(data[field]) is not int or data[field] < 1):
                    fail("Invalid integer field: " + field)
            for field in ("fields", "nodes", "line_ids"):
                if field in data and (
                    not isinstance(data[field], list)
                    or not all(isinstance(x, str) for x in data[field])
                ):
                    fail("Invalid list field: " + field)
            key = request.headers.get("Idempotency-Key")
            if (
                request.endpoint
                in ("tickets.submit_collections", "management.upload_signed_report")
                and request.mimetype == "multipart/form-data"
            ):
                file = request.files.get("signed_report")
                if file is None:
                    fail("Select a signed report.")
                digest = hashlib.sha256(file.stream.read()).hexdigest()
                file.stream.seek(0)
                fingerprint = hashlib.sha256(
                    dumps(
                        [
                            request.path,
                            request.form.get("confirmation"),
                            file.filename,
                            digest,
                        ]
                    ).encode()
                ).hexdigest()
            else:
                fingerprint = hashlib.sha256(
                    request.path.encode() + request.get_data()
                ).hexdigest()
            if key:
                if len(key) > 100:
                    fail("Invalid idempotency key.")
                previous = conn.execute(
                    "SELECT * FROM idempotency WHERE actor_id=? AND key=?",
                    (g.user["id"], key),
                ).fetchone()
                if previous:
                    match = re.match(r"/api/v1/tickets/(\d+)", request.path)
                    if match:
                        read_ticket(int(match.group(1)))
                    if previous["request_hash"] != fingerprint:
                        fail("Idempotency key already used for different content.", 409)
                    conn.rollback()
                    return json.loads(previous["response"])
            result = fn(*args, **kwargs)
            if key:
                conn.execute(
                    "INSERT INTO idempotency VALUES (?,?,?,?)",
                    (g.user["id"], key, fingerprint, dumps(result)),
                )
            conn.commit()
            return result
        except Exception:
            conn.rollback()
            raise

    return wrapped


def normalize_lines(lines, strict=False):
    if not isinstance(lines, list) or len(lines) > 50 or (strict and not lines):
        fail("Enter between 1 and 50 expenses before submitting.")
    out = []
    total = Decimal(0)
    ids = set()
    for raw in lines:
        if not isinstance(raw, dict):
            fail("Invalid expense line.")
        line = {
            k: raw.get(k, "")
            for k in (
                "id",
                "date",
                "description",
                "merchant",
                "currency",
                "amount",
                "original_amount",
                "rate",
                "rate_reference",
            )
        }
        line["id"] = line["id"] or uuid.uuid4().hex
        if not all(isinstance(v, str) for v in line.values()) or line["id"] in ids:
            fail("Invalid or duplicate expense line.")
        ids.add(line["id"])
        line["currency"] = (line["currency"] or "HKD").upper()
        if (
            len(line["description"]) > 1000
            or len(line["merchant"]) > 200
            or len(line["rate_reference"]) > 1000
            or not re.fullmatch("[A-Z]{3}", line["currency"])
        ):
            fail("Invalid expense text or currency.")
        if line["date"]:
            try:
                date.fromisoformat(line["date"])
            except ValueError:
                fail("Invalid expense date.")
        if strict and (not line["date"] or not line["description"].strip()):
            fail("Every expense needs a date and description.")
        payout = raw.get("payout_currency", "HKD")
        if payout not in ("HKD", line["currency"]):
            fail("Choose HKD or the original currency for reimbursement.")
        if line["currency"] != "HKD":
            line["payout_currency"] = payout
            proof = raw.get("rate_file_id")
            if proof is not None:
                if type(proof) is not int or proof <= 0:
                    fail("Invalid exchange-rate file.")
                line["rate_file_id"] = proof
        if line["currency"] == "HKD":
            amount = money(line["amount"] or "0", positive=strict)
        elif line["original_amount"] and line["rate"]:
            for key in ("original_amount", "rate"):
                payout_decimal(line[key])
            amount = converted_hkd(
                money(line["original_amount"], positive=True, precision=False),
                money(line["rate"], positive=True, precision=False),
            )
            money(amount, positive=strict)
        else:
            if strict:
                fail(
                    "Foreign currency requires original amount, exchange rate and evidence/reference."
                )
            amount = Decimal(0)
        line["amount"] = str(amount.quantize(Decimal(".01")))
        total += amount
        out.append(line)
    money(total)
    return out, str(total.quantize(Decimal(".01")))


def route(t):
    kind = t["claim_type"]
    snapshot = t.get("policy_snapshot") or {}
    meta = snapshot.get("$workflow", {})
    if (
        t["workflow_revision"]
        and snapshot
        and meta.get("kind", kind) == kind
        and graphs.FIRST[kind] in snapshot
    ):
        policy = dict(snapshot)
        parents = meta.get("parents", graphs.default_edges(kind))
    else:
        row = (
            db()
            .execute(
                "SELECT definition,department FROM approval_policies WHERE claim_type=? AND department IN (?, '*') ORDER BY department='*' LIMIT 1",
                (kind, t["department"]),
            )
            .fetchone()
        )
        if not row:
            fail("Reviewer configuration is missing. Contact Accounting Admin.")
        policy = json.loads(row["definition"])
        published = graphs.workspace(kind, row["department"])["published"] or {}
        parents = published.get("parents", graphs.default_edges(kind))
        meta = {
            "kind": kind,
            "department": row["department"],
            "version": published.get("version", 0),
            "parents": parents,
        }
        if kind == "Others":
            applicant = t["claimant_id"]
            is_head = (
                db()
                .execute(
                    "SELECT 1 FROM users WHERE active=1 AND supervisor_id=? LIMIT 1",
                    (applicant,),
                )
                .fetchone()
            )
            head = (
                applicant
                if is_head
                else db()
                .execute("SELECT supervisor_id FROM users WHERE id=?", (applicant,))
                .fetchone()[0]
            )
            if not user_active(head):
                fail(
                    "Contact HR to assign an active department head to your account before submitting."
                )
            policy["Department Head"] = [head]
    parents = graphs.sequential_edges(kind, parents)
    policy["$workflow"] = {**meta, "kind": kind, "parents": parents}
    required = list(TopologicalSorter(parents).static_order())
    if t["claim_type"] == "Commuting":
        if t.get("arranger_id"):
            policy["Arranger"] = [t["arranger_id"]]
        elif t["status"] == "Draft" or not t["workflow_revision"]:
            fail("Select an Arranger before submitting.")
        elif t.get("policy_snapshot"):
            policy["Arranger"] = t["policy_snapshot"]["Arranger"]
    for node in required:
        users = policy.get(node, [])
        if not users or not all(isinstance(u, int) and user_active(u) for u in users):
            fail("Missing or inactive reviewer configuration: " + node)
        if node != "Department Head" and not any(u != t["claimant_id"] for u in users):
            fail("A non-claimant reviewer is required: " + node)
    return policy, required


def trip_review_total(lines):
    total = Decimal("0.00")
    for line in lines:
        assessment = line.get("assessment") or {}
        amount = assessment.get("eligible")
        if amount is None:
            amount = assessment.get("ceiling") or line["amount"]
        total += Decimal(amount)
    return total


def foreign_payout(lines):
    return any(line.get("payout_currency", "HKD") != "HKD" for line in lines)


def converted_hkd(amount, rate):
    with localcontext() as context:
        context.prec = max(
            28, len(amount.as_tuple().digits) + len(rate.as_tuple().digits) + 2
        )
        return (amount * rate).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)


def payout_decimal(value):
    if (
        not isinstance(value, str)
        or len(value) > 100
        or not re.fullmatch(r"(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)", value)
    ):
        fail("Enter a decimal payout amount.")
    return Decimal(value)


def approve_payouts(lines, amounts=None):
    if amounts is not None and (
        not isinstance(amounts, list) or len(amounts) != len(lines)
    ):
        fail("Enter one approved amount per expense.")
    approved = []
    total = Decimal("0.00")
    for index, line in enumerate(lines):
        code = line.get("payout_currency", "HKD")
        foreign = code != "HKD"
        cap = trip_review_total([line])
        if amounts is None:
            if foreign and cap < Decimal(line["amount"]):
                fail(
                    "Accounting must enter the foreign payout within the expense cap before final approval."
                )
            value = line["original_amount"] if foreign else str(cap)
        else:
            value = amounts[index]
        if amounts is not None:
            payout_decimal(value)
        amount = money(value, precision=not foreign)
        equivalent = converted_hkd(
            amount, Decimal(line["rate"]) if foreign else Decimal(1)
        )
        if amount and not equivalent:
            fail("Approved payout is below one HKD cent after conversion.")
        if line.get("assessment") and equivalent > cap:
            fail(f"Expense {index + 1} exceeds its HKD cap of {cap:.2f}.")
        total += equivalent
        approved.append(
            dict(
                id=line["id"],
                currency=code,
                amount=format(amount, "f") if foreign else str(equivalent),
                hkd=str(equivalent),
            )
        )
    money(total, positive=True)
    return approved, str(total)


def payout_totals(t, remaining=False):
    if not t.get("approved_payouts"):
        totals = {"HKD": t["approved_amount"]} if t.get("approved_amount") else {}
    else:
        amounts = {}
        for item in json.loads(t["approved_payouts"]):
            code = item["currency"]
            with localcontext() as context:
                context.prec = 120
                amounts[code] = amounts.get(code, Decimal(0)) + Decimal(item["amount"])
        totals = {code: format(value, "f") for code, value in amounts.items() if value}
    if remaining:
        for row in db().execute(
            "SELECT currency FROM payment_attempts WHERE ticket_id=? AND status='Succeeded'",
            (t["id"],),
        ):
            totals.pop(row[0], None)
    return totals


def advance(t, approved_node=None):
    tasks = [
        dict(r)
        for r in db().execute(
            "SELECT * FROM review_tasks WHERE ticket_id=? AND workflow_revision=?",
            (t["id"], t["workflow_revision"]),
        )
    ]
    snapshot = t.get("policy_snapshot") or {}
    if isinstance(snapshot, str):
        snapshot = json.loads(snapshot)
    parents = snapshot.get("$workflow", {}).get(
        "parents", graphs.default_edges(t["claim_type"])
    )
    if "parents" not in snapshot.get("$workflow", {}):
        # Pre-graph tickets retain the stage order stored at submission.
        parents = {
            task["node"]: [r["node"] for r in tasks if r["stage"] < task["stage"]]
            for task in tasks
        }
    complete = {r["node"] for r in tasks if r["status"] in ("Approved", "Exempt")}
    if len(complete) != len(tasks):
        from .insights import notify

        executive_opened = False
        for task in tasks:
            if (
                task["status"] != "Waiting"
                or not set(parents[task["node"]]) <= complete
            ):
                continue
            users = json.loads(task["assignees"])
            if not any(uid != t["claimant_id"] and user_active(uid) for uid in users):
                fail(
                    "An active non-claimant reviewer must be configured for "
                    + task["node"]
                )
            db().execute(
                "UPDATE review_tasks SET status='Pending' WHERE id=?", (task["id"],)
            )
            notify(
                t,
                [uid for uid in users if uid != t["claimant_id"]],
                "ACTION_REQUIRED",
                task["node"],
            )
            if task["node"] == "Executive":
                executive_opened = True
        if "Accounting" in complete and (
            executive_opened
            or approved_node == "Accounting"
            and any(
                r["node"] == "Executive" and r["status"] == "Pending" for r in tasks
            )
        ):
            notify(t, [t["claimant_id"]], "PRINT_SUMMARY", "Executive")
        return
    payable = t["approved_amount"] or t["claimed_amount"]
    if t["claim_type"] == "Trip / Car" and not t["approved_amount"]:
        assessments = [line.get("assessment") for line in t["lines"]]
        if any(assessments):
            payable = str(trip_review_total(t["lines"]))
            if Decimal(payable) == 0:
                fail("No eligible expense remains. Return the claim for correction.")
    payouts = t.get("approved_payouts")
    if foreign_payout(t["lines"]) and not payouts:
        approved, payable = approve_payouts(t["lines"])
        payouts = dumps(approved)
    bump(
        t,
        status="Awaiting payment",
        approved_payouts=payouts,
        payable_revision=t["payable_revision"] + 1,
        approved_amount=payable,
    )
    event(t, "READY_FOR_PAYMENT", {"amount": t["approved_amount"]})


def payout_permission(t):
    threshold = money(
        db()
        .execute("SELECT value FROM settings WHERE key='payout_threshold'")
        .fetchone()[0]
    )
    return (
        "PAYOUT_LOW"
        if money(t["approved_amount"] or t["claimed_amount"]) <= threshold
        else "PAYOUT_HIGH"
    )


def report_snapshot(batch_id, ticket_ids=None):
    if ticket_ids is None:
        ticket_ids = [
            r[0]
            for r in db().execute(
                "SELECT ticket_id FROM batch_memberships WHERE batch_id=? AND active=1",
                (batch_id,),
            )
        ]
    rows = [
        dict(r)
        for r in db().execute(
            "SELECT t.id,t.ticket_number,t.title,t.claim_type,u.username claimant,t.approved_amount,t.approved_payouts,t.payable_revision,t.status,s.signed_date FROM live_tickets t JOIN users u ON u.id=t.claimant_id LEFT JOIN signatures s ON s.ticket_id=t.id AND s.payable_revision=t.payable_revision WHERE t.id IN (SELECT value FROM json_each(?)) ORDER BY t.id",
            (dumps(sorted(ticket_ids)),),
        )
    ]
    evidence = {}
    for file in db().execute(
        "SELECT ticket_id,id FROM attachments WHERE active=1 AND ticket_id IN (SELECT value FROM json_each(?)) ORDER BY id",
        (dumps(sorted(ticket_ids)),),
    ):
        evidence.setdefault(file["ticket_id"], []).append(file["id"])
    for row in rows:
        if row.get("approved_payouts"):
            row["payouts"] = payout_totals(row)
        row.pop("approved_payouts", None)
        row["attachment_ids"] = evidence.get(row["id"], [])
    version = (
        db()
        .execute(
            "SELECT COALESCE(MAX(version),0)+1 FROM batch_reports WHERE batch_id=?",
            (batch_id,),
        )
        .fetchone()[0]
    )
    return (
        db()
        .execute(
            "INSERT INTO batch_reports(batch_id,version,snapshot) VALUES (?,?,?)",
            (batch_id, version, dumps(rows)),
        )
        .lastrowid
    )


def revise_reports(t):
    for row in (
        db()
        .execute(
            "SELECT batch_id FROM batch_memberships WHERE ticket_id=? AND active=1",
            (t["id"],),
        )
        .fetchall()
    ):
        report_snapshot(row[0])

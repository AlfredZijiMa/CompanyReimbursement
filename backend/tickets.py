import json
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from flask import Blueprint, g, request

from .attachment_storage import attachment_names
from .authorization import require_role
from .domain import (
    STATUSES,
    TYPES,
    DomainError,
    advance,
    approve_payouts,
    atomic,
    bump,
    can_settle,
    company_options,
    current,
    decode_ticket,
    draft_number,
    dumps,
    event,
    fail,
    foreign_payout,
    generated_title,
    grant,
    money,
    normalize_lines,
    payout_permission,
    payout_totals,
    read_ticket,
    report_snapshot,
    revise_reports,
    route,
    selected_tickets,
    ticket_query,
    trip_review_total,
    user_active,
    visible_attachment_ids,
    writable,
)
from .models import db
from .trip_policy import VERSION as TRIP_CAP_VERSION
from .trip_policy import assess as assess_trip

tickets = Blueprint("tickets", __name__, url_prefix="/api/v1/tickets")

RETURN_REASONS = {
    "documents": ("Insufficient supporting documents", "佐證文件不足"),
    "amount": ("Incorrect claim amount", "申報金額有誤"),
    "approval": ("Required approval missing", "未經相關負責人批准"),
    "other": ("Other", "其他"),
}


def responsible(t, tasks):
    if t["status"] in ("Draft", "Returned"):
        return ["Applicant"]
    if t["status"] in ("Awaiting payment", "Payment in progress"):
        return [payout_permission(t)]
    if t["status"] == "Paid":
        return []
    return [
        x["node"]
        for x in tasks
        if x["workflow_revision"] == t["workflow_revision"] and x["status"] == "Pending"
    ]


@tickets.errorhandler(DomainError)
def domain_error(e):
    return {"error": {"message": e.message}}, e.status


def detail(t):
    t["return_reasons"] = [
        {"code": code, "en": en, "zh": zh} for code, (en, zh) in RETURN_REASONS.items()
    ]
    t["companies"] = company_options()
    tid = t["id"]
    uid = g.user["id"]
    t["tasks"] = [
        dict(r)
        for r in db().execute(
            "SELECT * FROM review_tasks WHERE ticket_id=? ORDER BY id", (tid,)
        )
    ]
    for task in t["tasks"]:
        task["assignees"] = json.loads(task["assignees"])
        task["assigned_names"] = [
            db().execute("SELECT username FROM users WHERE id=?", (uid,)).fetchone()[0]
            for uid in task["assignees"]
        ]
    t["attachments"] = [
        dict(r)
        for r in db().execute(
            "SELECT a.id,a.filename,a.mime,a.size,a.uploader_id,u.username uploader,a.created_at,a.active,a.replaces_id,a.line_ids FROM attachments a JOIN users u ON u.id=a.uploader_id WHERE ticket_id=? ORDER BY a.id",
            (tid,),
        )
    ]
    visible_files = visible_attachment_ids(tid)
    t["attachments"] = [a for a in t["attachments"] if a["id"] in visible_files]
    names = attachment_names(db(), tid, t["attachments"])
    for a in t["attachments"]:
        a["line_ids"] = json.loads(a["line_ids"])
        a["filename"] = names[a["id"]]
    t["events"] = [
        {**dict(r), "payload": json.loads(r["payload"])}
        for r in db().execute(
            "SELECT e.*,u.username actor FROM ticket_events e JOIN users u ON u.id=e.actor_id WHERE ticket_id=? ORDER BY e.id",
            (tid,),
        )
    ]
    t["payments"] = [
        dict(r)
        for r in db().execute(
            "SELECT p.*,u.username operator FROM payment_attempts p JOIN users u ON u.id=p.operator_id WHERE ticket_id=? ORDER BY p.id",
            (tid,),
        )
    ]
    t["signatures"] = [
        dict(r)
        for r in db().execute(
            "SELECT s.*,u.username verifier FROM signatures s JOIN users u ON u.id=s.verifier_id WHERE ticket_id=?",
            (tid,),
        )
    ]
    t["uploads"] = [
        dict(r)
        for r in db().execute(
            "SELECT id,filename,status,error,actor_id,line_ids,replaces_id FROM upload_jobs WHERE ticket_id=? AND status NOT IN ('Ready','Removed')",
            (tid,),
        )
    ]
    for job in t["uploads"]:
        job["line_ids"] = json.loads(job["line_ids"])
    t["batches"] = [
        dict(r)
        for r in db().execute(
            "SELECT m.*,b.week,u.username operator FROM batch_memberships m JOIN weekly_batches b ON b.id=m.batch_id JOIN users u ON u.id=b.operator_id WHERE m.ticket_id=?",
            (tid,),
        )
    ]
    t["remaining_payouts"] = payout_totals(t, remaining=True)
    t["payouts"] = payout_totals(t)
    t["approved_payouts"] = (
        json.loads(t["approved_payouts"]) if t.get("approved_payouts") else []
    )
    t["payout_role"] = payout_permission(t)
    t["permissions"] = {
        "edit": t["claimant_id"] == uid and t["status"] in ("Draft", "Returned"),
        "accounting": grant("ACCOUNTING", t["department"]),
        "signature": grant("SIGNATURE", t["department"]),
        "payment": can_settle(t)
        if t["status"] == "Payment in progress"
        else grant(t["payout_role"], t["department"]),
        "batch": grant("BATCH", t["department"]),
    }
    t["current_step"] = ", ".join(responsible(t, t["tasks"]))
    t["permissions"]["recall"] = t["claimant_id"] == uid and can_recall(t)
    t["attachment_count"] = sum(a["active"] for a in t["attachments"])
    return t


@tickets.get("")
@require_role()
def listing():
    visible = []
    pending = {}
    for task in db().execute(
        "SELECT rt.* FROM review_tasks rt JOIN live_tickets t ON t.id=rt.ticket_id AND t.workflow_revision=rt.workflow_revision WHERE rt.status='Pending'"
    ):
        pending.setdefault(task["ticket_id"], []).append(dict(task))
    attachments = dict(
        db().execute(
            "SELECT ticket_id,count(*) FROM attachments WHERE active=1 GROUP BY ticket_id"
        )
    )
    accounting = {
        r[0]
        for r in db().execute(
            "SELECT department FROM operational_grants WHERE user_id=? AND permission='ACCOUNTING'",
            (g.user["id"],),
        )
    }
    claimant_terms = {
        value.strip().casefold()
        for value in request.args.getlist("claimant")
        if value.strip()
    }
    if len(claimant_terms) > 1 and not accounting:
        fail("Multiple claimant filters require Accounting permission.", 403)
    departments = set()
    for row in db().execute(
        ticket_query() + " AND NOT provisional ORDER BY t.updated_at DESC,t.id DESC",
        (g.user["id"],),
    ):
        t = decode_ticket(row)
        tasks = pending.get(t["id"], [])
        t["assigned"] = any(g.user["id"] in json.loads(r["assignees"]) for r in tasks)
        steps = responsible(t, tasks)
        t["current_step"] = ", ".join(steps)
        t["attachment_count"] = attachments.get(t["id"], 0)
        view = request.args.get("view", "mine")
        if view == "mine" and t["claimant_id"] != g.user["id"]:
            continue
        if view == "review" and not (t["assigned"] or row["accounting_reviewer"]):
            continue
        if (
            view == "accounting"
            and "*" not in accounting
            and t["department"] not in accounting
        ):
            continue
        departments.add(t["department"])
        search = request.args.get("search", "").casefold()
        if (
            search
            not in " ".join(
                str(v)
                for v in [
                    t["id"],
                    t["ticket_number"] or "",
                    t["title"],
                    t["claimant"],
                    *[
                        x.get(k, "")
                        for x in t["lines"]
                        for k in ("merchant", "description")
                    ],
                ]
            ).casefold()
        ):
            continue
        if claimant_terms and not any(
            term in t["claimant"].casefold() for term in claimant_terms
        ):
            continue
        if any(
            request.args.getlist(key) and str(t[field]) not in request.args.getlist(key)
            for key, field in [("type", "claim_type"), ("department", "department")]
        ):
            continue
        if request.args.getlist("step") and not any(
            step in request.args.getlist("step") for step in steps
        ):
            continue
        if request.args.get("assigned") == "1" and not t["assigned"]:
            continue
        submitted = (
            (
                datetime.fromisoformat(t["submitted_at"]).replace(tzinfo=timezone.utc)
                + __import__("datetime").timedelta(hours=8)
            )
            .date()
            .isoformat()
            if t["submitted_at"]
            else ""
        )
        if request.args.get("from") and (
            not submitted or submitted < request.args["from"]
        ):
            continue
        if request.args.get("to") and (not submitted or submitted > request.args["to"]):
            continue
        if request.args.get("min") and money(t["claimed_amount"]) < money(
            request.args["min"]
        ):
            continue
        if request.args.get("max") and money(t["claimed_amount"]) > money(
            request.args["max"]
        ):
            continue
        visible.append(t)

    def list_status(t):
        return "Archived" if t["archived"] else t["status"]

    counts = {s: 0 for s in [*STATUSES, "Archived"]}
    for t in visible:
        counts[list_status(t)] += 1
    counts["All"] = len(visible)
    statuses = request.args.getlist("status")
    rows = [t for t in visible if not statuses or list_status(t) in statuses]
    try:
        size = int(request.args.get("size", "20"))
        page = max(1, int(request.args.get("page", "1")))
    except ValueError:
        fail("Invalid pagination.")
    if size not in (20, 50, 100):
        fail("Invalid page size.")
    return {
        "tickets": rows[(page - 1) * size : page * size],
        "total": len(rows),
        "counts": counts,
        "page": page,
        "size": size,
        "departments": sorted(departments),
    }


@tickets.get("/<int:tid>")
@require_role()
def get_ticket(tid):
    return detail(read_ticket(tid))


@tickets.get("/<int:tid>/summary")
@require_role()
def applicant_summary(tid):
    db().execute("BEGIN")
    t = read_ticket(tid)
    if t["claimant_id"] != g.user["id"]:
        fail("Only the applicant can print the ticket summary.", 403)
    if not t["workflow_revision"] or t["status"] in ("Draft", "Returned"):
        fail("Submit the latest version before printing the summary.", 409)
    return detail(t)


def can_recall(t):
    return (
        t["status"] == "Pending approval"
        and not db()
        .execute(
            """SELECT 1 FROM review_tasks
        WHERE ticket_id=? AND workflow_revision=? AND (decision_actor IS NOT NULL OR status IN ('Approved','Returned'))
        LIMIT 1""",
            (t["id"], t["workflow_revision"]),
        )
        .fetchone()
    )


@tickets.post("/<int:tid>/recall")
@require_role()
@atomic
def recall(tid):
    t = read_ticket(tid)
    if t["claimant_id"] != g.user["id"]:
        fail("Only the applicant can recall this ticket.", 403)
    current(t, request.get_json() or {})
    if not can_recall(t):
        fail(
            "Recall is available only before the first approval in this submission.",
            409,
        )
    db().execute(
        """UPDATE review_tasks SET status='Recalled' WHERE ticket_id=? AND workflow_revision=?
        AND status IN ('Pending','Waiting')""",
        (tid, t["workflow_revision"]),
    )
    bump(t, status="Draft", return_scope=None, policy_snapshot=None)
    event(t, "RECALLED", {"workflow_revision": t["workflow_revision"]})
    return detail(read_ticket(tid))


@tickets.post("/<int:tid>/archive")
@require_role()
@atomic
def archive(tid):
    archive_ticket(tid, request.get_json() or {})
    return detail(read_ticket(tid))


@tickets.post("/archive")
@require_role()
@atomic
def archive_selection():
    for row in selected_tickets(request.get_json()):
        archive_ticket(row["id"], row)
    return {"ok": True}


def archive_ticket(tid, data):
    t = read_ticket(tid)
    if t["claimant_id"] != g.user["id"]:
        fail("Only the applicant can archive this ticket.", 403)
    current(t, data)
    if t["status"] != "Paid":
        fail("Only paid tickets can be archived.", 409)
    if not t["archived"]:
        event(t, "ARCHIVED", {})


@tickets.post("")
@require_role()
@atomic
def create():
    # Company 1 is the FACET entry established by migration 019. Its title is editable.
    company = db().execute("SELECT id,name FROM companies WHERE id=1").fetchone()
    if not company:
        fail("Default company is unavailable.", 409)
    tid = (
        db()
        .execute(
            "INSERT INTO tickets(claimant_id,claimant_department,company_id,company_name) VALUES (?,?,?,?)",
            (g.user["id"], g.user["department"], company["id"], company["name"]),
        )
        .lastrowid
    )
    day = (
        db()
        .execute(
            "SELECT strftime('%Y%m%d',updated_at,'+8 hours') FROM tickets WHERE id=?",
            (tid,),
        )
        .fetchone()[0]
    )
    sequence = (
        db()
        .execute(
            "SELECT COALESCE(MAX(draft_sequence),0)+1 FROM tickets WHERE draft_created_day=?",
            (day,),
        )
        .fetchone()[0]
    )
    number = draft_number(day, sequence, g.user["username"], "Others")
    db().execute(
        "UPDATE tickets SET draft_created_day=?,draft_sequence=?,draft_number=?,title=? WHERE id=?",
        (day, sequence, number, "#" + number, tid),
    )
    t = read_ticket(tid)
    event(t, "CREATED", {})
    return detail(read_ticket(tid))


@tickets.post("/<int:tid>/delete")
@require_role()
@atomic
def delete_draft(tid):
    t = read_ticket(tid)
    if t["claimant_id"] != g.user["id"]:
        fail("Only the claimant can delete this draft.", 403)
    if (request.get_json() or {}).get("only_provisional") and not t["provisional"]:
        fail("This draft has already been saved.", 409)
    current(t, request.get_json() or {})
    if t["status"] != "Draft":
        fail("Only draft tickets can be deleted.", 409)
    # Keep the permanent ID and append-only history; all ticket/file access
    # goes through read_ticket, so deleted drafts cannot be opened or changed.
    bump(t, deleted_at=datetime.now(timezone.utc).isoformat(), deleted_by=g.user["id"])
    db().execute(
        "UPDATE upload_jobs SET status='Removed' WHERE ticket_id=? AND status!='Ready'",
        (tid,),
    )
    event(t, "DRAFT_DELETED", {"title": t["title"]})
    return {"ok": True, "id": tid}


@tickets.post("/<int:tid>")
@require_role()
@atomic
def save(tid):
    t = read_ticket(tid)
    data = request.get_json() or {}
    current(t, data)
    writable(t)
    kind = data.get("claim_type")
    if not isinstance(kind, str) or kind not in TYPES:
        fail("Invalid claim type.")
    if t["draft_day"]:
        title = "#" + draft_number(
            t["draft_day"], t["draft_sequence"], t["claimant"], kind
        )
    else:
        title = (
            generated_title(t["ticket_number"] or tid, t["claimant"], kind)
            if t["status"] == "Draft" or kind != t["claim_type"]
            else t["title"]
        )
    company_id = data.get("company_id", t["company_id"])
    company_name = t["company_name"]
    if company_id is not None and (
        type(company_id) is not int or not 1 <= company_id <= 2**63 - 1
    ):
        fail("Choose a valid company.")
    if company_id != t["company_id"]:
        if (
            t["status"] == "Returned"
            and t["company_id"] is not None
            and "company_id" not in t["return_scope"]["fields"]
        ):
            fail("Company is outside the correction scope.", 403)
        selected = (
            db()
            .execute("SELECT name FROM companies WHERE id=?", (company_id,))
            .fetchone()
        )
        if not selected:
            fail("Choose a valid company.")
        company_name = selected["name"]
    arranger = (
        data.get("arranger_id", t.get("arranger_id")) if kind == "Commuting" else None
    )
    if arranger is not None and (
        type(arranger) is not int
        or arranger == t["claimant_id"]
        or not user_active(arranger)
    ):
        fail("Choose an active Arranger other than the claimant.")
    for_upload = data.get("for_upload") is True
    if not for_upload and kind == "Commuting" and arranger is None:
        fail("Select an Arranger for this Commuting ticket.")
    raw_lines = data.get("lines", [])
    lines, total = normalize_lines(raw_lines, strict=bool(raw_lines) and not for_upload)
    if kind == "Trip / Car":
        assess_trip(lines, raw_lines)
        if not for_upload and any(not line["trip"]["category"] for line in lines):
            fail("Choose an expense category for every Trip / Car expense.")
    if t["status"] == "Returned":
        fields = t["return_scope"]["fields"]
        if data.get("title", title) not in (title, t["title"]):
            fail("The ticket title is generated automatically.", 403)
        if kind != t["claim_type"] and "claim_type" not in fields:
            fail("Claim type is outside the correction scope.", 403)
        if arranger != t.get("arranger_id") and not set(fields) & {
            "arranger_id",
            "claim_type",
        }:
            fail("Arranger is outside the correction scope.", 403)
    removed_ids = {line["id"] for line in t["lines"]} - {line["id"] for line in lines}
    receipts = {
        r["id"]: json.loads(r["line_ids"])
        for r in db().execute(
            "SELECT id,line_ids FROM attachments WHERE ticket_id=? AND active=1", (tid,)
        )
    }
    for raw, line in zip(data.get("lines", []), lines):
        lid = line["id"]
        if "receipt_ids" in raw:
            targets = raw["receipt_ids"]
        elif "receipt_id" in raw:
            targets = [raw["receipt_id"]]
        else:
            continue
        if (
            not isinstance(targets, list)
            or len(targets) > len(receipts)
            or any(type(aid) is not int or aid not in receipts for aid in targets)
            or len(set(targets)) != len(targets)
        ):
            fail("Select active supporting files from this ticket.")
        if len(targets) > 20:
            fail("Maximum 20 attachments per expense.")
        for aid, links in receipts.items():
            if (lid in links) != (aid in targets):
                if aid in targets:
                    links.append(lid)
                else:
                    links.remove(lid)
                db().execute(
                    "UPDATE attachments SET line_ids=? WHERE id=?", (dumps(links), aid)
                )
                event(
                    t, "ATTACHMENT_CHANGED", {"id": aid, "change": {"line_ids": links}}
                )
    draft_fields = {"draft_number": title[1:]} if t["draft_day"] else {}
    bump(
        t,
        **draft_fields,
        title=title,
        claim_type=kind,
        lines=dumps(lines),
        claimed_amount=total,
        arranger_id=arranger,
        company_id=company_id,
        company_name=company_name,
    )
    if removed_ids:
        for attachment in (
            db()
            .execute(
                "SELECT id,line_ids FROM attachments WHERE ticket_id=? AND active=1",
                (tid,),
            )
            .fetchall()
        ):
            before = json.loads(attachment["line_ids"])
            remaining = [line_id for line_id in before if line_id not in removed_ids]
            if remaining != before:
                db().execute(
                    "UPDATE attachments SET line_ids=? WHERE id=?",
                    (dumps(remaining), attachment["id"]),
                )
                event(
                    t,
                    "ATTACHMENT_CHANGED",
                    {
                        "id": attachment["id"],
                        "before_links": before,
                        "change": {"line_ids": remaining},
                    },
                )
    staged = t["provisional"] and data.get("for_upload") is True
    event(
        t,
        "DRAFT_STAGED" if staged else "DRAFT_SAVED",
        {
            "title": title,
            "lines": lines,
            "claimed_amount": total,
            "arranger_id": arranger,
            "company_id": company_id,
            "company_name": company_name,
        },
    )
    return detail(read_ticket(tid))


@tickets.post("/<int:tid>/trip-preview")
@require_role()
def trip_preview(tid):
    writable(read_ticket(tid))
    raw = (request.get_json() or {}).get("lines", [])
    lines, _ = normalize_lines(raw, strict=True)
    assess_trip(lines, raw)
    return {"lines": lines}


@tickets.post("/<int:tid>/submit")
@require_role()
@atomic
def submit(tid):
    t = read_ticket(tid)
    data = request.get_json() or {}
    current(t, data)
    writable(t)
    enabled = (
        db()
        .execute(
            "SELECT value FROM settings WHERE key=?",
            ("workflow_enabled:" + t["claim_type"],),
        )
        .fetchone()
    )
    if t["status"] == "Draft" and enabled and enabled[0] == "0":
        fail(
            "New submissions for this reimbursement type are disabled. Contact Accounting Admin.",
            409,
        )
    if not t["company_id"]:
        fail("Choose a company before submitting.")
    lines, total = normalize_lines(t["lines"], True)
    proof_links = {
        row["id"]: json.loads(row["line_ids"])
        for row in db().execute(
            "SELECT id,line_ids FROM attachments WHERE ticket_id=? AND active=1", (tid,)
        )
    }
    for number, line in enumerate(lines, 1):
        if line["currency"] != "HKD" and line["id"] not in proof_links.get(
            line.get("rate_file_id"), []
        ):
            fail(f"Expense {number} requires a linked exchange-rate proof file.")
    if t["claim_type"] == "Trip / Car":
        assess_trip(lines, t["lines"], submitting=True)
        if any(not line["trip"]["category"] for line in lines):
            fail("Choose an expense category for every Trip / Car expense.")
        eligible = [line["assessment"]["eligible"] for line in lines]
        if all(amount is not None and Decimal(amount) == 0 for amount in eligible):
            fail(
                "This claim has no eligible expenses. Check the amounts and policy details before submitting."
            )
    if (
        db()
        .execute(
            "SELECT 1 FROM upload_jobs WHERE ticket_id=? AND status NOT IN ('Ready','Removed')",
            (tid,),
        )
        .fetchone()
    ):
        fail("Retry or remove all failed and unfinished uploads before submission.")
    policy, nodes = route(t)
    old_revision = t["workflow_revision"]
    new_revision = old_revision + 1
    parents = policy["$workflow"]["parents"]
    stages = {}
    for node in nodes:
        stages[node] = 1 + max((stages[p] for p in parents[node]), default=-1)
        assignees = policy[node]
        exempt = node == "Department Head" and t["claimant_id"] in assignees
        status = "Exempt" if exempt else "Waiting"
        reason = "Department Head self-review exemption." if exempt else None
        db().execute(
            "INSERT INTO review_tasks(ticket_id,workflow_revision,node,assignees,stage,status,reason) VALUES (?,?,?,?,?,?,?)",
            (tid, new_revision, node, dumps(assignees), stages[node], status, reason),
        )
    submitted = datetime.now(timezone.utc)
    if t["draft_number"] and not t["ticket_number"] and not old_revision:
        sequence = (
            db()
            .execute(
                """UPDATE company_ticket_sequences SET last_number=last_number+1
            WHERE company_id=? AND last_number<999999 RETURNING prefix,last_number""",
                (t["company_id"],),
            )
            .fetchone()
        )
        if sequence is None:
            fail(
                "No ticket number is available for this company. Contact Accounting Admin.",
                409,
            )
        t["ticket_number"] = f"{sequence['prefix']}{sequence['last_number']:06d}"
        t["title"] = generated_title(t["ticket_number"], t["claimant"], t["claim_type"])
    bump(
        t,
        status="Pending approval",
        ticket_number=t["ticket_number"],
        title=t["title"],
        lines=dumps(lines),
        claimed_amount=total,
        workflow_revision=new_revision,
        return_scope=None,
        policy_snapshot=dumps(policy),
        approved_amount=None,
        approved_payouts=None,
        submitted_at=t["submitted_at"] or submitted.strftime("%Y-%m-%d %H:%M:%S"),
    )
    links = {
        row["id"]: json.loads(row["line_ids"])
        for row in db().execute(
            "SELECT id,line_ids FROM attachments WHERE ticket_id=? AND active=1", (tid,)
        )
    }
    db().execute(
        "INSERT INTO ticket_revisions(ticket_id,revision,snapshot) VALUES (?,?,?)",
        (tid, t["revision"], dumps({**t, "attachment_links": links})),
    )
    event(
        t,
        "RESUBMITTED" if old_revision else "SUBMITTED",
        {"workflow_revision": new_revision, "affected_nodes": sorted(nodes)},
    )
    advance(t)
    return detail(read_ticket(tid))


@tickets.post("/<int:tid>/decision")
@require_role()
@atomic
def decision(tid):
    t = read_ticket(tid)
    data = request.get_json() or {}
    current(t, data)
    task = (
        db()
        .execute(
            "SELECT * FROM review_tasks WHERE id=? AND ticket_id=? AND workflow_revision=? AND status='Pending'",
            (data.get("task_id"), tid, t["workflow_revision"]),
        )
        .fetchone()
    )
    if (
        t["status"] != "Pending approval"
        or not task
        or g.user["id"] not in json.loads(task["assignees"])
        or g.user["id"] == t["claimant_id"]
    ):
        fail("No assigned review action is available.", 403)
    action = data.get("action")
    reason = data.get("reason", "")
    expected = "ready" if task["node"] == "Final Accounting" else "approve"
    if action not in (expected, "return"):
        fail("Invalid review action.")
    if action == "return":
        fields = data.get("fields", [])
        valid_nodes = [
            r[0]
            for r in db().execute(
                "SELECT node FROM review_tasks WHERE ticket_id=? AND workflow_revision=?",
                (tid, t["workflow_revision"]),
            )
        ]
        category = data.get("reason_category")
        if not isinstance(category, str) or category not in RETURN_REASONS:
            fail("Select a return reason.")
        if category == "other":
            if not reason.strip():
                fail("Explain why the ticket is being returned.")
        else:
            reason = " / ".join(RETURN_REASONS[category])
        if not isinstance(fields, list) or not set(fields) <= {
            "company_id",
            "claim_type",
            "lines",
            "attachments",
            "arranger_id",
        }:
            fail("Invalid correction fields.")
        fields = list(dict.fromkeys([*fields, "lines", "attachments"]))
        reason = reason.strip()
        if "arranger_id" in fields and t["claim_type"] != "Commuting":
            fail("Arranger applies only to Commuting.")
        scope = {
            "fields": fields,
            "line_ids": [],
            "nodes": valid_nodes,
            "reason": reason,
            "reason_category": category,
            "all_reviews": True,
        }
        bump(t, status="Returned", return_scope=dumps(scope))
        event(t, "RETURNED", scope)
    else:
        bump(t)
        event(
            t,
            "ACCOUNTING_READY" if action == "ready" else "APPROVED",
            {"node": task["node"], "reason": reason},
        )
    db().execute(
        "UPDATE review_tasks SET status=?,decision_actor=?,decided_at=CURRENT_TIMESTAMP,reason=? WHERE id=?",
        (
            "Returned" if action == "return" else "Approved",
            g.user["id"],
            reason,
            task["id"],
        ),
    )
    if action != "return":
        advance(t, task["node"])
    return detail(read_ticket(tid))


@tickets.post("/<int:tid>/comment")
@require_role()
@atomic
def comment(tid):
    t = read_ticket(tid)
    data = request.get_json() or {}
    current(t, data)
    if t["status"] == "Pending approval":
        fail("This ticket is not editable.", 403)
    if t["status"] == "Paid":
        fail("Paid tickets are read-only.", 409)
    text = data.get("text", "")
    if not isinstance(text, str) or not text.strip() or len(text) > 4000:
        fail("Comment must contain 1–4,000 characters.")
    bump(t)
    event(t, "COMMENT", {"text": text})
    return detail(read_ticket(tid))


@tickets.post("/<int:tid>/adjust")
@require_role()
@atomic
def adjust(tid):
    t = read_ticket(tid)
    data = request.get_json() or {}
    current(t, data)
    if not grant("ACCOUNTING", t["department"]):
        fail("Accounting permission required.", 403)
    if t["status"] not in ("Pending approval", "Awaiting payment"):
        fail("Amount cannot be corrected in this state.", 409)
    if (
        db()
        .execute(
            "SELECT 1 FROM payment_attempts WHERE ticket_id=? AND status='Succeeded'",
            (tid,),
        )
        .fetchone()
    ):
        fail("Adjustments are locked after a successful payment.", 409)
    approved = None
    if foreign_payout(t["lines"]):
        if not isinstance(data.get("amounts"), list):
            fail("Enter approved payouts per expense.")
        approved, amount = approve_payouts(t["lines"], data["amounts"])
    else:
        amount = str(money(data.get("amount"), positive=True).quantize(Decimal(".01")))
    if not data.get("reason", "").strip() or data.get("reconfirmed") is not True:
        fail("A correction reason and reconfirmation are required.")
    if t["claim_type"] == "Trip / Car" and any(
        line.get("assessment", {}).get("version") == TRIP_CAP_VERSION
        for line in t["lines"]
    ):
        maximum = trip_review_total(t["lines"])
        if Decimal(amount) > maximum:
            fail(
                f"The reviewed total cannot exceed HKD {maximum:.2f} under the numeric caps."
            )
    before = t["approved_amount"] or t["claimed_amount"]
    bump(
        t,
        approved_amount=amount,
        approved_payouts=dumps(approved) if approved else None,
        payable_revision=t["payable_revision"] + 1,
    )
    event(
        t,
        "ACCOUNTING_CORRECTION",
        {
            "before": before,
            "after": amount,
            "payouts": approved,
            "reason": data["reason"],
            "reconfirmed": True,
            "retained_reviews": "HR, Arranger, Department Head and Executive decisions remain effective; claim content unchanged.",
        },
    )
    for m in (
        db()
        .execute(
            "SELECT m.id,m.batch_id,b.operator_id FROM batch_memberships m JOIN weekly_batches b ON b.id=m.batch_id WHERE ticket_id=? AND active=1",
            (tid,),
        )
        .fetchall()
    ):
        authorized = (
            db()
            .execute(
                "SELECT 1 FROM operational_grants WHERE user_id=? AND permission=? AND department IN ('*',?)",
                (m["operator_id"], payout_permission(t), t["department"]),
            )
            .fetchone()
        )
        db().execute(
            "UPDATE batch_memberships SET active=?,payable_revision=? WHERE id=?",
            (int(bool(authorized)), t["payable_revision"], m["id"]),
        )
        report_snapshot(m["batch_id"])
    return detail(read_ticket(tid))


@tickets.post("/<int:tid>/signature")
@require_role()
@atomic
def signature(tid):
    t = read_ticket(tid)
    data = request.get_json() or {}
    current(t, data)
    if not grant("SIGNATURE", t["department"]):
        fail("Signature verification permission required.", 403)
    if t["status"] != "Awaiting payment" or data.get("verified") is not True:
        fail("Verify paper signature for an awaiting-payment ticket.")
    try:
        date.fromisoformat(data.get("date", ""))
    except ValueError:
        fail("Valid signature date required.")
    if not data.get("reference", "").strip():
        fail("Paper acknowledgement reference is required.")
    if (
        db()
        .execute(
            "SELECT 1 FROM signatures WHERE ticket_id=? AND payable_revision=?",
            (tid, t["payable_revision"]),
        )
        .fetchone()
    ):
        fail("Signature already verified for this payable revision.", 409)
    db().execute(
        "INSERT INTO signatures(ticket_id,payable_revision,verifier_id,signed_date,reference) VALUES (?,?,?,?,?)",
        (tid, t["payable_revision"], g.user["id"], data["date"], data["reference"]),
    )
    bump(t)
    event(
        t,
        "SIGNATURE_VERIFIED",
        {"payable_revision": t["payable_revision"], "reference": data["reference"]},
    )
    revise_reports(t)
    return detail(read_ticket(tid))


@tickets.post("/<int:tid>/payment")
@require_role()
@atomic
def payment(tid):
    t = read_ticket(tid)
    data = request.get_json() or {}
    current(t, data)
    record_payment(t, data)
    revise_reports(t)
    return detail(read_ticket(tid))


def record_payment(t, data):
    tid = t["id"]
    if not grant(payout_permission(t), t["department"]):
        fail("Assigned payout permission required.", 403)
    if t["status"] != "Awaiting payment":
        fail("Ticket is not ready for a payment attempt.", 409)
    if (
        not db()
        .execute(
            "SELECT 1 FROM signatures WHERE ticket_id=? AND payable_revision=?",
            (tid, t["payable_revision"]),
        )
        .fetchone()
    ):
        fail("Verify the paper signature against the current payable revision first.")
    due = payout_totals(t, remaining=True)
    code = data.get("currency", "HKD" if not t.get("approved_payouts") else None)
    if not isinstance(code, str) or code not in due:
        fail("Select an unpaid currency.")
    entered = money(data.get("amount")) if code == "HKD" else data.get("amount")
    if entered != (Decimal(due[code]) if code == "HKD" else due[code]):
        fail("Payment must equal the approved amount for this currency.")
    if (
        data.get("method") not in ("Cash", "Bank transfer")
        or not data.get("reference", "").strip()
    ):
        fail("Payment method and reference required.")
    try:
        date.fromisoformat(data.get("date", ""))
    except ValueError:
        fail("Valid payment date required.")
    success = data.get("cash_success") is True and data["method"] == "Cash"
    if success and not data.get("evidence", "").strip():
        fail("Cash handover evidence/reference is required.")
    cursor = db().execute(
        "INSERT INTO payment_attempts(ticket_id,payable_revision,amount,operator_id,method,payment_date,reference,status,evidence,resolved_at,currency) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (
            tid,
            t["payable_revision"],
            due[code],
            g.user["id"],
            data["method"],
            data["date"],
            data["reference"],
            "Succeeded" if success else "Pending",
            data.get("evidence", ""),
            datetime.now(timezone.utc).isoformat() if success else None,
            code,
        ),
    )
    bump(
        t,
        status=("Paid" if len(due) == 1 else "Awaiting payment")
        if success
        else "Payment in progress",
        retry_required=0,
    )
    event(
        t,
        "PAYMENT_RECORDED",
        {
            "attempt_id": cursor.lastrowid,
            "status": t["status"],
            "currency": code,
            "amount": due[code],
            "payout_role": payout_permission(t),
            "payable_revision": t["payable_revision"],
        },
    )


@tickets.post("/<int:tid>/settlement")
@require_role()
@atomic
def settlement(tid):
    t = read_ticket(tid)
    data = request.get_json() or {}
    current(t, data)
    resolve_payment(t, data)
    revise_reports(t)
    return detail(read_ticket(tid))


@tickets.post("/<int:tid>/collection")
@require_role()
@atomic
def confirm_collection(tid):
    t = read_ticket(tid)
    data = request.get_json() or {}
    current(t, data)
    if data.get("signed_and_collected") is not True:
        fail("Confirm that the applicant signed the summary and received payment.")
    collect_ticket(t)
    save_collection_reports([tid])
    return detail(read_ticket(tid))


@tickets.post("/collections")
@require_role()
@atomic
def submit_collections():
    signed_file = None
    if request.mimetype == "multipart/form-data":
        try:
            data = json.loads(request.form.get("confirmation", ""))
        except ValueError:
            fail("Invalid collection confirmation.")
        signed_file = request.files.get("signed_report")
    else:
        data = request.get_json() or {}
    if not isinstance(data, dict):
        fail("Invalid collection confirmation.")
    rows = data.get("tickets")
    if (
        not isinstance(rows, list)
        or not rows
        or data.get("signed_and_collected") is not True
    ):
        fail("Select collected tickets and confirm receipt.")
    selected = set()
    for row in rows:
        if (
            not isinstance(row, dict)
            or type(row.get("id")) is not int
            or type(row.get("revision")) is not int
            or row["id"] in selected
        ):
            fail("Invalid ticket selection.")
        t = read_ticket(row["id"])
        current(t, row)
        collect_ticket(t)
        selected.add(t["id"])
    report_id = save_collection_reports(selected)
    if signed_file is not None:
        from .signed_reports import attach_signed_file

        attach_signed_file(report_id, signed_file)
    return {"paid": len(selected)}


def save_collection_reports(ticket_ids):
    today = datetime.now(timezone(timedelta(hours=8))).date()
    week = (today - timedelta(days=today.weekday())).isoformat()
    operator = g.user["id"]
    db().execute(
        "INSERT OR IGNORE INTO weekly_batches(week,operator_id) VALUES (?,?)",
        (week, operator),
    )
    bid = (
        db()
        .execute(
            "SELECT id FROM weekly_batches WHERE week=? AND operator_id=?",
            (week, operator),
        )
        .fetchone()[0]
    )
    db().execute(
        """INSERT INTO batch_memberships(batch_id,ticket_id,payable_revision)
        SELECT ?,id,payable_revision FROM tickets t WHERE id IN (SELECT value FROM json_each(?))
        AND NOT EXISTS (SELECT 1 FROM batch_memberships m WHERE m.ticket_id=t.id AND m.active=1)""",
        (bid, dumps(sorted(ticket_ids))),
    )
    return report_snapshot(bid, ticket_ids)


def collect_ticket(t):
    tid = t["id"]
    evidence = "Dispatcher confirmed that the applicant signed the payment summary and received payment."
    if t["status"] == "Payment in progress":
        if len(payout_totals(t, remaining=True)) > 1:
            fail(
                "Resolve the pending payment before confirming the other currencies.",
                409,
            )
        return resolve_payment(t, {"outcome": "Succeeded", "evidence": evidence})
    if t["status"] != "Awaiting payment":
        fail("Ticket is not awaiting payment.", 409)
    if not grant(payout_permission(t), t["department"]):
        fail("Assigned payout permission required.", 403)
    signed_date = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    reference = "Signed dispatch summary #" + str(t["ticket_number"] or tid)
    if (
        not db()
        .execute(
            "SELECT 1 FROM signatures WHERE ticket_id=? AND payable_revision=?",
            (tid, t["payable_revision"]),
        )
        .fetchone()
    ):
        db().execute(
            "INSERT INTO signatures(ticket_id,payable_revision,verifier_id,signed_date,reference) VALUES (?,?,?,?,?)",
            (tid, t["payable_revision"], g.user["id"], signed_date, reference),
        )
        event(
            t,
            "SIGNATURE_VERIFIED",
            {"payable_revision": t["payable_revision"], "reference": reference},
        )
    for code, amount in payout_totals(t, remaining=True).items():
        record_payment(
            t,
            {
                "amount": amount,
                "currency": code,
                "method": "Cash",
                "cash_success": True,
                "reference": reference,
                "date": signed_date,
                "evidence": evidence,
            },
        )


def resolve_payment(t, data):
    tid = t["id"]
    if not can_settle(t):
        fail(
            "The original payout operator with active payout permission must resolve this attempt.",
            403,
        )
    if t["status"] != "Payment in progress":
        fail("No unresolved payment attempt.", 409)
    if (
        data.get("outcome") not in ("Succeeded", "Failed")
        or not data.get("evidence", "").strip()
    ):
        fail("Outcome and settlement evidence/reference are required.")
    pending = (
        db()
        .execute(
            "SELECT id,currency FROM payment_attempts WHERE ticket_id=? AND status='Pending'",
            (tid,),
        )
        .fetchone()
    )
    db().execute(
        "UPDATE payment_attempts SET status=?,evidence=?,resolved_at=CURRENT_TIMESTAMP WHERE ticket_id=? AND status='Pending'",
        (data["outcome"], data["evidence"], tid),
    )
    bump(
        t,
        status="Paid" if not payout_totals(t, remaining=True) else "Awaiting payment",
        retry_required=int(data["outcome"] == "Failed"),
    )
    event(
        t,
        "SETTLEMENT",
        {
            "attempt_id": pending["id"],
            "currency": pending["currency"],
            "outcome": data["outcome"],
            "evidence": data["evidence"],
        },
    )

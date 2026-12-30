import json
from datetime import date, timedelta
from decimal import Decimal

from flask import Blueprint, g, request
from werkzeug.security import generate_password_hash

from . import workflow_graph as graphs
from .authorization import require_role
from .domain import (
    DRAFT_DAY_SQL,
    PERMISSIONS,
    TYPES,
    DomainError,
    atomic,
    bump,
    can_settle,
    company_options,
    current,
    draft_number,
    dumps,
    event,
    fail,
    generated_title,
    grant,
    money,
    payout_permission,
    payout_totals,
    read_ticket,
    report_snapshot,
    selected_tickets,
    ticket_query,
    user_active,
)
from .models import db
from .signed_reports import attach_signed_file, signed_file_record
from .tickets import detail, domain_error

admin = Blueprint("management", __name__, url_prefix="/api/v1")
admin.register_error_handler(DomainError, domain_error)


@admin.get("/configuration")
@require_role()
def configuration():
    if not set(g.roles) & {"HR_ADMIN", "ACCOUNTING_ADMIN"}:
        fail("Administration permission required.", 403)
    head_column = "supervisor_id," if "HR_ADMIN" in g.roles else ""
    company_config = (
        {"companies": company_options()} if "ACCOUNTING_ADMIN" in g.roles else {}
    )
    return {
        **company_config,
        "workflow_graphs": graphs.directory(),
        "workflow_enabled": {
            kind: (
                dict(db().execute("SELECT key,value FROM settings")).get(
                    "workflow_enabled:" + kind, "1"
                )
                != "0"
            )
            for kind in TYPES
        },
        "users": [
            dict(r)
            for r in db().execute(
                f"SELECT id,username,department,active,{head_column} EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=users.id AND r.role IN ('HR_ADMIN','ACCOUNTING_ADMIN')) admin_only FROM users ORDER BY username"
            )
        ],
        "policies": [
            {**dict(r), "definition": json.loads(r["definition"])}
            for r in db().execute("SELECT * FROM approval_policies")
        ],
        "grants": [
            dict(r)
            for r in db().execute(
                "SELECT * FROM operational_grants ORDER BY permission,department,user_id"
            )
        ],
        "threshold": db()
        .execute("SELECT value FROM settings WHERE key='payout_threshold'")
        .fetchone()[0],
    }


@admin.post("/admin/companies/<int:company_id>")
@require_role("ACCOUNTING_ADMIN")
@atomic
def rename_company(company_id):
    if company_id > 2**63 - 1:
        fail("Company not found.", 404)
    data = request.get_json() or {}
    name = data.get("name")
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 100:
        fail("Enter a company title of up to 100 characters.")
    name = name.strip()
    current = (
        db().execute("SELECT name FROM companies WHERE id=?", (company_id,)).fetchone()
    )
    if not current:
        fail("Company not found.", 404)
    if data.get("expected_name") != current["name"]:
        fail("Company title changed. Reload before saving.", 409)
    if any(
        c["id"] != company_id and c["name"].casefold() == name.casefold()
        for c in company_options()
    ):
        fail("Company titles must be unique.")
    db().execute("UPDATE companies SET name=? WHERE id=?", (name, company_id))
    db().execute(
        "INSERT INTO audit_logs(actor_id,operation) VALUES (?,?)",
        (
            g.user["id"],
            "COMPANY_RENAMED "
            + dumps({"id": company_id, "before": current["name"], "after": name}),
        ),
    )
    return {"id": company_id, "name": name}


@admin.post("/admin/accounts")
@require_role("HR_ADMIN")
@atomic
def account():
    d = request.get_json() or {}
    username = d.get("username", "")
    department = d.get("department", "")
    password = d.get("password", "")
    uid = d.get("id")
    if (
        not isinstance(username, str)
        or not username.strip()
        or len(username) > 100
        or not isinstance(department, str)
        or not department.strip()
        or len(department) > 100
    ):
        fail("Username and department are required.")
    username = username.strip()
    department = department.strip()
    if type(d.get("active", True)) is not bool:
        fail("Active must be true or false.")
    if uid is not None and (type(uid) is not int or uid <= 0):
        fail("Invalid account ID.")
    if (
        db()
        .execute(
            "SELECT 1 FROM users WHERE lower(username)=lower(?) AND id!=?",
            (username, uid or -1),
        )
        .fetchone()
    ):
        fail("Username already exists.", 409)
    if not isinstance(password, str):
        fail("Password must be text.")
    if uid:
        if (
            "DELETE_ANY_TICKET" not in g.roles
            and db()
            .execute(
                "SELECT 1 FROM user_roles WHERE user_id=? AND role='DELETE_ANY_TICKET'",
                (uid,),
            )
            .fetchone()
        ):
            fail("Only the platform administrator can change this account.", 403)
        if uid == g.user["id"] and not d.get("active", True):
            fail("You cannot deactivate your own administrator account.", 409)
        if not db().execute("SELECT 1 FROM users WHERE id=?", (uid,)).fetchone():
            fail("User not found.", 404)
        db().execute(
            "UPDATE users SET username=?,department=?,active=? WHERE id=?",
            (username, department, int(d.get("active", True)), uid),
        )
        if password:
            db().execute(
                "UPDATE users SET password_hash=?,session_version=session_version+1 WHERE id=?",
                (generate_password_hash(password), uid),
            )
        if not d.get("active", True):
            db().execute(
                "UPDATE users SET session_version=session_version+1 WHERE id=?", (uid,)
            )
    else:
        if not password:
            fail("Password is required for a new account.")
        if db().execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
            fail("Username already exists.", 409)
        uid = (
            db()
            .execute(
                "INSERT INTO users(username,department,password_hash,active) VALUES (?,?,?,?)",
                (
                    username,
                    department,
                    generate_password_hash(password),
                    int(d.get("active", True)),
                ),
            )
            .lastrowid
        )
        db().execute("INSERT INTO user_roles VALUES (?,'EMPLOYEE')", (uid,))
    if "supervisor_id" in d:
        head = d["supervisor_id"]
        if (
            db()
            .execute(
                "SELECT 1 FROM user_roles WHERE user_id=? AND role IN ('HR_ADMIN','ACCOUNTING_ADMIN')",
                (uid,),
            )
            .fetchone()
        ):
            fail("Department heads apply only to employee accounts.")
        if head is not None:
            if (
                type(head) is not int
                or head == uid
                or not db()
                .execute(
                    """SELECT 1 FROM users WHERE id=? AND active=1 AND NOT EXISTS
                   (SELECT 1 FROM user_roles WHERE user_id=users.id AND role IN ('HR_ADMIN','ACCOUNTING_ADMIN'))""",
                    (head,),
                )
                .fetchone()
            ):
                fail("Select an active employee as department head.")
        db().execute("UPDATE users SET supervisor_id=? WHERE id=?", (head, uid))
    db().execute(
        "INSERT INTO audit_logs(actor_id,operation) VALUES (?,?)",
        (
            g.user["id"],
            ("ACCOUNT_UPDATED " if d.get("id") else "ACCOUNT_CREATED ") + str(uid),
        ),
    )
    if d.get("id") and password:
        db().execute(
            "INSERT INTO audit_logs(actor_id,operation) VALUES (?,?)",
            (g.user["id"], f"PASSWORD_RESET {uid}"),
        )
    return {"ok": True, "id": uid}


@admin.post("/admin/accounts/<int:uid>/delete")
@require_role("HR_ADMIN")
@atomic
def delete_account(uid):
    target = db().execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
    if not target:
        fail("User not found.", 404)
    if uid == g.user["id"]:
        fail("You cannot delete your own administrator account.", 409)
    if target["active"]:
        fail("Deactivate this account before deleting it.", 409)
    if target["last_login_at"]:
        fail("This account has been used. Deactivate it instead.", 409)
    if (
        db()
        .execute(
            "SELECT 1 FROM user_roles WHERE user_id=? AND role IN ('HR_ADMIN','ACCOUNTING_ADMIN')",
            (uid,),
        )
        .fetchone()
    ):
        fail(
            "Administrator accounts cannot be permanently deleted. Deactivate instead.",
            409,
        )
    # Check every declared relationship, including retained/deleted claim history.
    for (table,) in (
        db().execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    ):
        if table == "user_roles":
            continue
        quoted = '"' + table.replace('"', '""') + '"'
        for fk in db().execute("PRAGMA foreign_key_list(" + quoted + ")").fetchall():
            if fk[2] == "users":
                column = '"' + fk[3].replace('"', '""') + '"'
                if (
                    db()
                    .execute(
                        "SELECT 1 FROM " + quoted + " WHERE " + column + "=? LIMIT 1",
                        (uid,),
                    )
                    .fetchone()
                ):
                    fail("Account has linked records. Deactivate it instead.", 409)
    for (definition,) in db().execute("SELECT definition FROM approval_policies"):
        if any(uid in values for values in json.loads(definition).values()):
            fail(
                "Account is assigned to a workflow. Deactivate or remove its assignment first.",
                409,
            )
    for (assignees,) in db().execute("SELECT assignees FROM review_tasks"):
        if uid in json.loads(assignees):
            fail("Account has approval history. Deactivate it instead.", 409)
    db().execute("DELETE FROM user_roles WHERE user_id=?", (uid,))
    db().execute("DELETE FROM users WHERE id=?", (uid,))
    db().execute(
        "INSERT INTO audit_logs(actor_id,operation) VALUES (?,?)",
        (
            g.user["id"],
            "UNUSED_ACCOUNT_DELETED "
            + dumps({"id": uid, "username": target["username"]}),
        ),
    )
    return {"ok": True}


@admin.post("/admin/workflow-graph")
@require_role("ACCOUNTING_ADMIN")
@atomic
def workflow_graph():
    data = request.get_json() or {}
    kind, scope, action = (
        data.get("claim_type"),
        data.get("department"),
        data.get("action"),
    )
    if (
        kind not in TYPES
        or not isinstance(scope, str)
        or not scope.strip()
        or scope != scope.strip()
        or len(scope) > 100
    ):
        fail("Invalid workflow scope.")
    if action not in ("save", "discard", "retire"):
        fail("Invalid workflow action.")
    state = graphs.workspace(kind, scope)
    if not (
        state["draft"]
        or state["published"]
        or db()
        .execute(
            "SELECT 1 FROM approval_policies WHERE claim_type=? AND department=?",
            (kind, scope),
        )
        .fetchone()
    ):
        fail("Workflow creation is disabled.", 409)
    if (
        type(data.get("expected_revision")) is not int
        or state["revision"] != data["expected_revision"]
    ):
        fail("Workflow changed. Reopen the editor to load the latest version.", 409)
    if action == "save":
        graph = data.get("graph")
        graphs.validate(graph, kind)
        state["published"] = {
            "parents": graph["parents"],
            "definition": graph["definition"],
            "version": state["revision"] + 1,
        }
        state["draft"] = None
        db().execute(
            """INSERT INTO approval_policies(claim_type,department,definition) VALUES(?,?,?)
            ON CONFLICT(claim_type,department) DO UPDATE SET definition=excluded.definition""",
            (kind, scope, dumps(graph["definition"])),
        )
    elif action == "retire":
        if (
            not db()
            .execute(
                "DELETE FROM approval_policies WHERE claim_type=? AND department=?",
                (kind, scope),
            )
            .rowcount
        ):
            fail("No published workflow for this scope.", 409)
        state["published"] = None
        state["draft"] = None
    else:
        state["draft"] = None
    state["revision"] += 1
    db().execute(
        "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (graphs.graph_key(kind, scope), dumps(state)),
    )
    db().execute(
        "INSERT INTO audit_logs(actor_id,operation) VALUES(?,?)",
        (
            g.user["id"],
            "WORKFLOW_"
            + action.upper()
            + " "
            + dumps({**state, "claim_type": kind, "department": scope}),
        ),
    )
    return {"ok": True, "revision": state["revision"]}


@admin.post("/admin/policies")
@require_role("ACCOUNTING_ADMIN")
@atomic
def policy():
    d = request.get_json() or {}
    kind = d.get("claim_type")
    department = d.get("department") or "*"
    definition = d.get("definition")
    if (
        kind not in TYPES
        or not isinstance(definition, dict)
        or not isinstance(department, str)
    ):
        fail("Invalid route configuration.")
    state = graphs.workspace(kind, department)
    if "expected_revision" in d and (
        type(d["expected_revision"]) is not int
        or d["expected_revision"] != state["revision"]
    ):
        fail("Workflow changed. Reopen the editor to load the latest version.", 409)
    if state["published"] or state["draft"]:
        fail("Use Reimbursement workflow management to change this route.", 409)
    required = [
        {"Trip / Car": "HR", "Commuting": "Arranger", "Others": "Department Head"}[
            kind
        ],
        "Accounting",
        "Executive",
        "Final Accounting",
    ]
    if kind == "Commuting":
        definition.setdefault("Arranger", [])
    if kind == "Others":
        if definition.setdefault("Department Head", []):
            fail("Department Head is assigned from the applicant account.")
    if set(definition) != set(required):
        fail(
            "Configure the first reviewer, Accounting, Executive and Final Accounting."
        )
    for node, users in definition.items():
        if (
            not isinstance(users, list)
            or (not users and node not in ("Arranger", "Department Head"))
            or not all(type(u) is int and user_active(u) for u in users)
        ):
            fail("Each required node needs active assigned users.")
    if department == "*":
        db().execute(
            "INSERT INTO approval_policies(claim_type,department,definition) VALUES(?,?,?) ON CONFLICT(claim_type,department) DO UPDATE SET definition=excluded.definition",
            (kind, department, dumps(definition)),
        )
    elif (
        not db()
        .execute(
            "UPDATE approval_policies SET definition=? WHERE claim_type=? AND department=?",
            (dumps(definition), kind, department),
        )
        .rowcount
    ):
        fail("Workflow creation is disabled.", 409)
    state["revision"] += 1
    db().execute(
        "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (graphs.graph_key(kind, department), dumps(state)),
    )
    db().execute(
        "INSERT INTO audit_logs(actor_id,operation) VALUES (?,?)",
        (
            g.user["id"],
            "POLICY_UPDATED "
            + dumps(
                {"claim_type": kind, "department": department, "definition": definition}
            ),
        ),
    )
    return {"ok": True}


@admin.post("/admin/workflows")
@require_role("ACCOUNTING_ADMIN")
@atomic
def workflow_activation():
    data = request.get_json() or {}
    kind = data.get("claim_type")
    enabled = data.get("enabled")
    if kind not in TYPES or type(enabled) is not bool:
        fail("Invalid workflow activation.")
    db().execute(
        "INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        ("workflow_enabled:" + kind, "1" if enabled else "0"),
    )
    db().execute(
        "INSERT INTO audit_logs(actor_id,operation) VALUES (?,?)",
        (
            g.user["id"],
            "WORKFLOW_ACTIVATION " + dumps({"claim_type": kind, "enabled": enabled}),
        ),
    )
    return {"ok": True}


@admin.post("/admin/grants")
@require_role("HR_ADMIN")
@atomic
def grants():
    d = request.get_json() or {}
    uid = d.get("user_id")
    permission = d.get("permission")
    department = d.get("department") or "*"
    if permission in ("PAYOUT_LOW", "PAYOUT_HIGH"):
        fail("Manage dispatchers in Payment settings.", 403)
    if (
        not user_active(uid)
        or permission not in PERMISSIONS
        or not isinstance(department, str)
    ):
        fail("Invalid operational grant.")
    if d.get("remove"):
        db().execute(
            "DELETE FROM operational_grants WHERE user_id=? AND permission=? AND department=?",
            (uid, permission, department),
        )
    else:
        db().execute(
            "INSERT OR IGNORE INTO operational_grants VALUES (?,?,?)",
            (uid, permission, department),
        )
    db().execute(
        "INSERT INTO audit_logs(actor_id,operation) VALUES (?,?)",
        (
            g.user["id"],
            "GRANT_UPDATED "
            + dumps(
                {
                    "user_id": uid,
                    "permission": permission,
                    "department": department,
                    "remove": bool(d.get("remove")),
                }
            ),
        ),
    )
    return {"ok": True}


@admin.post("/admin/threshold")
@require_role("ACCOUNTING_ADMIN")
@atomic
def threshold():
    data = request.get_json() or {}
    amount = str(money(data.get("amount")))
    previous = money(
        db()
        .execute("SELECT value FROM settings WHERE key='payout_threshold'")
        .fetchone()[0]
    )
    changed = set()
    if "dispatchers" in data:
        selected = data["dispatchers"]
        if (
            not isinstance(selected, dict)
            or set(selected) != {"PAYOUT_LOW", "PAYOUT_HIGH"}
            or not all(
                type(uid) is int and user_active(uid) for uid in selected.values()
            )
        ):
            fail("Select an active employee for each dispatch band.")
        existing = [
            dict(r)
            for r in db().execute(
                "SELECT user_id,permission,department FROM operational_grants WHERE permission IN ('PAYOUT_LOW','PAYOUT_HIGH') ORDER BY permission,department,user_id"
            )
        ]
        if (
            data.get("expected_grants") != existing
            or money(data.get("expected_amount")) != previous
        ):
            fail("Payment settings changed. Reload before saving.", 409)
        for band, uid in selected.items():
            assignment = {"user_id": uid, "permission": band, "department": "*"}
            if [row for row in existing if row["permission"] == band] == [assignment]:
                continue
            changed.add(band)
            db().execute("DELETE FROM operational_grants WHERE permission=?", (band,))
            db().execute(
                "INSERT INTO operational_grants(user_id,permission,department) VALUES(?,?,?)",
                (uid, band, "*"),
            )
        if changed:
            if (
                db()
                .execute(
                    "SELECT 1 FROM payment_attempts WHERE status='Pending' AND operator_id NOT IN (?,?) LIMIT 1",
                    tuple(selected.values()),
                )
                .fetchone()
            ):
                fail(
                    "An existing dispatcher must finish outstanding payments before reassignment.",
                    409,
                )
            db().execute(
                "INSERT INTO audit_logs(actor_id,operation) VALUES (?,?)",
                (g.user["id"], "DISPATCH_ASSIGNMENTS " + dumps(selected)),
            )
    db().execute("UPDATE settings SET value=? WHERE key='payout_threshold'", (amount,))
    for row in (
        db()
        .execute(
            "SELECT t.*,COALESCE(t.claimant_department,u.department) department FROM live_tickets t JOIN users u ON u.id=t.claimant_id WHERE status='Awaiting payment'"
        )
        .fetchall()
    ):
        t = dict(row)
        before = (
            "PAYOUT_LOW" if money(t["approved_amount"]) <= previous else "PAYOUT_HIGH"
        )
        after = payout_permission(t)
        if before == after and after not in changed:
            continue
        bump(t)
        event(
            t,
            "PAYOUT_ROUTE_CHANGED",
            {"before": before, "after": after, "threshold": amount},
        )
        for m in (
            db()
            .execute(
                "SELECT m.id,m.batch_id,b.operator_id FROM batch_memberships m JOIN weekly_batches b ON b.id=m.batch_id WHERE m.ticket_id=? AND m.active=1",
                (t["id"],),
            )
            .fetchall()
        ):
            if (
                not db()
                .execute(
                    "SELECT 1 FROM operational_grants WHERE user_id=? AND permission=? AND department IN ('*',?)",
                    (m["operator_id"], after, t["department"]),
                )
                .fetchone()
            ):
                db().execute(
                    "UPDATE batch_memberships SET active=0 WHERE id=?", (m["id"],)
                )
                report_snapshot(m["batch_id"])
    db().execute(
        "INSERT INTO audit_logs(actor_id,operation) VALUES (?,?)",
        (g.user["id"], "THRESHOLD_UPDATED " + amount),
    )
    return {"ok": True}


def can_view_report(operator, ticket_ids):
    if not ticket_ids:
        return False
    if operator == g.user["id"]:
        visible = (
            db()
            .execute(
                "SELECT count(*) FROM ("
                + ticket_query(historical=True)
                + " AND t.id IN (SELECT value FROM json_each(?2)))",
                (operator, dumps(ticket_ids)),
            )
            .fetchone()[0]
        )
        return visible == len(set(ticket_ids))
    missing = (
        db()
        .execute(
            """SELECT 1 FROM tickets t JOIN users u ON u.id=t.claimant_id
        WHERE t.id IN (SELECT value FROM json_each(?))
        AND NOT EXISTS (SELECT 1 FROM operational_grants og WHERE og.user_id=? AND og.permission='BATCH'
            AND og.department IN ('*',COALESCE(t.claimant_department,u.department)))
        AND NOT EXISTS (SELECT 1 FROM review_tasks rt,json_each(rt.assignees) a WHERE rt.ticket_id=t.id
            AND rt.workflow_revision=t.workflow_revision AND rt.node='Final Accounting' AND a.value=?) LIMIT 1""",
            (dumps(ticket_ids), g.user["id"], g.user["id"]),
        )
        .fetchone()
    )
    return not missing


def earlier_collections():
    """Reconstruct weekly summaries for confirmed receipts predating automatic batching."""
    groups = {}
    for row in db().execute(
        """SELECT t.id,t.ticket_number,t.title,u.username claimant,
            p.amount approved_amount,p.operator_id,o.username operator,p.resolved_at created_at,
            date(p.resolved_at,'+8 hours') collected_date,s.signed_date
        FROM payment_attempts p JOIN tickets t ON t.id=p.ticket_id JOIN users u ON u.id=t.claimant_id
        JOIN users o ON o.id=p.operator_id LEFT JOIN signatures s ON s.ticket_id=t.id AND s.payable_revision=p.payable_revision
        WHERE p.status='Succeeded' AND p.evidence=? AND NOT EXISTS
            (SELECT 1 FROM batch_memberships m WHERE m.ticket_id=t.id AND m.active=1)
        ORDER BY p.resolved_at,p.id""",
        (
            "Dispatcher confirmed that the applicant signed the payment summary and received payment.",
        ),
    ):
        day = date.fromisoformat(row["collected_date"])
        week = (day - timedelta(days=day.weekday())).isoformat()
        key = f"earlier-{week}-{row['operator_id']}"
        group = groups.setdefault(
            key,
            {
                "id": key,
                "week": week,
                "operator_id": row["operator_id"],
                "operator": row["operator"],
                "rows": [],
            },
        )
        group["created_at"] = row["created_at"]
        group["rows"].append(
            {
                **{
                    k: row[k]
                    for k in (
                        "id",
                        "ticket_number",
                        "title",
                        "claimant",
                        "approved_amount",
                        "signed_date",
                    )
                },
                "status": "Paid",
            }
        )
    return groups


def archive_marker(bid, version):
    return f"WEEKLY_REPORT_ARCHIVED:{bid}:{version}"


def report_title(row, number, kind):
    title = row.get("title") or ""
    if title.startswith(f"{number}-") and title.endswith(f"-{kind}"):
        return title
    return generated_title(number, row["claimant"], kind)


@admin.get("/batches")
@require_role()
def batches():
    rows = []
    archived = {
        r[0]
        for r in db().execute(
            "SELECT operation FROM audit_logs WHERE actor_id=? AND operation LIKE 'WEEKLY_REPORT_ARCHIVED:%'",
            (g.user["id"],),
        )
    }
    for b in (
        db()
        .execute(
            "SELECT b.*,u.username operator FROM weekly_batches b JOIN users u ON u.id=b.operator_id ORDER BY week DESC,b.id DESC"
        )
        .fetchall()
    ):
        # Match read_ticket/report scope: transfers must not move historical claims.
        members = (
            db()
            .execute(
                "SELECT t.id,COALESCE(t.claimant_department,u.department) department FROM batch_memberships m JOIN tickets t ON t.id=m.ticket_id JOIN users u ON u.id=t.claimant_id WHERE batch_id=?",
                (b["id"],),
            )
            .fetchall()
        )
        member_ids = [m["id"] for m in members]
        versions = []
        for r in db().execute(
            "SELECT id,version,created_at,snapshot FROM batch_reports WHERE batch_id=? ORDER BY version DESC",
            (b["id"],),
        ):
            if not can_view_report(
                b["operator_id"],
                [t["id"] for t in json.loads(r["snapshot"])] or member_ids,
            ):
                continue
            versions.append(
                {
                    "id": r["id"],
                    "version": r["version"],
                    "created_at": r["created_at"],
                    "archived": archive_marker(b["id"], r["version"]) in archived,
                }
            )
        if versions:
            rows.append({**dict(b), "reports": versions})
    for key, group in earlier_collections().items():
        if can_view_report(group["operator_id"], [r["id"] for r in group["rows"]]):
            rows.append(
                {
                    "id": key,
                    "week": group["week"],
                    "operator": group["operator"],
                    "reports": [
                        {
                            "id": key,
                            "version": 1,
                            "created_at": group["created_at"],
                            "archived": archive_marker(key, 1) in archived,
                        }
                    ],
                }
            )
    rows.sort(key=lambda b: b["week"], reverse=True)
    dispatch = []
    for row in db().execute("""SELECT t.id,t.revision,t.ticket_number,t.title,t.claim_type,t.status,t.approved_amount,t.approved_payouts,u.username claimant,
        COALESCE(t.claimant_department,u.department) department FROM live_tickets t JOIN users u ON u.id=t.claimant_id
        WHERE t.deleted_at IS NULL AND t.status IN ('Awaiting payment','Payment in progress')
        ORDER BY t.updated_at,t.id"""):
        t = dict(row)
        assigned = (
            can_settle(t)
            if t["status"] == "Payment in progress"
            else grant(payout_permission(t), t["department"])
        )
        if assigned:
            if t.get("approved_payouts"):
                t["remaining_payouts"] = payout_totals(t, remaining=True)
                if (
                    t["status"] == "Payment in progress"
                    and len(t["remaining_payouts"]) > 1
                ):
                    continue
            t.pop("approved_payouts", None)
            dispatch.append(t)
    decorate_report_rows(dispatch)
    return {"batches": rows, "dispatch": dispatch}


@admin.post("/tickets/<int:tid>/batch")
@require_role()
@atomic
def allocate(tid):
    t = read_ticket(tid)
    d = request.get_json() or {}
    current(t, d)
    if not grant("BATCH", t["department"]):
        fail("Batch permission required.", 403)
    if t["status"] != "Awaiting payment":
        fail("Only ready tickets can be allocated or rolled over.", 409)
    try:
        week = date.fromisoformat(d.get("week", ""))
        week = week - timedelta(days=week.weekday())
    except ValueError:
        fail("Valid week date required.")
    operator = d.get("operator_id")
    if (
        not user_active(operator)
        or not db()
        .execute(
            "SELECT 1 FROM operational_grants WHERE user_id=? AND permission=? AND department IN ('*',?)",
            (operator, payout_permission(t), t["department"]),
        )
        .fetchone()
    ):
        fail("Choose an authorized payout operator for this amount and department.")
    old = (
        db()
        .execute(
            "SELECT m.*,b.week,b.operator_id FROM batch_memberships m JOIN weekly_batches b ON b.id=m.batch_id WHERE ticket_id=? AND active=1",
            (tid,),
        )
        .fetchone()
    )
    if old and week.isoformat() == old["week"] and operator == old["operator_id"]:
        fail("Ticket already belongs to this batch.", 409)
    if old and week.isoformat() < old["week"]:
        fail("Rollover must use the same or a later week.")
    db().execute(
        "INSERT OR IGNORE INTO weekly_batches(week,operator_id) VALUES (?,?)",
        (week.isoformat(), operator),
    )
    bid = (
        db()
        .execute(
            "SELECT id FROM weekly_batches WHERE week=? AND operator_id=?",
            (week.isoformat(), operator),
        )
        .fetchone()[0]
    )
    if old:
        db().execute("UPDATE batch_memberships SET active=0 WHERE id=?", (old["id"],))
        report_snapshot(old["batch_id"])
    db().execute(
        "INSERT INTO batch_memberships(batch_id,ticket_id,payable_revision) VALUES (?,?,?)",
        (bid, tid, t["payable_revision"]),
    )
    bump(t)
    event(
        t,
        "BATCH_ALLOCATED",
        {
            "batch_id": bid,
            "week": week.isoformat(),
            "operator_id": operator,
            "previous_batch": old["batch_id"] if old else None,
        },
    )
    report_snapshot(bid)
    return detail(read_ticket(tid))


@admin.get("/operators")
@require_role()
def operators():
    # Only expose payout assignments in the requester's operational scope.
    scope = [
        r[0]
        for r in db().execute(
            "SELECT department FROM operational_grants WHERE user_id=? AND permission='BATCH'",
            (g.user["id"],),
        )
    ]
    if not scope:
        fail("Batch permission required.", 403)
    return {
        "operators": [
            dict(r)
            for r in db().execute(
                "SELECT DISTINCT u.id,u.username,g.permission,g.department FROM users u JOIN operational_grants g ON g.user_id=u.id WHERE u.active=1 AND g.permission IN ('PAYOUT_LOW','PAYOUT_HIGH')"
            )
            if "*" in scope or r["department"] == "*" or r["department"] in scope
        ]
    }


def signed_report_details(key, bid, version, rows):
    signed = signed_file_record(key)
    ids = {r["id"] for r in rows}
    assigned = (
        db()
        .execute(
            """SELECT COUNT(DISTINCT rt.ticket_id) FROM review_tasks rt
        JOIN tickets t ON t.id=rt.ticket_id AND t.workflow_revision=rt.workflow_revision
        JOIN json_each(rt.assignees) a WHERE a.value=? AND rt.node='Final Accounting'
        AND rt.ticket_id IN (SELECT value FROM json_each(?))""",
            (g.user["id"], dumps(sorted(ids))),
        )
        .fetchone()[0]
    )
    return {
        "report_key": key,
        "can_attach_signed_report": bool(ids) and assigned == len(ids) and not signed,
        "signed_report": {
            "filename": signed["filename"],
            "url": f"/api/v1/batches/{bid}/reports/{version}/signed-file",
        }
        if signed
        else None,
    }


def report_data(bid, version):
    if bid.startswith("earlier-"):
        group = earlier_collections().get(bid)
        if (
            version != 1
            or not group
            or not can_view_report(
                group["operator_id"], [r["id"] for r in group["rows"]]
            )
        ):
            fail("Report not found.", 404)
        rows = group["rows"]
        return {
            "batch": {"week": group["week"], "operator": group["operator"]},
            "version": 1,
            "created_at": group["created_at"],
            "rows": rows,
            "total": str(sum(money(r["approved_amount"]) for r in rows)),
            **signed_report_details(bid, bid, version, rows),
        }
    if not bid.isascii() or not bid.isdecimal() or bid.startswith("0"):
        fail("Report not found.", 404)
    b = (
        db()
        .execute(
            "SELECT b.*,u.username operator FROM weekly_batches b JOIN users u ON u.id=b.operator_id WHERE b.id=?",
            (bid,),
        )
        .fetchone()
    )
    r = (
        db()
        .execute(
            "SELECT * FROM batch_reports WHERE batch_id=? AND version=?", (bid, version)
        )
        .fetchone()
    )
    if not b or not r:
        fail("Report not found.", 404)
    rows = json.loads(r["snapshot"])
    authorized_rows = rows or [
        dict(x)
        for x in db().execute(
            "SELECT DISTINCT ticket_id id FROM batch_memberships WHERE batch_id=?",
            (bid,),
        )
    ]
    if not authorized_rows:
        fail("Report not found.", 404)
    if not can_view_report(b["operator_id"], [row["id"] for row in authorized_rows]):
        fail("Report not found.", 404)
    return {
        "batch": dict(b),
        "version": version,
        "created_at": r["created_at"],
        "rows": rows,
        "total": str(sum((money(x["approved_amount"]) for x in rows), Decimal(0))),
        **signed_report_details(r["id"], bid, version, rows),
    }


@admin.post("/batches/<bid>/reports/<int:version>/signed-file")
@require_role()
@atomic
def upload_signed_report(bid, version):
    report = report_data(bid, version)
    if report["signed_report"]:
        fail("This report already has a signed copy.", 409)
    if not report["can_attach_signed_report"]:
        fail("Final Accounting assignment required.", 403)
    uploads = request.files.getlist("signed_report")
    if len(uploads) != 1:
        fail("Choose one signed report.")
    attach_signed_file(report["report_key"], uploads[0])
    db().execute(
        "INSERT INTO audit_logs(actor_id,operation) VALUES (?,?)",
        (g.user["id"], f"WEEKLY_REPORT_FILE_ATTACHED:{bid}:{version}"),
    )
    return {"ok": True}


@admin.get("/batches/<bid>/reports/<int:version>/signed-file")
@require_role()
def signed_report_file(bid, version):
    from io import BytesIO

    from flask import current_app, send_file

    from .attachment_storage import verified_bytes

    report = report_data(bid, version)
    if not report.get("signed_report"):
        fail("Signed report not found.", 404)
    f = signed_file_record(report["report_key"])
    raw = verified_bytes(
        current_app.config["ATTACHMENT_ROOT"], f["storage_path"], f["size"], f["digest"]
    )
    viewing = request.args.get("view") == "1"
    if viewing and f["filename"].lower().endswith(".pdf"):
        from .document_preview import document_preview

        response = document_preview(f["filename"], raw, pdf=True)
    else:
        mime = "application/octet-stream"
        if viewing:
            from .files import validate

            mime = validate(f["filename"], raw)
        response = send_file(
            BytesIO(raw),
            download_name=f["filename"],
            mimetype=mime,
            as_attachment=not viewing,
        )
        response.headers["Content-Security-Policy"] = (
            "sandbox; default-src 'none'; frame-ancestors 'self'"
        )
    response.cache_control.no_store = True
    return response


@admin.get("/batches/<bid>/reports/<int:version>")
@require_role()
def report(bid, version):
    data = report_data(bid, version)
    decorate_report_rows(data["rows"], bid, version)
    return data


def decorate_report_rows(rows, bid=None, version=None):
    from .attachment_storage import attachment_names

    ids = dumps([r["id"] for r in rows])
    tickets = {
        r["id"]: r
        for r in db().execute(
            "SELECT id,ticket_number,claim_type FROM tickets WHERE id IN (SELECT value FROM json_each(?))",
            (ids,),
        )
    }
    files = {}
    for f in db().execute(
        "SELECT ticket_id,id,filename,active FROM attachments WHERE ticket_id IN (SELECT value FROM json_each(?)) ORDER BY id",
        (ids,),
    ):
        files.setdefault(f["ticket_id"], []).append(f)
    for row in rows:
        tid = row["id"]
        ticket = tickets[tid]
        row["print_title"] = report_title(
            row,
            row.get("ticket_number") or ticket["ticket_number"] or tid,
            row.get("claim_type") or ticket["claim_type"],
        )
        captured = set(row["attachment_ids"]) if "attachment_ids" in row else None
        evidence = [
            f
            for f in files.get(tid, [])
            if (f["id"] in captured if captured is not None else f["active"])
        ]
        names = attachment_names(db(), tid, evidence) if evidence else {}
        base = (
            f"/api/v1/batches/{bid}/reports/{version}" if bid is not None else "/api/v1"
        )
        row["attachments"] = [
            {"id": aid, "filename": name, "url": f"{base}/tickets/{tid}/files/{aid}"}
            for aid, name in names.items()
        ]


@admin.get("/batches/<bid>/reports/<int:version>/tickets/<int:tid>/files/<int:aid>")
@require_role()
def report_attachment(bid, version, tid, aid):
    from .files import attachment_response

    data = report_data(bid, version)
    row = next((r for r in data["rows"] if r["id"] == tid), None)
    if row is None:
        fail("Attachment not found.", 404)
    if "attachment_ids" in row:
        allowed = aid in row["attachment_ids"]
    else:
        allowed = (
            db()
            .execute(
                "SELECT 1 FROM attachments WHERE ticket_id=? AND id=? AND active=1",
                (tid, aid),
            )
            .fetchone()
        )
    if not allowed:
        fail("Attachment not found.", 404)
    response = attachment_response(tid, aid)
    response.cache_control.no_store = True
    return response


@admin.post("/batches/<bid>/reports/<int:version>/archive")
@require_role()
@atomic
def archive_report(bid, version):
    report_data(bid, version)
    marker = archive_marker(bid, version)
    db().execute(
        "INSERT INTO audit_logs(actor_id,operation) SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM audit_logs WHERE actor_id=? AND operation=?)",
        (g.user["id"], marker, g.user["id"], marker),
    )
    return {"archived": True}


def admin_page():
    page = request.args.get("page", 1, type=int)
    if page is None or not 1 <= page <= 1000000:
        fail("Invalid page.")
    return (page - 1) * 25


@admin.get("/admin/ticket-register")
@admin.get("/admin/accounting-analysis")
@require_role()
def ticket_register():
    if not {"ACCOUNTING_ADMIN", "TICKET_REGISTER"}.intersection(g.roles):
        fail("Ticket register access required.", 403)
    return register_report(request.args, request.path.endswith("/accounting-analysis"))


def register_report(args, analysis, *, totals_only=False, breakdown=False):
    kinds = args.getlist("type")
    if any(kind not in TYPES for kind in kinds):
        fail("Invalid reimbursement type.")
    for start, end in [("start", "end"), ("issued_from", "issued_through")]:
        if args.get(start) and args.get(end) and args[start] > args[end]:
            fail("Invalid date range.")
    query = """WITH issued AS (
        SELECT t.id,COALESCE(t.ticket_number,t.draft_number,CAST(t.id AS TEXT)) number,u.username applicant,
          t.claim_type,t.claimed_amount,t.approved_amount,
          COALESCE((SELECT created_at FROM ticket_events WHERE ticket_id=t.id AND kind='CREATED' ORDER BY id LIMIT 1),
                   t.submitted_at,t.updated_at) record_date,
          COALESCE((SELECT company_id FROM company_ticket_sequences
                    WHERE prefix=substr(t.ticket_number,1,2)),t.company_id) issuing_company,
          CASE WHEN t.ticket_number IS NULL AND t.submitted_at IS NULL THEN NULL WHEN t.draft_number IS NULL THEN COALESCE(
            (SELECT created_at FROM ticket_events WHERE ticket_id=t.id AND kind='CREATED' ORDER BY id LIMIT 1),
            t.submitted_at) ELSE t.submitted_at END issued_at,
          t.status, t.deleted_at,
          EXISTS(SELECT 1 FROM ticket_events WHERE ticket_id=t.id AND kind='RECALLED') recalled,
          EXISTS(SELECT 1 FROM ticket_events WHERE ticket_id=t.id AND kind='ADMIN_TICKET_DELETED') admin_deleted,
          EXISTS(SELECT 1 FROM ticket_events WHERE ticket_id=t.id AND kind='ARCHIVED') archived
        FROM tickets t JOIN users u ON u.id=t.claimant_id
        WHERE (:analysis AND NOT :issued_only) OR t.ticket_number IS NOT NULL OR t.submitted_at IS NOT NULL
    ), register AS (
        SELECT issued.*, CASE
          WHEN admin_deleted OR deleted_at IS NOT NULL THEN
            CASE WHEN status='Draft' AND recalled THEN 'Deleted after recall' ELSE 'Deleted' END
          WHEN archived THEN 'Archived' WHEN status='Draft' AND recalled THEN 'Recalled'
          ELSE status END tracking_status FROM issued
    )
    SELECT r.id,r.number,r.applicant,c.name company,r.issued_at,r.tracking_status status,
           r.claim_type,r.claimed_amount,r.approved_amount,r.record_date
    FROM register r LEFT JOIN companies c ON c.id=r.issuing_company
    WHERE instr(lower(number),lower(:number))>0 AND instr(lower(applicant),lower(:applicant))>0
      AND (:company='' OR issuing_company=:company)
      AND (:status='' OR tracking_status=:status)
      AND (:types='[]' OR claim_type IN (SELECT value FROM json_each(:types)))
      AND (:issued_from='' OR date(issued_at,'+8 hours')>=:issued_from)
      AND (:issued_through='' OR date(issued_at,'+8 hours')<=:issued_through)
      AND (:start='' OR date(CASE WHEN :analysis THEN record_date ELSE issued_at END,'+8 hours')>=:start)
      AND (:end='' OR date(CASE WHEN :analysis THEN record_date ELSE issued_at END,'+8 hours')<=:end)
    ORDER BY CASE WHEN :analysis THEN record_date ELSE issued_at END DESC,r.id DESC"""
    if breakdown:
        query = (
            "SELECT claimed_amount, approved_amount, claim_type,status,date(record_date,'+8 hours') report_date FROM ("
            + query
            + ")"
        )
    if totals_only:
        query = "SELECT claimed_amount, approved_amount FROM (" + query + ")"
    if not analysis:
        query += " LIMIT 26 OFFSET :offset"
    if not totals_only and not breakdown:
        db().execute("BEGIN")
    rows = (
        db()
        .execute(
            query,
            {
                **{
                    key: args.get(key, "").strip()
                    for key in (
                        "applicant",
                        "status",
                        "start",
                        "end",
                        "issued_from",
                        "issued_through",
                    )
                },
                "analysis": analysis,
                "issued_only": args.get("issued_only") == "1",
                "types": dumps(kinds),
                "number": args.get("number", "").strip().lstrip("#"),
                "company": args.get("company", type=int) if args.get("company") else "",
                "offset": 0 if totals_only else admin_page(),
            },
        )
        .fetchall()
    )
    if breakdown:
        return rows
    if totals_only:
        return register_totals(rows)
    items = {
        r["id"]: {**dict(r), "history": []} for r in (rows if analysis else rows[:25])
    }
    for event_row in db().execute(
        """SELECT e.ticket_id,e.kind,e.created_at,u.username actor FROM ticket_events e
        JOIN users u ON u.id=e.actor_id WHERE e.ticket_id IN (SELECT value FROM json_each(?))
        AND e.kind IN ('SUBMITTED','RECALLED','RESUBMITTED','RETURNED','DRAFT_DELETED','ADMIN_TICKET_DELETED','ARCHIVED')
        ORDER BY e.id""",
        (dumps(list(items)),),
    ):
        items[event_row["ticket_id"]]["history"].append(
            {k: event_row[k] for k in ("kind", "created_at", "actor")}
        )
    result = {"items": list(items.values()), "companies": company_options()}
    if analysis:
        return {**result, **register_totals(rows)}
    return {**result, "more": len(rows) > 25}


def register_totals(rows):
    return {
        "count": len(rows),
        "claimed": format(
            sum((Decimal(r["claimed_amount"]) for r in rows), Decimal(0)), ".2f"
        ),
        "approved": format(
            sum(
                (
                    Decimal(r["approved_amount"])
                    for r in rows
                    if r["approved_amount"] is not None
                ),
                Decimal(0),
            ),
            ".2f",
        ),
    }


@admin.get("/admin/tickets")
@require_role("DELETE_ANY_TICKET")
def managed_tickets():
    offset = admin_page()
    search = request.args.get("search", "").strip().lower()
    rows = (
        db()
        .execute(
            f"""SELECT t.id,t.ticket_number,t.draft_number,t.title,t.revision,u.username claimant,t.claim_type,t.draft_sequence,{DRAFT_DAY_SQL} draft_day,
        CASE WHEN EXISTS (SELECT 1 FROM ticket_events e WHERE e.ticket_id=t.id AND e.kind='ARCHIVED')
            THEN 'Archived' ELSE t.status END status
        FROM live_tickets t JOIN users u ON u.id=t.claimant_id
        WHERE instr(lower(COALESCE(t.ticket_number,cast(t.id as text))||' '||t.title||' '||u.username||
            COALESCE(' #DRAFT-'||draft_day||'-'||t.draft_sequence||'-'||u.username||'-'||t.claim_type,'')),?)>0
        ORDER BY t.id DESC LIMIT 26 OFFSET ?""",
            (search, offset),
        )
        .fetchall()
    )
    items = [dict(row) for row in rows[:25]]
    for item in items:
        if item["draft_day"]:
            item["draft_number"] = draft_number(
                item["draft_day"],
                item["draft_sequence"],
                item["claimant"],
                item["claim_type"],
            )
            item["title"] = "#" + item["draft_number"]
    return {"items": items, "more": len(rows) > 25}


@admin.post("/admin/tickets/<int:tid>/delete")
@require_role("DELETE_ANY_TICKET")
@atomic
def delete_managed_ticket(tid):
    remove_managed_ticket(tid, request.get_json() or {})
    return {"ok": True}


@admin.post("/admin/tickets/delete")
@require_role("DELETE_ANY_TICKET")
@atomic
def delete_managed_selection():
    for row in selected_tickets(request.get_json()):
        remove_managed_ticket(row["id"], row)
    return {"ok": True}


def remove_managed_ticket(tid, data):
    t = (
        db()
        .execute(
            """SELECT id,ticket_number,draft_number,revision,CASE WHEN EXISTS (
        SELECT 1 FROM ticket_events e WHERE e.ticket_id=t.id AND e.kind='ARCHIVED'
        ) THEN 'Archived' ELSE status END status FROM live_tickets t WHERE id=?""",
            (tid,),
        )
        .fetchone()
    )
    if not t:
        fail("Ticket not found.", 404)
    current(t, data)
    payload = {
        "ticket": t["ticket_number"] or t["draft_number"] or str(tid),
        "status": t["status"],
    }
    event(t, "ADMIN_TICKET_DELETED", payload)
    db().execute(
        "UPDATE upload_jobs SET status='Removed' WHERE ticket_id=? AND status NOT IN ('Ready','Removed')",
        (tid,),
    )
    db().execute(
        "INSERT INTO audit_logs(actor_id,operation) VALUES (?,?)",
        (g.user["id"], "TICKET_DELETED " + dumps(payload)),
    )


@admin.get("/admin/audit")
@require_role()
def admin_audit():
    if not set(g.roles) & {"HR_ADMIN", "ACCOUNTING_ADMIN"}:
        fail("Administrator permission required.", 403)
    rows = (
        db()
        .execute(
            """SELECT a.id,a.occurred_at,u.username,a.operation
        FROM audit_logs a JOIN users u ON u.id=a.actor_id WHERE a.actor_id IN (
          SELECT user_id FROM user_roles WHERE role IN ('HR_ADMIN','ACCOUNTING_ADMIN'))
        ORDER BY a.id DESC LIMIT 26 OFFSET ?""",
            (admin_page(),),
        )
        .fetchall()
    )
    items = []
    for row in rows[:25]:
        action, _, raw = row["operation"].partition(" ")
        # Historical records can contain whole request bodies. Expose only known identifiers.
        try:
            data = json.loads(raw)
        except ValueError:
            data = None
        detail = ""
        if isinstance(data, dict):
            detail = " · ".join(
                str(data[k])
                for k in (
                    "ticket",
                    "status",
                    "claim_type",
                    "department",
                    "user_id",
                    "permission",
                    "id",
                )
                if type(data.get(k)) in (str, int)
            )
        elif action in (
            "ACCOUNT_CREATED",
            "ACCOUNT_UPDATED",
            "PASSWORD_RESET",
            "THRESHOLD_UPDATED",
        ):
            detail = raw
        items.append(
            {
                "id": row["id"],
                "occurred_at": row["occurred_at"],
                "actor": row["username"],
                "action": action,
                "detail": detail,
            }
        )
    return {"items": items, "more": len(rows) > 25}

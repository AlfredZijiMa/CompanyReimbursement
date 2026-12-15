import io
import json
import uuid

import pytest
from PIL import Image
from samples import attachment, decide, draft, get, image_bytes, post, ready, submit

from backend import create_app
from backend.models import db


def test_generated_title_tracks_claim_type(system):
    app, clients = system
    employee = clients["employee"]
    ticket = post(employee, "/tickets", {}).json
    prefix = "#DRAFT-" + ticket["draft_day"] + "-1-employee-"
    assert ticket["title"] == prefix + "Others"
    saved = post(
        employee,
        f"/tickets/{ticket['id']}",
        {
            "revision": ticket["revision"],
            "claim_type": "Trip / Car",
            "title": "Custom title",
        },
    )
    assert saved.status_code == 200
    assert get(employee, ticket["id"])["title"] == prefix + "Trip / Car"
    with app.app_context():
        assert (
            db()
            .execute("SELECT title FROM tickets WHERE id=?", (ticket["id"],))
            .fetchone()[0]
            == prefix + "Trip / Car"
        )

    historical = submit(employee, draft(employee))
    path = f"/tickets/{historical['id']}"
    with app.app_context(), db():
        db().execute(
            "UPDATE tickets SET title='Original purpose' WHERE id=?",
            (historical["id"],),
        )
    assert get(employee, historical["id"])["title"] == "Original purpose"
    returned = decide(
        clients["head"],
        historical,
        "Department Head",
        "return",
        reason="Correct type",
        fields=["claim_type"],
        nodes=["Department Head"],
    ).json
    saved = post(
        employee,
        path,
        {
            "revision": returned["revision"],
            "claim_type": "Commuting",
            "arranger_id": 2,
            "lines": returned["lines"],
        },
    )
    assert saved.status_code == 200
    assert saved.json["title"] == historical["ticket_number"] + "-employee-Commuting"


def test_company_selection_and_rename(system):
    app, clients = system
    applicant, admin = clients["employee"], clients["admin"]
    ticket = post(applicant, "/tickets", {}).json
    assert ticket["companies"] == [
        {"id": 1, "name": "FACET"},
        {"id": 2, "name": "FACET Atelier"},
    ]
    path = f"/tickets/{ticket['id']}"
    assert (ticket["company_id"], ticket["company_name"]) == (1, "FACET")
    assert get(applicant, ticket["id"])["company_name"] == "FACET"
    # An unassigned legacy draft still requires an explicit choice before submission.
    with app.app_context(), db():
        db().execute(
            "UPDATE tickets SET company_id=NULL,company_name=NULL WHERE id=?",
            (ticket["id"],),
        )
    assert (
        post(applicant, path + "/submit", {"revision": ticket["revision"]}).json[
            "error"
        ]["message"]
        == "Choose a company before submitting."
    )
    data = {
        "revision": ticket["revision"],
        "title": "Supplies",
        "claim_type": "Others",
        "lines": [],
    }
    assert post(applicant, path, {**data, "company_id": 99}).status_code == 422
    saved = post(applicant, path, {**data, "company_id": 2})
    assert saved.json["company_name"] == "FACET Atelier"
    rename = {"expected_name": "FACET Atelier", "name": "New company title"}
    assert post(applicant, "/admin/companies/2", rename).status_code == 403
    assert (
        post(admin, "/admin/companies/2", {**rename, "name": "facet"}).status_code
        == 422
    )
    assert post(admin, "/admin/companies/2", rename).status_code == 200
    assert post(admin, "/admin/companies/2", rename).status_code == 409
    reloaded = get(applicant, ticket["id"])
    assert reloaded["company_name"] == "FACET Atelier"
    assert reloaded["companies"][1]["name"] == "New company title"

    submitted = submit(applicant, draft(applicant))
    returned = decide(
        clients["head"],
        submitted,
        "Department Head",
        "return",
        reason="Correct claim type",
        fields=["claim_type"],
        nodes=["Department Head"],
    ).json
    correction = {
        key: returned[key] for key in ("revision", "title", "claim_type", "lines")
    }
    denied = post(
        applicant, f"/tickets/{returned['id']}", {**correction, "company_id": 2}
    )
    assert denied.status_code == 403
    assert get(applicant, returned["id"])["company_name"] == "FACET"
    assert (
        post(
            admin,
            "/admin/companies/1",
            {"expected_name": "FACET", "name": "Updated title"},
        ).status_code
        == 200
    )
    fresh = post(applicant, "/tickets", {}).json
    assert (fresh["company_id"], fresh["company_name"]) == (1, "Updated title")
    assert get(applicant, returned["id"])["company_name"] == "FACET"


def test_create_replay_preserves_one_draft_and_actor_isolation(system):
    app, cs = system
    key = uuid.uuid4().hex
    first = post(cs["employee"], "/tickets", {}, key)
    replay = post(cs["employee"], "/tickets", {}, key)
    assert first.status_code == replay.status_code == 200
    assert first.json == replay.json
    with app.app_context():
        assert db().execute("SELECT count(*) FROM tickets").fetchone()[0] == 1
    another = post(cs["employee"], "/tickets", {}, uuid.uuid4().hex)
    outsider = post(cs["outsider"], "/tickets", {}, key)
    assert another.status_code == outsider.status_code == 200
    assert len({first.json["id"], another.json["id"], outsider.json["id"]}) == 3
    assert cs["outsider"].get(f"/api/v1/tickets/{first.json['id']}").status_code == 404


def test_save_rejects_incomplete_expense_and_missing_arranger(system):
    _, cs = system
    applicant = cs["employee"]
    ticket = draft(applicant)
    path = f"/tickets/{ticket['id']}"
    data = {k: ticket[k] for k in ("revision", "title", "claim_type", "lines")}
    for field, value in [("date", ""), ("description", "   ")]:
        second = {**ticket["lines"][0], "id": "second", field: value}
        response = post(
            applicant, path, {**data, "lines": [ticket["lines"][0], second]}
        )
        assert (
            response.status_code == 422
            and "date and description" in response.json["error"]["message"]
        )
    assert (
        post(
            applicant, path, {**data, "claim_type": "Commuting", "arranger_id": None}
        ).status_code
        == 422
    )
    assert get(applicant, ticket["id"])["revision"] == ticket["revision"]


@pytest.mark.parametrize("payload", [{}, {"provisional": True}])
def test_new_draft_survives_refresh_and_old_client_unload(system, payload):
    _, cs = system
    applicant = cs["employee"]
    t = post(applicant, "/tickets", payload).json
    path = f"/tickets/{t['id']}"
    assert t["status"] == "Draft" and not t["provisional"]
    assert applicant.get("/api/v1/tickets").json["total"] == 1
    assert (
        post(
            applicant,
            path + "/delete",
            {"revision": t["revision"], "only_provisional": True},
        ).status_code
        == 409
    )
    reopened = get(applicant, t["id"])
    assert (
        reopened["ticket_number"] == t["ticket_number"]
        and reopened["status"] == "Draft"
    )
    assert cs["outsider"].get("/api/v1" + path).status_code == 404


def test_parallel_route_access_and_idempotency(system):
    app, cs = system
    c = cs["employee"]
    t = draft(c)
    key = uuid.uuid4().hex
    payload = {"revision": t["revision"]}
    a = post(c, f"/tickets/{t['id']}/submit", payload, key)
    b = post(c, f"/tickets/{t['id']}/submit", payload, key)
    assert a.json == b.json
    assert cs["outsider"].get(f"/api/v1/tickets/{t['id']}").status_code == 404
    assert cs["admin"].get(f"/api/v1/tickets/{t['id']}").status_code == 403
    assert decide(cs["executive"], a.json, "Executive").status_code == 403
    r = decide(cs["head"], a.json, "Department Head")
    assert r.status_code == 200
    assert (
        next(x for x in r.json["tasks"] if x["node"] == "Executive")["status"]
        == "Waiting"
    )
    r = decide(cs["accountant"], r.json, "Accounting")
    assert (
        next(x for x in r.json["tasks"] if x["node"] == "Executive")["status"]
        == "Pending"
    )
    assert decide(cs["head"], r.json, "Department Head").status_code == 403


def test_reviewers_can_read_progress_and_evidence_but_cannot_edit_claim(system):
    _, cs = system
    ticket = submit(cs["employee"], draft(cs["employee"], kind="Trip / Car"))
    path = f"/tickets/{ticket['id']}"
    rev = {"revision": ticket["revision"]}
    for role in ("hr", "accountant", "executive"):
        client = cs[role]
        view = get(client, ticket["id"])
        assert view["tasks"] == ticket["tasks"] and not view["permissions"]["edit"]
        assert view["attachments"][0]["id"] == ticket["attachments"][0]["id"]
        assert post(client, path, {**rev, "title": "Changed"}).status_code == 403
        assert (
            post(
                client, path + "/uploads", {**rev, "filename": "extra.png"}
            ).status_code
            == 403
        )
        assert post(client, path + "/uploads/previous/remove", rev).status_code == 403
        assert (
            post(client, path + "/comment", {**rev, "text": "Review note"}).status_code
            == 403
        )
    assert decide(cs["hr"], ticket, "HR").status_code == 200


def test_scoped_correction_restarts_every_review(system):
    _, cs = system
    t = submit(cs["employee"], draft(cs["employee"]))
    decide(cs["head"], t, "Department Head")
    r = decide(
        cs["accountant"],
        t,
        "Accounting",
        "return",
        reason="Fix receipt amount",
        fields=["lines"],
        line_ids=["line1"],
        nodes=["Accounting"],
    )
    assert r.status_code == 200, r.json
    t = get(cs["employee"], t["id"])
    payload = {
        "revision": t["revision"],
        "title": "Changed purpose",
        "claim_type": t["claim_type"],
        "lines": t["lines"],
    }
    assert post(cs["employee"], f"/tickets/{t['id']}", payload).status_code == 403
    payload["title"] = t["title"]
    payload["lines"][0]["amount"] = "999.00"
    r = post(cs["employee"], f"/tickets/{t['id']}", payload)
    assert r.status_code == 200
    t = submit(cs["employee"], r.json)
    tasks = [x for x in t["tasks"] if x["workflow_revision"] == 2]
    assert {x["node"]: x["status"] for x in tasks} == {
        "Department Head": "Pending",
        "Accounting": "Waiting",
        "Executive": "Waiting",
        "Final Accounting": "Waiting",
    }
    assert all(
        not x["carried_from"] and not x["decision_actor"] and not x["decided_at"]
        for x in tasks
    )
    assert any(
        x["node"] == "Department Head"
        and x["workflow_revision"] == 1
        and x["status"] == "Approved"
        for x in t["tasks"]
    )
    assert t["id"] == r.json["id"]


def test_return_categories_and_other_explanation(system):
    _, clients = system
    owner, reviewer = clients["employee"], clients["head"]
    ticket = submit(owner, draft(owner))
    path = f"/tickets/{ticket['id']}/decision"
    task = next(task for task in ticket["tasks"] if task["node"] == "Department Head")
    data = {"action": "return", "revision": ticket["revision"], "task_id": task["id"]}
    for invalid in (
        {},
        {"reason_category": "unknown"},
        {"reason_category": "other", "reason": "  "},
    ):
        assert post(reviewer, path, {**data, **invalid}).status_code == 422
    choices = ticket["return_reasons"]
    assert [choice["code"] for choice in choices] == [
        "documents",
        "amount",
        "approval",
        "other",
    ]
    for choice in choices:
        extra = (
            {"reason": "  Missing travel dates  "} if choice["code"] == "other" else {}
        )
        result = decide(
            reviewer,
            ticket,
            "Department Head",
            "return",
            reason_category=choice["code"],
            **extra,
        )
        assert result.status_code == 200
        scope = result.json["return_scope"]
        assert scope["reason_category"] == choice["code"]
        expected = (
            "Missing travel dates" if extra else choice["en"] + " / " + choice["zh"]
        )
        assert scope["reason"] == expected
        assert (
            get(owner, ticket["id"])["events"][-1]["payload"]["reason_category"]
            == choice["code"]
        )
        ticket = submit(owner, result.json)


def test_company_ticket_number(system, monkeypatch):
    import importlib
    from datetime import datetime, timezone

    module = importlib.import_module("backend.tickets")

    class Clock(datetime):
        instant = datetime(2026, 11, 12, 15, 59, tzinfo=timezone.utc)

        @classmethod
        def now(cls, tz=None):
            return cls.instant.astimezone(tz)

    monkeypatch.setattr(module, "datetime", Clock)
    app, cs = system
    first = post(cs["employee"], "/tickets", {}, key="daily-first").json
    assert (
        first["ticket_number"] is None
        and first["draft_number"] == f"DRAFT-{first['draft_day']}-1-employee-Others"
    )
    assert (
        post(
            cs["employee"],
            f"/tickets/{first['id']}/submit",
            {"revision": first["revision"]},
        ).status_code
        == 422
    )
    assert (
        post(
            cs["employee"],
            f"/tickets/{first['id']}/delete",
            {"revision": first["revision"]},
        ).status_code
        == 200
    )
    prepared = draft(cs["employee"])
    assert prepared["draft_sequence"] == 2
    Clock.instant = datetime(2026, 11, 12, 16, 0, tzinfo=timezone.utc)
    following = submit(cs["employee"], prepared)
    assert following["ticket_number"] == "FC000001"
    other = draft(cs["employee"])
    recalled = post(
        cs["employee"],
        f"/tickets/{following['id']}/recall",
        {"revision": following["revision"]},
    )
    assert recalled.status_code == 200 and recalled.json["ticket_number"] == "FC000001"
    assert submit(cs["employee"], recalled.json)["ticket_number"] == "FC000001"
    Clock.instant = datetime(2026, 11, 14, 16, 0, tzinfo=timezone.utc)
    atelier = draft(cs["employee"])
    assert (
        post(
            cs["admin"],
            "/admin/companies/2",
            {"expected_name": "FACET Atelier", "name": "Renamed company"},
        ).status_code
        == 200
    )
    atelier = post(
        cs["employee"],
        f"/tickets/{atelier['id']}",
        {
            "revision": atelier["revision"],
            "company_id": 2,
            "claim_type": atelier["claim_type"],
            "lines": atelier["lines"],
        },
    ).json
    assert submit(cs["employee"], atelier)["ticket_number"] == "FA000001"
    assert submit(cs["employee"], other)["ticket_number"] == "FC000002"
    following = decide(
        cs["head"],
        following,
        "Department Head",
        "return",
        reason="Correct claim type",
        fields=["claim_type"],
        nodes=["Department Head"],
    ).json
    following = post(
        cs["employee"],
        f"/tickets/{following['id']}",
        {
            "revision": following["revision"],
            "claim_type": following["claim_type"],
            "lines": following["lines"],
        },
    ).json
    assert submit(cs["employee"], following)["ticket_number"] == "FC000001"
    listed = cs["employee"].get("/api/v1/tickets?search=FC000001").json["tickets"]
    assert [t["id"] for t in listed] == [following["id"]]


def test_draft_sequence_backfill_uses_hong_kong_creation_day():
    import sqlite3
    from pathlib import Path

    migrations = Path(__file__).resolve().parents[1] / "migrations"
    with sqlite3.connect(":memory:") as conn:
        for path in sorted(migrations.glob("*.sql")):
            if path.name.startswith("021_"):
                break
            conn.executescript(path.read_text(encoding="utf-8-sig"))
        conn.execute(
            "INSERT INTO users(username,password_hash,department) VALUES ('employee','unused','D')"
        )
        dates = ["2026-12-10 15:59:59", "2026-12-10 16:00:00", "2026-12-10 23:59:00"]
        for day in dates:
            conn.execute(
                "INSERT INTO tickets(claimant_id,draft_number,title,updated_at) VALUES (1,'old','old',?)",
                (day,),
            )
        conn.executescript((migrations / "021_draft_sequence.sql").read_text())
        labels = conn.execute("SELECT title FROM tickets ORDER BY id").fetchall()
        assert labels == [
            ("#DRAFT-20261210-1-employee-Others",),
            ("#DRAFT-20261211-1-employee-Others",),
            ("#DRAFT-20261211-2-employee-Others",),
        ]


def test_daily_numbers_concurrent_and_immutable(system):
    import sqlite3
    from concurrent.futures import ThreadPoolExecutor

    app, cs = system

    def create_number(key):
        c = app.test_client()
        with c.session_transaction() as session:
            session["user_id"] = 1
            session["csrf"] = "parallel"
        c.token = "parallel"
        response = post(c, "/tickets", {}, key=key)
        assert response.status_code == 200
        return response.json

    with ThreadPoolExecutor(max_workers=4) as pool:
        rows = list(
            pool.map(
                create_number, ["shared"] * 4 + ["unique-" + str(i) for i in range(4)]
            )
        )
    assert len({r["id"] for r in rows}) == 5
    assert len({r["draft_number"] for r in rows}) == 5
    assert {r["draft_sequence"] for r in rows} == set(range(1, 6))
    assert post(cs["outsider"], "/tickets", {}).json["draft_sequence"] == 6
    assert all(r["ticket_number"] is None for r in rows)
    issued = submit(cs["employee"], draft(cs["employee"]))
    with app.app_context():
        with pytest.raises(sqlite3.IntegrityError), db():
            db().execute(
                "UPDATE tickets SET ticket_number='changed' WHERE id=?", (issued["id"],)
            )


def test_concurrent_first_submissions_share_one_sequence(system):
    from concurrent.futures import ThreadPoolExecutor

    _, clients = system
    applicants = [clients["employee"], clients["outsider"]]
    drafts = [draft(client, kind="Trip / Car") for client in applicants]
    with ThreadPoolExecutor(max_workers=2) as pool:
        submitted = list(pool.map(submit, applicants, drafts))
    assert sorted(ticket["ticket_number"] for ticket in submitted) == [
        "FC000001",
        "FC000002",
    ]


def test_company_ticket_number_limit(system):
    app, clients = system
    employee = clients["employee"]
    with app.app_context(), db():
        db().execute(
            "UPDATE company_ticket_sequences SET last_number=999998 WHERE company_id=1"
        )
    assert submit(employee, draft(employee))["ticket_number"] == "FC999999"
    pending = draft(employee)
    assert (
        post(
            employee,
            f"/tickets/{pending['id']}/submit",
            {"revision": pending["revision"]},
        ).status_code
        == 409
    )
    result = get(employee, pending["id"])
    assert (
        result["status"] == "Draft"
        and result["ticket_number"] is None
        and not result["tasks"]
    )


def test_daily_number_migration_preserves_legacy(tmp_path):
    import sqlite3
    from pathlib import Path

    database = tmp_path / "legacy.sqlite3"
    with sqlite3.connect(database) as conn:
        conn.execute("CREATE TABLE schema_migrations(version TEXT PRIMARY KEY)")
        for path in sorted(
            (Path(__file__).resolve().parents[1] / "migrations").glob("*.sql")
        ):
            if path.name >= "009":
                break
            conn.executescript(path.read_text(encoding="utf-8-sig"))
            conn.execute("INSERT INTO schema_migrations VALUES (?)", (path.name,))
            conn.commit()
        conn.execute(
            "INSERT INTO users(id,username,password_hash,department) VALUES (42,'legacy','synthetic','D')"
        )
        conn.execute(
            "INSERT INTO tickets(id,claimant_id,title) VALUES (123,42,'Existing claim')"
        )
        before = conn.execute("SELECT * FROM tickets").fetchall()
    app = create_app({"TESTING": True, "DATABASE": str(database), "SECRET_KEY": "test"})
    with app.app_context():
        row = tuple(db().execute("SELECT * FROM tickets").fetchone())
        assert row[: len(before[0])] == before[0] and all(
            value is None for value in row[len(before[0]) :]
        )
        assert db().execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert not db().execute("PRAGMA foreign_key_check").fetchall()


def test_payment_lock_retry_and_immutable_settlement(system):
    _, cs = system
    t = ready(cs)
    assert t["payout_role"] == "PAYOUT_HIGH"
    payload = {
        "revision": t["revision"],
        "amount": t["approved_amount"],
        "method": "Bank transfer",
        "date": "2026-11-11",
        "reference": "REF1",
    }
    assert post(cs["payout"], f"/tickets/{t['id']}/payment", payload).status_code == 422
    r = post(
        cs["accountant"],
        f"/tickets/{t['id']}/signature",
        {
            "revision": t["revision"],
            "verified": True,
            "date": "2026-11-11",
            "reference": "paper-1",
        },
    )
    assert r.status_code == 200
    payload["revision"] = r.json["revision"]
    r = post(cs["payout"], f"/tickets/{t['id']}/payment", payload)
    assert r.status_code == 200, r.json
    t = r.json
    assert (
        post(
            cs["accountant"],
            f"/tickets/{t['id']}/adjust",
            {
                "revision": t["revision"],
                "amount": "999",
                "reason": "fix",
                "reconfirmed": True,
            },
        ).status_code
        == 409
    )
    assert (
        post(
            cs["payout"],
            f"/tickets/{t['id']}/payment",
            {**payload, "revision": t["revision"]},
        ).status_code
        == 409
    )
    t = post(
        cs["payout"],
        f"/tickets/{t['id']}/settlement",
        {"revision": t["revision"], "outcome": "Failed", "evidence": "bank rejected"},
    ).json
    assert t["retry_required"] == 1
    t = post(
        cs["payout"],
        f"/tickets/{t['id']}/payment",
        {**payload, "revision": t["revision"]},
    ).json
    t = post(
        cs["payout"],
        f"/tickets/{t['id']}/settlement",
        {"revision": t["revision"], "outcome": "Succeeded", "evidence": "bank settled"},
    ).json
    assert t["status"] == "Paid"
    assert len(t["payments"]) == 2
    assert (
        post(
            cs["accountant"],
            f"/tickets/{t['id']}/adjust",
            {
                "revision": t["revision"],
                "amount": "1",
                "reason": "fix",
                "reconfirmed": True,
            },
        ).status_code
        == 409
    )


def test_applicant_archives_paid_ticket(system):
    _, cs = system
    ticket = ready(cs, "100.00")
    path = f"/tickets/{ticket['id']}/archive"
    assert (
        post(cs["employee"], path, {"revision": ticket["revision"]}).status_code == 409
    )
    paid = post(
        cs["payout"],
        f"/tickets/{ticket['id']}/collection",
        {"signed_and_collected": True, "revision": ticket["revision"]},
    ).json
    revision = {"revision": paid["revision"]}
    assert post(cs["accountant"], path, revision).status_code == 403
    for _ in range(2):
        archived = post(cs["employee"], path, revision).json
        assert (
            archived["archived"]
            and archived["status"] == "Paid"
            and archived["payments"] == paid["payments"]
        )
        assert sum(e["kind"] == "ARCHIVED" for e in archived["events"]) == 1
    for actor, view in [("employee", "mine"), ("accountant", "review")]:
        url = "/api/v1/tickets?view=" + view
        assert (
            cs[actor].get(url + "&status=Archived").json["tickets"][0]["id"]
            == ticket["id"]
        )
        listing = cs[actor].get(url + "&status=Paid").json
        assert listing["total"] == 0 and listing["counts"]["All"] == 1
    assert (
        cs["outsider"].get("/api/v1/tickets?view=all&status=Archived").json["total"]
        == 0
    )


def test_original_upload_filename_visible_and_downloadable(system):
    from urllib.parse import quote

    app, cs = system
    c = cs["employee"]
    t = post(c, "/tickets", {}).json
    name = "報銷單 20260826 (副本).PNG"
    added = attachment(c, t, name=name)
    assert added.status_code == 200
    aid = added.json["attachment_id"]
    path = f"/api/v1/tickets/{t['id']}/files/{aid}"
    for legacy in (False, True):
        if legacy:
            with app.app_context(), db():
                db().execute(
                    "UPDATE attachments SET filename=? WHERE id=?",
                    ("20260826_.PNG", aid),
                )
        assert get(c, t["id"])["attachments"][0]["filename"] == name
        response = c.get(path)
        assert response.data == image_bytes()
        assert (
            "filename*=UTF-8''" + quote(name) in response.headers["Content-Disposition"]
        )


def test_upload_validation_duplicate_and_private_download(system):
    _, cs = system
    t = draft(cs["employee"])
    r = attachment(cs["employee"], t)
    assert r.json["duplicate"]
    t = get(cs["employee"], t["id"])
    assert len(t["attachments"]) == 1
    aid = t["attachments"][0]["id"]
    assert (
        cs["outsider"].get(f"/api/v1/tickets/{t['id']}/files/{aid}").status_code == 404
    )
    assert (
        cs["employee"].get(f"/api/v1/tickets/{t['id']}/files/{aid}").data
        == image_bytes()
    )
    assert (
        attachment(cs["employee"], t, b"<script>bad</script>", "bad.png").status_code
        == 422
    )
    t = get(cs["employee"], t["id"])
    assert (
        post(
            cs["employee"], f"/tickets/{t['id']}/submit", {"revision": t["revision"]}
        ).status_code
        == 422
    )
    for job in t["uploads"]:
        assert (
            post(
                cs["employee"],
                f"/tickets/{t['id']}/uploads/{job['id']}/remove",
                {"revision": get(cs["employee"], t["id"])["revision"]},
            ).status_code
            == 200
        )
    assert (
        submit(cs["employee"], get(cs["employee"], t["id"]))["status"]
        == "Pending approval"
    )


def test_conversion_stale_save_and_batch_versions(system):
    _, cs = system
    t = draft(cs["employee"])
    line = t["lines"][0]
    line.update(
        currency="USD",
        original_amount="10.005",
        rate="7.8",
        rate_reference="Bank rate",
        amount="999999",
    )
    p = {
        "revision": t["revision"],
        "title": t["title"],
        "claim_type": t["claim_type"],
        "lines": [line],
    }
    r = post(cs["employee"], f"/tickets/{t['id']}", p)
    assert r.json["claimed_amount"] == "78.04"
    assert post(cs["employee"], f"/tickets/{t['id']}", p).status_code == 409
    t = ready(cs, "1000.00")
    assert t["payout_role"] == "PAYOUT_LOW"
    p = {"revision": t["revision"], "week": "2026-11-11", "operator_id": 6}
    r = post(cs["accountant"], f"/tickets/{t['id']}/batch", p)
    assert r.status_code == 200, r.json
    t = r.json
    r = post(
        cs["accountant"],
        f"/tickets/{t['id']}/batch",
        {**p, "revision": t["revision"], "week": "2026-11-18"},
    )
    assert r.status_code == 200
    assert sum(b["active"] for b in r.json["batches"]) == 1
    t = r.json
    r = post(
        cs["accountant"],
        f"/tickets/{t['id']}/adjust",
        {
            "revision": t["revision"],
            "amount": "1000.01",
            "reason": "Verified correction",
            "reconfirmed": True,
        },
    )
    assert r.status_code == 200
    assert r.json["claimed_amount"] == "1000.00"
    assert r.json["payout_role"] == "PAYOUT_HIGH"
    assert sum(b["active"] for b in r.json["batches"]) == 1


def test_missing_routes_admin_separation_and_filters(system):
    app, cs = system
    t = draft(cs["employee"], kind="Trip / Car")
    with app.app_context(), db():
        db().execute("DELETE FROM approval_policies WHERE claim_type='Trip / Car'")
    assert (
        post(
            cs["employee"], f"/tickets/{t['id']}/submit", {"revision": t["revision"]}
        ).status_code
        == 422
    )
    assert (
        post(
            cs["employee"],
            "/admin/grants",
            {"user_id": 1, "permission": "ACCOUNTING", "department": "*"},
        ).status_code
        == 403
    )
    definition = {
        "HR": [2],
        "Accounting": [3],
        "Executive": [4],
        "Final Accounting": [3],
    }
    assert (
        post(
            cs["admin"],
            "/admin/policies",
            {"claim_type": "Trip / Car", "department": "D", "definition": definition},
        ).status_code
        == 409
    )
    assert (
        post(
            cs["admin"],
            "/admin/policies",
            {"claim_type": "Trip / Car", "definition": definition},
        ).status_code
        == 200
    )
    t = submit(cs["employee"], t)
    assert cs["hr"].get("/api/v1/tickets?view=review").json["total"] == 1
    assert cs["outsider"].get("/api/v1/tickets?view=all").json["counts"]["All"] == 0
    assert cs["admin"].get("/api/v1/tickets?view=all").status_code == 403
    assert (
        cs["employee"]
        .get("/api/v1/tickets?type=Others&type=Trip%20/%20Car&search=stationery")
        .json["total"]
        == 1
    )
    assert (
        cs["employee"]
        .get("/api/v1/tickets?status=Paid")
        .json["counts"]["Pending approval"]
        == 1
    )
    assert cs["employee"].get("/api/v1/tickets?department=other").json["total"] == 0


def test_others_resolves_account_head_once_at_submission(system):
    app, cs = system
    applicant = cs["employee"]
    ticket = draft(applicant)
    for head in (None, 8):
        with app.app_context(), db():
            db().execute("UPDATE users SET supervisor_id=? WHERE id=1", (head,))
        rejected = post(
            applicant,
            f"/tickets/{ticket['id']}/submit",
            {"revision": ticket["revision"]},
        )
        assert (
            rejected.status_code == 422
            and "Contact HR" in rejected.json["error"]["message"]
        )
    with app.app_context(), db():
        db().execute("UPDATE users SET supervisor_id=7 WHERE id=1")
    ticket = submit(applicant, ticket)
    assert next(task for task in ticket["tasks"] if task["node"] == "Department Head")[
        "assignees"
    ] == [7]
    assert cs["head"].get(f"/api/v1/tickets/{ticket['id']}").status_code == 404
    returned = decide(
        cs["outsider"],
        ticket,
        "Department Head",
        "return",
        reason="Correct claim type",
        fields=["claim_type"],
        nodes=["Department Head"],
    ).json
    with app.app_context(), db():
        db().execute("UPDATE users SET supervisor_id=5 WHERE id=1")
    again = submit(applicant, returned)
    assert decide(cs["outsider"], again, "Department Head").status_code == 200


def test_accounting_review_visibility_follows_current_route(system):
    app, cs = system
    with app.app_context(), db():
        db().execute("DELETE FROM operational_grants WHERE user_id=3")
    pending_payment = ready(cs, "200.30")
    unsubmitted = draft(cs["employee"])
    accounting = cs["accountant"]
    review = "/api/v1/tickets?view=review"
    result = accounting.get(review).json
    assert result["counts"]["Awaiting payment"] == 1 and result["counts"]["Draft"] == 1
    assert (
        accounting.get(review + "&status=Awaiting%20payment").json["tickets"][0]["id"]
        == pending_payment["id"]
    )
    assert not any(t["assigned"] for t in result["tickets"])
    detail = accounting.get(f"/api/v1/tickets/{unsubmitted['id']}").json
    assert not any(detail["permissions"].values())
    assert cs["outsider"].get(review).json["total"] == 0
    with app.app_context(), db():
        policy = {
            "Department Head": [],
            "Accounting": [7],
            "Executive": [4],
            "Final Accounting": [3],
        }
        db().execute(
            "INSERT INTO approval_policies(claim_type,department,definition) VALUES('Others','D',?)",
            (json.dumps(policy),),
        )
    assert accounting.get(f"/api/v1/tickets/{unsubmitted['id']}").status_code == 404
    assert accounting.get(f"/api/v1/tickets/{pending_payment['id']}").status_code == 200
    assert cs["outsider"].get(review).json["total"] == 2


def test_head_exemption_and_three_routes(system):
    app, cs = system
    t = draft(cs["head"])
    t = submit(cs["head"], t)
    head = next(x for x in t["tasks"] if x["node"] == "Department Head")
    assert head["status"] == "Exempt"
    assert "exemption" in head["reason"]
    assert (
        next(x for x in t["tasks"] if x["node"] == "Accounting")["status"] == "Pending"
    )
    policy = {
        "claim_type": "Commuting",
        "definition": {"Accounting": [3], "Executive": [4], "Final Accounting": [3]},
    }
    assert post(cs["admin"], "/admin/policies", policy).status_code == 200
    policy["definition"]["Arranger"] = []
    assert post(cs["admin"], "/admin/policies", policy).status_code == 200
    t = submit(cs["employee"], draft(cs["employee"], kind="Commuting"))
    assert next(x for x in t["tasks"] if x["node"] == "Arranger")["assignees"] == [2]
    assert {x["node"] for x in t["tasks"] if x["status"] == "Pending"} == {"Arranger"}
    assert decide(cs["hr"], t, "Arranger").status_code == 200
    assert decide(cs["accountant"], t, "Accounting").status_code == 200


def test_signature_invalidated_and_settlement_database_guard(system):
    app, cs = system
    t = ready(cs, "1000.00")
    t = post(
        cs["accountant"],
        f"/tickets/{t['id']}/signature",
        {
            "revision": t["revision"],
            "verified": True,
            "date": "2026-11-11",
            "reference": "paper",
        },
    ).json
    t = post(
        cs["accountant"],
        f"/tickets/{t['id']}/adjust",
        {
            "revision": t["revision"],
            "amount": "999.99",
            "reason": "corrected",
            "reconfirmed": True,
        },
    ).json
    assert t["signatures"][0]["payable_revision"] != t["payable_revision"]
    p = {
        "revision": t["revision"],
        "amount": t["approved_amount"],
        "method": "Cash",
        "date": "2026-11-11",
        "reference": "cash",
        "cash_success": True,
        "evidence": "handover",
    }
    assert post(cs["payout"], f"/tickets/{t['id']}/payment", p).status_code == 422
    t = post(
        cs["accountant"],
        f"/tickets/{t['id']}/signature",
        {
            "revision": t["revision"],
            "verified": True,
            "date": "2026-11-11",
            "reference": "new paper",
        },
    ).json
    r = post(
        cs["payout"], f"/tickets/{t['id']}/payment", {**p, "revision": t["revision"]}
    )
    assert r.status_code == 200
    assert r.json["status"] == "Paid"
    import sqlite3

    with app.app_context():
        with pytest.raises(sqlite3.IntegrityError):
            db().execute(
                "UPDATE payment_attempts SET amount=? WHERE ticket_id=?", ("1", t["id"])
            )
        with pytest.raises(sqlite3.IntegrityError):
            db().execute(
                "UPDATE tickets SET approved_amount=? WHERE id=?", ("1", t["id"])
            )


def test_backup_restore_contains_evidence(system, tmp_path):
    app, cs = system
    t = draft(cs["employee"])
    from scripts.storage import backup

    target = backup(app.config["DATABASE"], tmp_path / "backup.sqlite3")
    restored = backup(target, tmp_path / "restored.sqlite3")
    import sqlite3

    with sqlite3.connect(restored) as conn:
        relative, content = conn.execute(
            "SELECT storage_path,content FROM attachments WHERE ticket_id=?", (t["id"],)
        ).fetchone()
        assert content == b""
        assert (
            restored.with_suffix(".attachments") / relative
        ).read_bytes() == image_bytes()
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"


def test_concurrent_submission_has_single_workflow(system):
    app, cs = system
    t = draft(cs["employee"])
    from concurrent.futures import ThreadPoolExecutor

    def send():
        c = app.test_client()
        with c.session_transaction() as session:
            session["user_id"] = 1
            session["csrf"] = "parallel"
        c.token = "parallel"
        return post(
            c, f"/tickets/{t['id']}/submit", {"revision": t["revision"]}
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: send(), range(2)))
    assert sorted(results) == [200, 409]
    with app.app_context():
        assert (
            db()
            .execute("SELECT count(*) FROM review_tasks WHERE ticket_id=?", (t["id"],))
            .fetchone()[0]
            == 4
        )


def test_expense_order_is_editable_after_return(system):
    _, clients = system
    employee = clients["employee"]
    ticket = draft(employee)
    route = f"/tickets/{ticket['id']}"
    first = ticket["lines"][0]
    second = {**first, "id": "second", "receipt_id": ticket["attachments"][0]["id"]}

    def save_lines(lines):
        return post(
            employee,
            route,
            {
                "revision": ticket["revision"],
                "title": ticket["title"],
                "claim_type": ticket["claim_type"],
                "lines": lines,
            },
        )

    ticket = save_lines([first, second]).json
    assert save_lines([second, first]).status_code == 200
    ticket = get(employee, ticket["id"])
    assert [line["id"] for line in ticket["lines"]] == ["second", first["id"]]
    ticket = submit(employee, ticket)
    ticket = decide(
        clients["head"],
        ticket,
        "Department Head",
        "return",
        reason="Correct one line",
        fields=["lines"],
        line_ids=["second"],
        nodes=["Department Head"],
    ).json
    assert save_lines([first, second]).status_code == 200


def test_removing_expense_preserves_receipt_and_remaining_links(system):
    _, clients = system
    employee = clients["employee"]
    ticket = draft(employee)
    route = f"/tickets/{ticket['id']}"
    receipt = ticket["attachments"][0]["id"]
    first = ticket["lines"][0]
    second = {**first, "id": "line2", "receipt_id": receipt, "amount": "12.34"}
    fields = {"title": ticket["title"], "claim_type": ticket["claim_type"]}
    ticket = post(
        employee,
        route,
        {**fields, "revision": ticket["revision"], "lines": [first, second]},
    ).json
    ticket = post(
        employee,
        f"{route}/files/{receipt}",
        {"revision": ticket["revision"], "line_ids": [first["id"], second["id"]]},
    ).json
    for lines, total in [([second], "12.34"), ([], "0.00")]:
        response = post(
            employee, route, {**fields, "revision": ticket["revision"], "lines": lines}
        )
        assert response.status_code == 200, response.json
        ticket = response.json
        assert ticket["claimed_amount"] == total
        assert ticket["attachments"][0]["line_ids"] == [line["id"] for line in lines]
    assert employee.get(f"/api/v1{route}/files/{receipt}").data == image_bytes()


def test_optional_many_to_many_receipts(system):
    app, clients = system
    employee = clients["employee"]
    ticket = post(employee, "/tickets", {}).json
    route = f"/tickets/{ticket['id']}"
    fields = {
        "claim_type": "Others",
        "title": "Taxi",
        "lines": [
            {
                "id": "fare",
                "date": "2026-12-01",
                "description": "Taxi fare",
                "amount": "8.50",
            }
        ],
    }
    saved = post(
        employee, route, {**fields, "company_id": 1, "revision": ticket["revision"]}
    )
    assert saved.status_code == 200
    ticket = saved.json
    assert submit(employee, ticket)["status"] == "Pending approval"
    ticket = post(employee, "/tickets", {}).json
    route = f"/tickets/{ticket['id']}"
    ticket = post(employee, route, {**fields, "revision": ticket["revision"]}).json
    assert attachment(employee, ticket).status_code == 200
    ticket = get(employee, ticket["id"])
    first = ticket["attachments"][0]["id"]
    fields["lines"][0]["receipt_id"] = first
    ticket = post(employee, route, {**fields, "revision": ticket["revision"]}).json
    raw = io.BytesIO()
    Image.new("RGB", (2, 2), "green").save(raw, format="PNG")
    assert attachment(employee, ticket, raw.getvalue(), "other.png").status_code == 200
    ticket = get(employee, ticket["id"])
    second = ticket["attachments"][1]["id"]
    ticket = post(
        employee,
        f"{route}/files/{second}",
        {"revision": ticket["revision"], "line_ids": ["fare"]},
    ).json
    assert [a["line_ids"] for a in ticket["attachments"]] == [["fare"], ["fare"]]
    both = {**fields["lines"][0], "id": "parking", "receipt_ids": [first, second]}
    ticket = post(
        employee,
        route,
        {
            **fields,
            "revision": ticket["revision"],
            "lines": [{**fields["lines"][0], "receipt_ids": [first, second]}, both],
        },
    ).json
    assert [a["line_ids"] for a in ticket["attachments"]] == [
        ["fare", "parking"],
        ["fare", "parking"],
    ]
    assert ticket["claimed_amount"] == "17.00"
    submitted = submit(employee, ticket)
    ticket = post(employee, route + "/recall", {"revision": submitted["revision"]}).json
    rejected = post(
        employee,
        route,
        {
            **fields,
            "revision": ticket["revision"],
            "lines": [{**both, "receipt_ids": [999999]}],
        },
    )
    assert rejected.status_code == 422
    fields["lines"][0]["receipt_id"] = second
    ticket = post(employee, route, {**fields, "revision": ticket["revision"]}).json
    assert [a["line_ids"] for a in ticket["attachments"]] == [[], ["fare"]]
    with app.app_context():
        snapshot = (
            db()
            .execute(
                "SELECT snapshot FROM ticket_revisions WHERE ticket_id=?",
                (ticket["id"],),
            )
            .fetchone()[0]
        )
        assert json.loads(snapshot)["attachment_links"] == {
            str(aid): ["fare", "parking"] for aid in (first, second)
        }


def test_upload_to_incomplete_expense(system):
    _, cs = system
    c = cs["employee"]
    t = post(c, "/tickets", {}).json
    path = f"/tickets/{t['id']}"
    t = post(
        c,
        path,
        {
            "revision": t["revision"],
            "for_upload": True,
            "title": "",
            "claim_type": "Trip / Car",
            "lines": [{"id": "fare"}],
        },
    ).json
    job = post(
        c,
        path + "/uploads",
        {"revision": t["revision"], "filename": "fare.png", "line_ids": ["fare"]},
    ).json
    r = c.post(
        "/api/v1" + path + "/uploads/" + job["id"],
        data={
            "revision": str(t["revision"]),
            "line_ids": '["fare"]',
            "file": (io.BytesIO(image_bytes()), "fare.png"),
        },
        headers={"X-CSRF-Token": c.token},
    )
    assert r.status_code == 200
    t = get(c, t["id"])
    assert t["attachments"][0]["line_ids"] == ["fare"]
    assert t["lines"][0]["description"] == ""
    assert post(c, path + "/submit", {"revision": t["revision"]}).status_code == 422
    t = post(
        c,
        path,
        {
            "revision": t["revision"],
            "company_id": 1,
            "title": "Empty ticket",
            "claim_type": "Others",
            "lines": [],
        },
    ).json
    assert post(c, path + "/submit", {"revision": t["revision"]}).status_code == 422


def test_file_replacement_keeps_original_and_scope(system):
    _, cs = system
    t = submit(cs["employee"], draft(cs["employee"]))
    t = decide(
        cs["head"],
        t,
        "Department Head",
        "return",
        reason="Replace receipt",
        fields=["attachments"],
        line_ids=[],
        nodes=["Department Head"],
    ).json
    original = t["attachments"][0]["id"]
    c = cs["employee"]
    job = post(
        c,
        f"/tickets/{t['id']}/uploads",
        {"revision": t["revision"], "filename": "replacement.png"},
    ).json
    data = io.BytesIO()
    Image.new("RGB", (4, 4), "blue").save(data, format="PNG")
    r = c.post(
        f"/api/v1/tickets/{t['id']}/uploads/{job['id']}",
        data={
            "revision": str(t["revision"]),
            "replaces_id": str(original),
            "file": (io.BytesIO(data.getvalue()), "replacement.png"),
        },
        headers={"X-CSRF-Token": c.token},
    )
    assert r.status_code == 200, r.json
    t = get(c, t["id"])
    assert len(t["attachments"]) == 2
    assert sum(a["active"] for a in t["attachments"]) == 1
    assert c.get(f"/api/v1/tickets/{t['id']}/files/{original}").data == image_bytes()
    assert (
        post(
            c,
            f"/tickets/{t['id']}/files/{original}",
            {"revision": t["revision"], "remove": True},
        ).status_code
        == 404
    )


def test_return_comment_and_applicant_corrections(system):
    app, cs = system
    c = cs["employee"]
    t = submit(c, draft(c))
    path = f"/tickets/{t['id']}"
    original = t["attachments"][0]["id"]
    assert (
        decide(cs["head"], t, "Department Head", "return", reason="   ").status_code
        == 422
    )
    comment = "Please replace the receipt.\nCorrect the fare."
    t = decide(cs["head"], t, "Department Head", "return", reason=comment).json
    assert get(c, t["id"])["return_scope"]["reason"] == comment
    assert (
        post(
            cs["head"],
            f"{path}/files/{original}",
            {"revision": t["revision"], "remove": True},
        ).status_code
        == 403
    )
    t = post(
        c, f"{path}/files/{original}", {"revision": t["revision"], "remove": True}
    ).json
    assert not any(a["active"] for a in t["attachments"])
    with app.app_context():
        assert (
            db()
            .execute("SELECT storage_path FROM attachments WHERE id=?", (original,))
            .fetchone()[0]
        )
    output = io.BytesIO()
    Image.new("RGB", (6, 7), "blue").save(output, "PNG")
    aid = attachment(c, t, output.getvalue(), "corrected.png").json["attachment_id"]
    t = get(c, t["id"])

    def save(lines):
        r = post(
            c,
            path,
            {
                "title": t["title"],
                "claim_type": t["claim_type"],
                "revision": t["revision"],
                "lines": lines,
            },
        )
        assert r.status_code == 200, r.json
        return r.json

    edited = {**t["lines"][0], "receipt_id": aid, "amount": "25.00"}
    added = {**edited, "id": "added", "amount": "30.00"}
    t = save([edited, added])
    t = save([added])
    t = submit(c, t)
    assert t["claimed_amount"] == "30.00" and t["workflow_revision"] == 2
    assert any(
        e["kind"] == "RETURNED" and e["payload"]["reason"] == comment
        for e in t["events"]
    )


def test_pdf_with_embedded_evidence_is_download_only(system):
    from pypdf import PdfWriter

    _, clients = system
    employee = clients["employee"]
    ticket = draft(employee)
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    writer.add_attachment("details.txt", b"Synthetic ticket details")
    out = io.BytesIO()
    writer.write(out)
    response = attachment(employee, ticket, out.getvalue(), "ticket.pdf")
    assert response.status_code == 200, response.json
    file_id = response.json["attachment_id"]
    url = f"/api/v1/tickets/{ticket['id']}/files/{file_id}?preview=1"
    download = employee.get(url)
    assert download.data == out.getvalue()
    assert download.headers["Content-Disposition"].startswith("attachment;")
    assert clients["outsider"].get(url).status_code == 404
    preview = url.replace("preview=1", "view=1")
    assert b"/pdf-viewer.js" in employee.get(preview).data
    assert b"data:image/png;base64," in employee.get(preview + "&simple=1").data
    assert clients["outsider"].get(preview).status_code == 404
    assert employee.get(preview + "&simple=1&page=2").status_code == 404


def test_supported_documents_limits_and_invalid_fields(system):
    _, cs = system
    c = cs["employee"]
    t = draft(c)
    from pypdf import PdfWriter

    out = io.BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    writer.write(out)
    assert attachment(c, t, out.getvalue(), "receipt.pdf").status_code == 200
    t = get(c, t["id"])
    import zipfile

    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr(
            "[Content_Types].xml",
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
        )
        z.writestr(
            "word/document.xml",
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Rail receipt</w:t></w:r></w:p></w:body></w:document>',
        )
    assert attachment(c, t, out.getvalue(), "receipt.docx").status_code == 200
    t = get(c, t["id"])
    for file in t["attachments"]:
        path = f"/api/v1/tickets/{t['id']}/files/{file['id']}?view=1"
        response = c.get(path)
        assert (
            response.status_code == 200 and cs["outsider"].get(path).status_code == 404
        )
        if file["filename"].endswith(".docx"):
            assert (
                b"Rail receipt" in response.data
                and b"Download original" in response.data
            )
        elif file["filename"].endswith(".pdf"):
            assert b"/pdf-viewer.js" in response.data
        else:
            assert response.headers["Content-Disposition"].startswith("inline;")
    assert attachment(c, t, b"x" * 10_000_001, "large.png").status_code == 422
    assert attachment(c, t, b"<html/>", "receipt.html").status_code == 422
    assert (
        post(
            c,
            f"/tickets/{t['id']}/comment",
            {"revision": t["revision"], "text": {"bad": "value"}},
        ).status_code
        == 422
    )
    assert (
        post(
            c,
            f"/tickets/{t['id']}",
            {
                "revision": t["revision"],
                "title": "x",
                "claim_type": "Others",
                "lines": [{"amount": "NaN"}],
            },
        ).status_code
        == 422
    )
    assert (
        post(
            c,
            f"/tickets/{t['id']}",
            {
                "revision": t["revision"],
                "title": "x",
                "claim_type": "Others",
                "lines": [{"amount": "1.001"}],
            },
        ).status_code
        == 422
    )


def test_active_attachment_limit_and_report_access(system):
    app, cs = system
    c = cs["employee"]
    t = draft(c)
    with app.app_context(), db():
        for i in range(98):
            db().execute(
                "INSERT INTO attachments(ticket_id,filename,mime,size,digest,content,uploader_id) VALUES (?,?,?,?,?,?,?)",
                (t["id"], f"{i}.png", "image/png", 1, f"digest{i}", b"x", 1),
            )
    real = io.BytesIO()
    Image.new("RGB", (6, 6), "blue").save(real, format="PNG")
    assert attachment(c, t, real.getvalue(), "hundred.png").status_code == 200
    t = get(c, t["id"])
    ids = [a["id"] for a in t["attachments"]]
    path = f"/tickets/{t['id']}"
    lines = [
        {**t["lines"][0], "id": str(i), "receipt_ids": ids[:20] if i < 2 else []}
        for i in range(50)
    ]
    payload = {
        "title": t["title"],
        "claim_type": t["claim_type"],
        "lines": lines,
        "revision": t["revision"],
    }
    t = post(c, path, payload).json
    assert len(t["lines"]) == 50
    payload["revision"] = t["revision"]
    assert (
        post(
            c, path, {**payload, "lines": lines + [dict(lines[-1], id="extra")]}
        ).status_code
        == 422
    )
    assert (
        post(
            c, path, {**payload, "lines": [dict(lines[0], receipt_ids=ids[:21])]}
        ).status_code
        == 422
    )
    assert (
        post(
            c, f"{path}/files/{ids[20]}", {"revision": t["revision"], "line_ids": ["0"]}
        ).status_code
        == 422
    )
    duplicate = post(
        c,
        path + "/uploads",
        {"revision": t["revision"], "filename": "receipt.png", "line_ids": ["0"]},
    ).json
    response = c.post(
        "/api/v1" + path + "/uploads/" + duplicate["id"],
        data={
            "revision": str(t["revision"]),
            "line_ids": '["0"]',
            "file": (io.BytesIO(image_bytes()), "receipt.png"),
        },
        headers={"X-CSRF-Token": c.token},
    )
    assert response.status_code == 200 and response.json["duplicate"]
    t = get(c, t["id"])
    limited = post(
        c,
        path + "/uploads",
        {"revision": t["revision"], "filename": "another.png", "line_ids": ["0"]},
    ).json
    large = io.BytesIO()
    Image.new("RGB", (8, 8), "green").save(large, format="PNG")
    large.seek(0)
    response = c.post(
        "/api/v1" + path + "/uploads/" + limited["id"],
        data={
            "revision": str(t["revision"]),
            "line_ids": '["0"]',
            "file": (large, "another.png"),
        },
        headers={"X-CSRF-Token": c.token},
    )
    assert response.json["error"]["message"] == "Maximum 20 attachments per expense."
    f = io.BytesIO()
    Image.new("RGB", (5, 5), "green").save(f, format="PNG")
    assert attachment(c, t, f.getvalue(), "extra.png").status_code == 422
    assert (
        post(c, path + "/delete", {"revision": get(c, t["id"])["revision"]}).status_code
        == 200
    )
    t = ready(cs)
    t = post(
        cs["accountant"],
        f"/tickets/{t['id']}/batch",
        {"revision": t["revision"], "week": "2026-11-11", "operator_id": 6},
    ).json
    bid = t["batches"][0]["batch_id"]
    r = cs["payout"].get(f"/api/v1/batches/{bid}/reports/1")
    assert r.status_code == 200
    assert r.json["total"] == "1000.01"
    assert cs["outsider"].get(f"/api/v1/batches/{bid}/reports/1").status_code == 404
    assert cs["admin"].get(f"/api/v1/batches/{bid}/reports/1").status_code == 403


def test_delete_draft_access_revision_and_evidence(system):
    app, cs = system
    c = cs["employee"]
    t = draft(c)
    tid = t["id"]
    path = f"/tickets/{tid}/delete"
    assert post(cs["outsider"], path, {"revision": t["revision"]}).status_code == 404
    assert post(cs["accountant"], path, {"revision": t["revision"]}).status_code == 403
    assert post(c, path, {"revision": t["revision"] - 1}).status_code == 409
    assert post(c, path, {"revision": t["revision"]}).status_code == 200
    assert c.get(f"/api/v1/tickets/{tid}").status_code == 404
    assert (
        c.get(f"/api/v1/tickets/{tid}/files/{t['attachments'][0]['id']}").status_code
        == 404
    )
    assert c.get("/api/v1/tickets").json["counts"]["All"] == 0
    assert (
        post(c, f"/tickets/{tid}/submit", {"revision": t["revision"]}).status_code
        == 404
    )
    new = post(c, "/tickets", {}).json
    assert new["id"] > tid
    with app.app_context():
        assert (
            db()
            .execute(
                "SELECT count(*) FROM ticket_events WHERE ticket_id=? AND kind='DRAFT_DELETED'",
                (tid,),
            )
            .fetchone()[0]
            == 1
        )


def test_submitted_and_returned_tickets_cannot_be_deleted(system):
    _, cs = system
    t = submit(cs["employee"], draft(cs["employee"]))
    assert (
        post(
            cs["employee"], f"/tickets/{t['id']}/delete", {"revision": t["revision"]}
        ).status_code
        == 409
    )
    t = decide(
        cs["head"],
        t,
        "Department Head",
        "return",
        reason="Fix details",
        fields=["lines"],
        line_ids=[],
        nodes=["Department Head"],
    ).json
    assert (
        post(
            cs["employee"], f"/tickets/{t['id']}/delete", {"revision": t["revision"]}
        ).status_code
        == 409
    )


def test_removed_draft_file_stays_private_after_submission(system):
    app, cs = system
    c = cs["employee"]
    t = draft(c)
    aid = t["attachments"][0]["id"]
    from pathlib import Path

    with app.app_context():
        relative = (
            db()
            .execute("SELECT storage_path FROM attachments WHERE id=?", (aid,))
            .fetchone()[0]
        )
        stored_file = Path(app.config["ATTACHMENT_ROOT"]) / relative
        assert stored_file.is_file()
    path = f"/api/v1/tickets/{t['id']}/files/{aid}"
    t = post(
        c,
        f"/tickets/{t['id']}/files/{aid}",
        {"revision": t["revision"], "remove": True},
    ).json
    assert c.get(path).status_code == 404
    assert c.get(path + "?preview=1").status_code == 404
    assert not t["attachments"]
    raw = io.BytesIO()
    Image.new("RGB", (4, 4), "green").save(raw, format="PNG")
    assert attachment(c, t, raw.getvalue(), "new.png").status_code == 200
    t = get(c, t["id"])
    assert t["attachments"][0]["line_ids"] == []
    new_id = t["attachments"][0]["id"]
    t = post(
        c,
        f"/tickets/{t['id']}/files/{new_id}",
        {"revision": t["revision"], "line_ids": ["line1"]},
    ).json
    t = submit(c, t)
    assert aid not in [a["id"] for a in t["attachments"]]
    assert c.get(path).status_code == 404
    assert cs["head"].get(path).status_code == 404
    assert cs["outsider"].get(path).status_code == 404
    with app.app_context():
        row = (
            db()
            .execute("SELECT storage_path,content FROM attachments WHERE id=?", (aid,))
            .fetchone()
        )
        assert row["content"] == b""
        assert row["storage_path"] is None
        assert not stored_file.exists()


def test_removed_draft_file_can_be_explicitly_uploaded_again(system):
    _, cs = system
    c = cs["employee"]
    t = draft(c)
    aid = t["attachments"][0]["id"]
    t = post(
        c,
        f"/tickets/{t['id']}/files/{aid}",
        {"revision": t["revision"], "remove": True},
    ).json
    assert attachment(c, t).json["duplicate"] is False
    t = get(c, t["id"])
    assert [a["id"] for a in t["attachments"]] == [aid]
    assert c.get(f"/api/v1/tickets/{t['id']}/files/{aid}").data == image_bytes()


@pytest.mark.parametrize("batch_scope", ["D", "*"])
def test_batch_department_snapshot_survives_employee_transfer(system, batch_scope):
    app, cs = system
    t = ready(cs)
    response = post(
        cs["accountant"],
        f"/tickets/{t['id']}/batch",
        {"revision": t["revision"], "week": "2026-11-11", "operator_id": 6},
    )
    assert response.status_code == 200
    bid = response.json["batches"][0]["batch_id"]
    report_path = f"/api/v1/batches/{bid}/reports/1"
    original = cs["accountant"].get(report_path).json
    with app.app_context(), db():
        db().execute("UPDATE users SET department='NEW' WHERE id=1")
        db().execute(
            "UPDATE operational_grants SET department=? WHERE user_id=3 AND permission='BATCH'",
            (batch_scope,),
        )
        db().execute("INSERT INTO operational_grants VALUES (7,'BATCH','NEW')")
    assert get(cs["employee"], t["id"])["department"] == "D"
    assert [
        b["id"] for b in cs["accountant"].get("/api/v1/batches").json["batches"]
    ] == [bid]
    assert cs["accountant"].get(report_path).json == original
    assert cs["outsider"].get("/api/v1/batches").json["batches"] == []
    assert cs["outsider"].get(report_path).status_code == 404
    assert cs["payout"].get(report_path).status_code == 200
    with app.app_context(), db():
        db().execute(
            "DELETE FROM operational_grants WHERE user_id=3 AND permission='BATCH'"
        )
    # The assigned final reviewer retains report access independently of the batch grant.
    assert [
        b["id"] for b in cs["accountant"].get("/api/v1/batches").json["batches"]
    ] == [bid]
    assert cs["accountant"].get(report_path).json == original
    with app.app_context(), db():
        db().execute(
            "UPDATE operational_grants SET department='D' WHERE user_id=7 AND permission='BATCH'"
        )
    assert cs["outsider"].get(report_path).status_code == 200
    with app.app_context(), db():
        db().execute(
            "DELETE FROM operational_grants WHERE user_id=7 AND permission='BATCH'"
        )
    assert cs["outsider"].get(report_path).status_code == 404


def test_batch_legacy_department_fallback(system):
    app, cs = system
    t = ready(cs)
    t = post(
        cs["accountant"],
        f"/tickets/{t['id']}/batch",
        {"revision": t["revision"], "week": "2026-11-11", "operator_id": 6},
    ).json
    bid = t["batches"][0]["batch_id"]
    with app.app_context(), db():
        db().execute(
            "UPDATE tickets SET claimant_department=NULL WHERE id=?", (t["id"],)
        )
    assert [
        b["id"] for b in cs["accountant"].get("/api/v1/batches").json["batches"]
    ] == [bid]
    assert cs["accountant"].get(f"/api/v1/batches/{bid}/reports/1").status_code == 200

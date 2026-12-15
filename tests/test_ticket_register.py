from pathlib import Path

from samples import draft, post, submit

from backend.models import db


def test_register_scope_and_retained_numbers(system):
    app, cs = system
    url = "/api/v1/admin/ticket-register"
    applicant = cs["employee"]
    post(applicant, "/tickets", {})
    primary = submit(applicant, draft(applicant))
    path = f"/tickets/{primary['id']}"
    recalled = post(applicant, path + "/recall", {"revision": primary["revision"]}).json
    assert (
        post(
            applicant, path + "/delete", {"revision": recalled["revision"]}
        ).status_code
        == 200
    )
    with app.app_context(), db():
        conn = db()
        conn.execute("INSERT INTO user_roles VALUES(3,'TICKET_REGISTER')")
        conn.executescript(
            (
                Path(__file__).resolve().parents[1]
                / "migrations/023_ticket_register.sql"
            ).read_text()
        )
        conn.execute(
            "INSERT INTO tickets(claimant_id,ticket_number,company_id,status,submitted_at) VALUES(1,'FA000001',2,'Paid',CURRENT_TIMESTAMP)"
        )
        atelier = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
        conn.execute(
            "INSERT INTO ticket_events(ticket_id,actor_id,revision,kind,payload) VALUES(?,8,1,'ADMIN_TICKET_DELETED','{}')",
            (atelier,),
        )
        conn.execute(
            "INSERT INTO tickets(claimant_id,ticket_number,status) VALUES(1,'20261201-1','Draft')"
        )
        conn.execute(
            "INSERT INTO tickets(claimant_id,status,submitted_at) VALUES(1,'Paid',CURRENT_TIMESTAMP)"
        )
    for reader in [cs["admin"], cs["accountant"]]:
        rows = reader.get(url).json["items"]
        assert len(rows) == 4
        result = reader.get(
            url
            + "?company=1&status=Deleted+after+recall&number=fc000001&applicant=employee"
        ).json["items"]
        assert len(result) == 1
        assert [(e["kind"], e["actor"]) for e in result[0]["history"]] == [
            ("SUBMITTED", "employee"),
            ("RECALLED", "employee"),
            ("DRAFT_DELETED", "employee"),
        ]
        assert (
            reader.get(url + "?company=2&status=Deleted").json["items"][0]["history"][
                0
            ]["actor"]
            == "admin"
        )
        assert reader.get(url + "?end=2000-01-01").json["items"] == []
        assert reader.post(url).status_code in (403, 405)
    assert applicant.get(url).status_code == 403
    assert cs["hr"].get(url).status_code == 403
    assert cs["accountant"].get("/api/v1/admin/tickets").status_code == 403
    assert cs["admin"].get("/api/v1/batches").status_code == 403


def test_register_pagination_archive_and_hong_kong_date(system):
    app, cs = system
    with app.app_context(), db():
        conn = db()
        conn.executemany(
            """INSERT INTO tickets(claimant_id,company_id,ticket_number,draft_number,status,submitted_at)
            VALUES(1,2,?,'original draft','Paid','2026-12-10 16:00:00')""",
            [(f"FA{i:06d}",) for i in range(1, 28)],
        )
        conn.execute(
            "INSERT INTO ticket_events(ticket_id,actor_id,kind,revision,payload) VALUES(1,1,'ARCHIVED',1,'{}')"
        )
    url = "/api/v1/admin/ticket-register?company=2&start=2026-12-11&end=2026-12-11"
    first = cs["admin"].get(url).json
    second = cs["admin"].get(url + "&page=2").json
    assert first["more"] and len(first["items"]) == 25
    assert not second["more"] and [r["number"] for r in second["items"]] == [
        "FA000002",
        "FA000001",
    ]
    archived = cs["admin"].get(url + "&status=Archived").json["items"]
    assert len(archived) == 1 and archived[0]["history"][0]["kind"] == "ARCHIVED"

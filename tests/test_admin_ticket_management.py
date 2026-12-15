import secrets

from samples import post, ready

from backend.models import db


def test_bulk_ticket_actions_are_scoped_and_atomic(system):
    app, cs = system
    with app.app_context(), db():
        db().execute("INSERT INTO user_roles VALUES(8,'DELETE_ANY_TICKET')")
        db().executemany(
            "INSERT INTO tickets(claimant_id,status,title) VALUES(?,?,'Example')",
            [(1, "Paid"), (1, "Paid"), (1, "Draft"), (2, "Paid")],
        )
    rows = [{"id": n, "revision": 1} for n in range(1, 5)]

    def archive(items):
        return post(cs["employee"], "/tickets/archive", {"tickets": items})

    for invalid in (rows[2], rows[3]):
        assert archive([rows[0], invalid]).status_code in (403, 404, 409)
    with app.app_context():
        assert (
            not db()
            .execute("SELECT 1 FROM ticket_events WHERE kind='ARCHIVED'")
            .fetchone()
        )
    assert archive(rows[:2]).status_code == 200
    path = "/admin/tickets/delete"
    assert post(cs["employee"], path, {"tickets": rows}).status_code == 403
    assert (
        post(
            cs["admin"], path, {"tickets": [rows[0], dict(rows[1], revision=9)]}
        ).status_code
        == 409
    )
    assert len(cs["admin"].get("/api/v1/admin/tickets").json["items"]) == 4
    for _ in range(2):
        assert (
            post(cs["admin"], path, {"tickets": rows}, "bulk-delete").status_code == 200
        )
    with app.app_context():
        assert (
            db()
            .execute(
                "SELECT count(*) FROM audit_logs WHERE operation LIKE 'TICKET_DELETED %'"
            )
            .fetchone()[0]
            == 4
        )


def test_admin_ticket_access_and_audit(system):
    app, cs = system
    admin = cs["admin"]
    with app.app_context(), db():
        db().execute("INSERT INTO user_roles VALUES(2,'HR_ADMIN')")
        db().execute("INSERT INTO user_roles VALUES(8,'HR_ADMIN')")
        statuses = [
            "Draft",
            "Returned",
            "Pending approval",
            "Awaiting payment",
            "Payment in progress",
            "Paid",
            "Paid",
        ]
        db().executemany(
            "INSERT INTO tickets(claimant_id,status,title) VALUES(1,?,?)",
            [(s, s) for s in statuses],
        )
        db().execute(
            "INSERT INTO ticket_events(ticket_id,actor_id,kind,revision,payload) VALUES(7,1,'ARCHIVED',1,'{}')"
        )
    for user in ("employee", "hr", "admin"):
        assert cs[user].get("/api/v1/admin/tickets").status_code == 403
        assert (
            post(cs[user], "/admin/tickets/1/delete", {"revision": 1}).status_code
            == 403
        )
    with app.app_context(), db():
        db().execute("INSERT INTO user_roles VALUES(8,'DELETE_ANY_TICKET')")
    rows = admin.get("/api/v1/admin/tickets").json["items"]
    assert len(rows) == 7 and rows[0]["status"] == "Archived"
    assert (
        post(
            cs["hr"],
            "/admin/accounts",
            {
                "id": 8,
                "username": "new",
                "department": "D",
                "password": secrets.token_urlsafe(),
            },
        ).status_code
        == 403
    )
    assert post(admin, "/admin/tickets/1/delete", {"revision": 5}).status_code == 409
    for row in rows:
        path = f"/admin/tickets/{row['id']}/delete"
        key = "delete-" + str(row["id"])
        for _ in range(2):
            assert post(admin, path, {"revision": 1}, key).status_code == 200
        assert cs["employee"].get(f"/api/v1/tickets/{row['id']}").status_code == 404
    assert admin.get("/api/v1/admin/tickets").json["items"] == []
    assert cs["employee"].get("/api/v1/admin/audit").status_code == 403
    for user in ("hr", "admin"):
        entries = cs[user].get("/api/v1/admin/audit").json["items"]
        assert (
            len(
                [
                    e
                    for e in entries
                    if e["action"] == "TICKET_DELETED" and e["actor"] == "admin"
                ]
            )
            == 7
        )
    with app.app_context():
        assert db().execute("SELECT count(*) FROM tickets").fetchone()[0] == 7
        assert (
            db()
            .execute(
                "SELECT count(*) FROM ticket_events WHERE kind='ADMIN_TICKET_DELETED'"
            )
            .fetchone()[0]
            == 7
        )


def test_deleted_paid_ticket_retains_settlement_and_report(system):
    app, cs = system
    t = ready(cs)
    paid = post(
        cs["payout"],
        f"/tickets/{t['id']}/collection",
        {"revision": t["revision"], "signed_and_collected": True},
    ).json
    batch = cs["payout"].get("/api/v1/batches").json["batches"][0]
    path = f"/api/v1/batches/{batch['id']}/reports/1"
    snapshot = cs["payout"].get(path).json
    with app.app_context(), db():
        db().execute("INSERT INTO user_roles VALUES(8,'DELETE_ANY_TICKET')")
    assert (
        post(
            cs["admin"],
            f"/admin/tickets/{t['id']}/delete",
            {"revision": paid["revision"]},
        ).status_code
        == 200
    )
    assert cs["payout"].get(path).json == snapshot
    assert cs["employee"].get("/api/v1/tickets").json["total"] == 0
    assert (
        cs["employee"]
        .get(f"/api/v1/tickets/{t['id']}/files/{t['attachments'][0]['id']}")
        .status_code
        == 404
    )
    with app.app_context():
        assert (
            db()
            .execute(
                "SELECT status FROM payment_attempts WHERE ticket_id=?", (t["id"],)
            )
            .fetchone()[0]
            == "Succeeded"
        )

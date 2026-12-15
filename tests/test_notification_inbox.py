from samples import decide, draft, post, submit

from backend.insights import notify
from backend.models import db


def test_applicant_outcomes_and_dispatcher_actions_are_current(system):
    from samples import ready

    _, cs = system

    def kinds(user):
        return [n["kind"] for n in cs[user].get("/api/v1/notifications").json["items"]]

    t = ready(cs, "17.25")
    assert kinds("employee") == ["READY_FOR_PAYMENT"]
    assert kinds("payout") == ["ACTION_REQUIRED"]
    assert not kinds("accountant") and not kinds("outsider")
    assert (
        post(
            cs["payout"],
            "/tickets/collections",
            {
                "tickets": [{"id": t["id"], "revision": t["revision"]}],
                "signed_and_collected": True,
            },
        ).status_code
        == 200
    )
    assert kinds("employee") == ["PAYMENT_RECORDED"] and not kinds("payout")
    t = submit(cs["employee"], draft(cs["employee"]))
    t = decide(
        cs["head"], t, "Department Head", "return", reason="Correct the receipt."
    ).json
    assert kinds("employee") == ["RETURNED", "PAYMENT_RECORDED"] and not kinds(
        "accountant"
    )
    t = submit(cs["employee"], t)
    assert kinds("employee") == ["PAYMENT_RECORDED"] and not kinds("accountant")
    assert kinds("head") == ["ACTION_REQUIRED"]
    assert decide(cs["head"], t, "Department Head").status_code == 200
    assert kinds("accountant") == ["ACTION_REQUIRED"]


def test_navigation_activity_tracks_recipient_and_current_assignment(system):
    _, cs = system

    def activity(account):
        return cs[account].get("/api/v1/notifications").json["activity"]

    ticket = submit(cs["employee"], draft(cs["employee"], kind="Trip / Car"))
    assert activity("employee") == {"mine": False, "review": False, "reports": False}
    assert activity("outsider") == {"mine": False, "review": False, "reports": False}
    post(cs["employee"], "/notifications/read-all", {})
    assert not activity("employee")["mine"]
    post(cs["hr"], "/notifications/delete-all", {})
    assert activity("hr")["review"]
    assert decide(cs["hr"], ticket, "HR").status_code == 200
    assert not activity("hr")["review"]
    assert activity("accountant")["review"]


def test_notification_limit_bulk_actions_and_isolation(system):
    app, cs = system
    t = draft(cs["employee"])
    other = draft(cs["outsider"])
    with app.app_context(), db():
        db().execute(
            "UPDATE tickets SET status='Returned' WHERE id IN (?,?)",
            (t["id"], other["id"]),
        )
        for revision in range(205):
            notify({"id": t["id"], "revision": revision}, [1], "RETURNED")
        notify({"id": other["id"], "revision": 1}, [7], "RETURNED")
        assert (
            db()
            .execute("SELECT count(*) FROM notifications WHERE user_id=1")
            .fetchone()[0]
            == 200
        )
        assert (
            db()
            .execute("SELECT min(revision) FROM notifications WHERE user_id=1")
            .fetchone()[0]
            == 5
        )
    inbox = cs["employee"].get("/api/v1/notifications").json
    assert len(inbox["items"]) == inbox["unread"] == 1
    assert inbox["items"][0]["revision"] == 204
    nid = cs["outsider"].get("/api/v1/notifications").json["items"][0]["id"]
    assert post(cs["employee"], f"/notifications/{nid}/read", {}).status_code == 404
    assert post(cs["employee"], "/notifications/read-all", {}).status_code == 200
    assert cs["employee"].get("/api/v1/notifications").json["unread"] == 0
    assert cs["outsider"].get("/api/v1/notifications").json["unread"] == 1
    assert (
        cs["employee"].post("/api/v1/notifications/delete-all", json={}).status_code
        == 403
    )
    assert post(cs["employee"], "/notifications/delete-all", {}).status_code == 200
    assert cs["employee"].get("/api/v1/notifications").json["items"] == []
    assert len(cs["outsider"].get("/api/v1/notifications").json["items"]) == 1
    with app.app_context():
        assert (
            db()
            .execute("SELECT count(*) FROM tickets WHERE id=?", (t["id"],))
            .fetchone()[0]
            == 1
        )


def test_legacy_notification_backlog_is_trimmed(system):
    app, cs = system
    t = draft(cs["employee"])
    with app.app_context(), db():
        db().executemany(
            "INSERT INTO notifications(user_id,ticket_id,revision,kind,node) VALUES (1,?,?,'OLD','')",
            [(t["id"], i) for i in range(210)],
        )
    assert cs["employee"].get("/api/v1/notifications").json["items"] == []
    with app.app_context():
        assert (
            db()
            .execute("SELECT count(*) FROM notifications WHERE user_id=1")
            .fetchone()[0]
            == 200
        )

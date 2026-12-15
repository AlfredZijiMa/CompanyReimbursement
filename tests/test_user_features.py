from samples import decide, draft, post, submit

from backend.models import db


def test_selected_arranger_and_correction_scope(system):
    _, cs = system
    people = cs["employee"].get("/api/v1/arrangers")
    assert people.status_code == 200
    assert 1 not in [p["id"] for p in people.json["users"]]
    t = draft(cs["employee"], kind="Commuting")
    payload = {
        "revision": t["revision"],
        "title": t["title"],
        "claim_type": t["claim_type"],
        "lines": t["lines"],
        "arranger_id": 7,
    }
    t = post(cs["employee"], f"/tickets/{t['id']}", payload).json
    t = submit(cs["employee"], t)
    assert next(x for x in t["tasks"] if x["node"] == "Arranger")["assignees"] == [7]
    assert (
        post(
            cs["hr"],
            f"/tickets/{t['id']}/decision",
            {
                "revision": t["revision"],
                "task_id": next(x["id"] for x in t["tasks"] if x["node"] == "Arranger"),
                "action": "approve",
            },
        ).status_code
        == 404
    )
    t = decide(
        cs["outsider"],
        t,
        "Arranger",
        "return",
        reason="Choose correct arranger",
        fields=["arranger_id"],
        nodes=["Arranger"],
    ).json
    payload.update(revision=t["revision"], title=t["title"], arranger_id=2)
    t = post(cs["employee"], f"/tickets/{t['id']}", payload).json
    t = submit(cs["employee"], t)
    assert next(
        x for x in t["tasks"] if x["node"] == "Arranger" and x["workflow_revision"] == 2
    )["assignees"] == [2]
    assert cs["outsider"].get(f"/api/v1/tickets/{t['id']}").status_code == 200


def test_notifications_are_owned_and_idempotent(system):
    _, cs = system
    t = draft(cs["employee"])
    assert cs["employee"].get("/api/v1/notifications").json["unread"] == 0
    data = {"revision": t["revision"]}
    t = post(
        cs["employee"], f"/tickets/{t['id']}/submit", data, key="submit-notify"
    ).json
    post(cs["employee"], f"/tickets/{t['id']}/submit", data, key="submit-notify")
    own = cs["employee"].get("/api/v1/notifications").json
    assert own["unread"] == 0
    head = cs["head"].get("/api/v1/notifications").json
    assert head["unread"] == 1
    assert cs["executive"].get("/api/v1/notifications").json["unread"] == 0
    assert (
        post(
            cs["outsider"], f"/notifications/{head['items'][0]['id']}/read", {}
        ).status_code
        == 404
    )
    assert (
        post(
            cs["head"], f"/notifications/{head['items'][0]['id']}/read", {}
        ).status_code
        == 200
    )
    assert cs["employee"].get("/api/v1/notifications").json["unread"] == 0
    t = decide(cs["head"], t, "Department Head").json
    t = decide(cs["accountant"], t, "Accounting").json
    assert not cs["head"].get("/api/v1/notifications").json["items"]
    applicant = cs["employee"].get("/api/v1/notifications").json
    assert applicant["unread"] == 1
    assert [(n["kind"], n["ticket_id"]) for n in applicant["items"]] == [
        ("PRINT_SUMMARY", t["id"])
    ]
    assert cs["executive"].get("/api/v1/notifications").json["unread"] == 1


def test_analytics_scope_and_filters(system):
    app, cs = system
    draft(cs["employee"], "100.00")
    with app.app_context(), db():
        db().execute("UPDATE users SET department='OTHER' WHERE id=7")
    draft(cs["outsider"], "200.00")
    assert cs["employee"].get("/api/v1/analytics").status_code == 403
    a = cs["accountant"].get("/api/v1/analytics")
    assert a.status_code == 200
    assert a.json["count"] == 1 and a.json["claimed"] == "100.00"
    a = cs["executive"].get("/api/v1/analytics")
    assert a.json["count"] == 2 and a.json["claimed"] == "300.00"
    assert cs["executive"].get("/api/v1/analytics?department=OTHER").json["count"] == 1
    assert cs["accountant"].get("/api/v1/analytics?department=OTHER").json["count"] == 0

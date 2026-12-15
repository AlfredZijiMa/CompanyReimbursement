from samples import decide, draft, get, post, submit

from backend.models import db


def test_owner_can_delete_recalled_draft(system):
    app, cs = system
    owner = cs["employee"]
    submitted = submit(owner, draft(owner))
    tid = submitted["id"]
    assert get(cs["head"], tid)["status"] == "Pending approval"
    recalled = post(
        owner, f"/tickets/{tid}/recall", {"revision": submitted["revision"]}
    ).json
    assert post(owner, "/tickets", {}).json["id"] != tid
    path = f"/tickets/{tid}/delete"
    revision = {"revision": recalled["revision"]}
    assert post(cs["accountant"], path, revision).status_code == 403
    assert post(owner, path, {"revision": submitted["revision"]}).status_code == 409
    assert post(owner, path, revision).status_code == 200
    assert owner.get(f"/api/v1/tickets/{tid}").status_code == 404
    replacement = post(owner, "/tickets", {}).json
    assert replacement["id"] != tid and replacement["ticket_number"] is None
    with app.app_context():
        assert (
            db()
            .execute(
                "SELECT ticket_number FROM tickets WHERE id=? AND deleted_at IS NOT NULL",
                (tid,),
            )
            .fetchone()[0]
            == submitted["ticket_number"]
        )
        assert db().execute(
            "SELECT count(*) FROM review_tasks WHERE ticket_id=? AND status='Recalled'",
            (tid,),
        ).fetchone()[0] == len(submitted["tasks"])
        assert db().execute(
            "SELECT count(*) FROM attachments WHERE ticket_id=?", (tid,)
        ).fetchone()[0] == len(submitted["attachments"])


def test_recall_cancels_pending_tasks_and_preserves_ticket(system):
    _, cs = system
    owner = cs["employee"]
    t = submit(owner, draft(owner))
    path = f"/tickets/{t['id']}/recall"
    payload = {"revision": t["revision"]}
    assert t["permissions"]["recall"]
    assert post(cs["head"], path, payload).status_code == 403
    for _ in range(2):
        response = post(owner, path, payload, "recall-once")
        assert response.status_code == 200
    recalled = response.json
    assert (
        recalled["status"] == "Draft"
        and recalled["permissions"]["edit"]
        and not recalled["provisional"]
    )
    assert (
        recalled["ticket_number"] == t["ticket_number"]
        and recalled["attachments"] == t["attachments"]
        and recalled["lines"] == t["lines"]
    )
    assert all(task["status"] == "Recalled" for task in recalled["tasks"])
    assert sum(e["kind"] == "RECALLED" for e in recalled["events"]) == 1
    assert cs["head"].get("/api/v1/tickets?view=review").json["total"] == 0
    old_task = next(task for task in t["tasks"] if task["node"] == "Department Head")
    decision = {
        "revision": recalled["revision"],
        "task_id": old_task["id"],
        "action": "approve",
    }
    assert post(cs["head"], f"/tickets/{t['id']}/decision", decision).status_code == 403
    fresh = submit(owner, recalled)
    assert fresh["workflow_revision"] == t["workflow_revision"] + 1
    assert (
        post(
            cs["head"],
            f"/tickets/{t['id']}/decision",
            {**decision, "revision": fresh["revision"]},
        ).status_code
        == 403
    )
    assert decide(cs["head"], fresh, "Department Head").status_code == 200
    reviewed = get(owner, t["id"])
    assert not reviewed["permissions"]["recall"]
    assert post(owner, path, {"revision": fresh["revision"]}).status_code == 409
    assert post(owner, path, {"revision": reviewed["revision"]}).status_code == 409


def test_automatic_head_exemption_permits_recall(system):
    _, cs = system
    owner = cs["head"]
    t = submit(owner, draft(owner))
    assert any(task["status"] == "Exempt" for task in t["tasks"])
    assert (
        post(
            owner, f"/tickets/{t['id']}/recall", {"revision": t["revision"]}
        ).status_code
        == 200
    )


def test_recall_after_return_uses_current_cycle_and_updated_arranger(system):
    _, cs = system
    owner = cs["employee"]
    t = submit(owner, draft(owner, kind="Commuting"))
    assert decide(cs["hr"], t, "Arranger").status_code == 200
    returned = decide(
        cs["accountant"], t, "Accounting", "return", reason="Check receipt"
    ).json
    fresh = submit(owner, returned)
    recalled = post(
        owner, f"/tickets/{t['id']}/recall", {"revision": fresh["revision"]}
    ).json
    assert recalled["status"] == "Draft"
    data = {k: recalled[k] for k in ("title", "claim_type", "lines", "revision")}
    saved = post(owner, f"/tickets/{t['id']}", {**data, "arranger_id": 5}).json
    latest = submit(owner, saved)
    tasks = [
        task
        for task in latest["tasks"]
        if task["workflow_revision"] == latest["workflow_revision"]
    ]
    assert next(task for task in tasks if task["node"] == "Arranger")["assignees"] == [
        5
    ]
    assert any(e["kind"] == "RETURNED" for e in latest["events"])

from concurrent.futures import ThreadPoolExecutor

from samples import attachment, decide, draft, get, post, ready, submit

from backend.models import db


def test_threshold_change_preserves_pending_operator(system):
    app, cs = system
    t = ready(cs, "1500.00")
    with app.app_context(), db():
        db().execute(
            "DELETE FROM operational_grants WHERE user_id=6 AND permission='PAYOUT_LOW'"
        )
        db().execute("INSERT INTO operational_grants VALUES (7,'PAYOUT_LOW','D')")
    t = post(
        cs["accountant"],
        f"/tickets/{t['id']}/signature",
        {
            "revision": t["revision"],
            "date": "2026-11-12",
            "reference": "paper",
            "verified": True,
        },
    ).json
    t = post(
        cs["payout"],
        f"/tickets/{t['id']}/payment",
        {
            "revision": t["revision"],
            "amount": "1500.00",
            "method": "Bank transfer",
            "date": "2026-11-12",
            "reference": "transfer",
        },
    ).json
    response = post(cs["admin"], "/admin/threshold", {"amount": "2000.00"})
    assert response.status_code == 200, response.json
    assert get(cs["payout"], t["id"])["permissions"]["payment"]
    assert not get(cs["outsider"], t["id"])["permissions"]["payment"]
    payload = {"revision": t["revision"], "outcome": "Succeeded", "evidence": "bank"}
    assert (
        post(cs["outsider"], f"/tickets/{t['id']}/settlement", payload).status_code
        == 403
    )
    assert (
        post(cs["payout"], f"/tickets/{t['id']}/settlement", payload).status_code == 200
    )


def test_concurrent_cash_and_settlement(system):
    app, cs = system
    t = ready(cs, "500.00")
    t = post(
        cs["accountant"],
        f"/tickets/{t['id']}/signature",
        {
            "revision": t["revision"],
            "date": "2026-11-12",
            "reference": "paper",
            "verified": True,
        },
    ).json

    def race(path, payload):
        def send(_):
            c = app.test_client()
            with c.session_transaction() as session:
                session["user_id"] = 6
                session["csrf"] = "race"
            c.token = "race"
            return post(c, path, payload).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            return sorted(pool.map(send, range(2)))

    path = f"/tickets/{t['id']}"
    assert race(
        path + "/payment",
        {
            "revision": t["revision"],
            "amount": "500.00",
            "method": "Cash",
            "date": "2026-11-12",
            "reference": "cash pending",
        },
    ) == [200, 409]
    t = get(cs["payout"], t["id"])
    assert race(
        path + "/settlement",
        {
            "revision": t["revision"],
            "outcome": "Succeeded",
            "evidence": "cash received",
        },
    ) == [200, 409]
    t = get(cs["payout"], t["id"])
    assert t["status"] == "Paid" and len(t["payments"]) == 1


def test_parallel_review_race_requires_retry(system):
    app, cs = system
    t = submit(cs["employee"], draft(cs["employee"]))
    tasks = {x["node"]: x for x in t["tasks"]}

    def send(pair):
        uid, node = pair
        c = app.test_client()
        with c.session_transaction() as session:
            session["user_id"] = uid
            session["csrf"] = "race"
        c.token = "race"
        return post(
            c,
            f"/tickets/{t['id']}/decision",
            {
                "revision": t["revision"],
                "task_id": tasks[node]["id"],
                "action": "approve",
            },
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = list(pool.map(send, [(5, "Department Head"), (3, "Accounting")]))
    assert codes[0] == 200 and codes[1] in (403, 409)
    actor, node = (
        ("head", "Department Head") if codes[0] == 409 else ("accountant", "Accounting")
    )
    t = decide(cs[actor], t, node).json
    assert (
        next(x for x in t["tasks"] if x["node"] == "Executive")["status"] == "Pending"
    )


def test_empty_historical_report_is_private(system):
    _, cs = system
    t = ready(cs, "500.00")
    path = f"/tickets/{t['id']}/batch"
    t = post(
        cs["accountant"],
        path,
        {"revision": t["revision"], "week": "2026-11-12", "operator_id": 6},
    ).json
    old = t["batches"][0]["batch_id"]
    post(
        cs["accountant"],
        path,
        {"revision": t["revision"], "week": "2026-11-19", "operator_id": 6},
    )
    assert cs["outsider"].get(f"/api/v1/batches/{old}/reports/2").status_code == 404
    assert cs["accountant"].get(f"/api/v1/batches/{old}/reports/2").status_code == 200


def test_interrupted_upload_metadata_and_duplicate_links(system):
    _, cs = system
    t = draft(cs["employee"])
    a = t["attachments"][0]
    job = post(
        cs["employee"],
        f"/tickets/{t['id']}/uploads",
        {
            "revision": t["revision"],
            "filename": "resume.png",
            "line_ids": ["line1"],
            "replaces_id": a["id"],
        },
    ).json
    jobs = get(cs["employee"], t["id"])["uploads"]
    assert (
        jobs[0]["id"] == job["id"]
        and jobs[0]["replaces_id"] == a["id"]
        and jobs[0]["line_ids"] == ["line1"]
    )
    # Refresh/cancel leaves the existing Ready file intact.
    post(
        cs["employee"],
        f"/tickets/{t['id']}/uploads/{job['id']}/remove",
        {"revision": t["revision"]},
    )
    t = get(cs["employee"], t["id"])
    before = t["attachments"][0]["line_ids"]
    attachment(cs["employee"], t)
    assert get(cs["employee"], t["id"])["attachments"][0]["line_ids"] == before

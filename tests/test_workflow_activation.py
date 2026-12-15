from samples import decide, draft, get, post, submit

from backend.models import db


def test_workflow_activation_preserves_existing_and_returned(system):
    app, cs = system
    existing = submit(cs["employee"], draft(cs["employee"]))
    assert (
        post(
            cs["employee"],
            "/admin/workflows",
            {"claim_type": "Others", "enabled": False},
        ).status_code
        == 403
    )
    assert (
        post(
            cs["admin"], "/admin/workflows", {"claim_type": "Others", "enabled": False}
        ).status_code
        == 200
    )
    fresh = draft(cs["employee"])
    assert (
        post(
            cs["employee"],
            f"/tickets/{fresh['id']}/submit",
            {"revision": fresh["revision"]},
        ).status_code
        == 409
    )
    returned = decide(
        cs["head"],
        existing,
        "Department Head",
        "return",
        reason="Correct claim type",
        fields=["claim_type"],
        nodes=["Department Head"],
    )
    assert returned.status_code == 200
    assert (
        submit(cs["employee"], get(cs["employee"], existing["id"]))["workflow_revision"]
        == 2
    )
    assert (
        cs["admin"].get("/api/v1/configuration").json["workflow_enabled"]["Others"]
        is False
    )
    assert (
        post(
            cs["admin"], "/admin/workflows", {"claim_type": "Others", "enabled": True}
        ).status_code
        == 200
    )
    assert submit(cs["employee"], fresh)["status"] == "Pending approval"
    assert (
        post(
            cs["admin"], "/admin/workflows", {"claim_type": "Unknown", "enabled": True}
        ).status_code
        == 422
    )
    assert (
        post(
            cs["admin"],
            "/admin/workflows",
            {"claim_type": "Others", "enabled": "false"},
        ).status_code
        == 422
    )
    with app.app_context():
        assert (
            db()
            .execute(
                "SELECT count(*) FROM audit_logs WHERE operation LIKE 'WORKFLOW_ACTIVATION %'"
            )
            .fetchone()[0]
            == 2
        )

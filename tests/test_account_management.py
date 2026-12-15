import secrets

from samples import draft, post

from backend.models import db


def hr(app):
    with app.app_context(), db():
        db().execute("INSERT INTO user_roles VALUES (8,'HR_ADMIN')")


def test_account_lifecycle_and_delete_guards(system):
    app, cs = system
    hr(app)
    admin = cs["admin"]
    data = {
        "username": "new.user",
        "department": "New",
        "password": "x",
        "active": False,
    }
    r = post(admin, "/admin/accounts", data)
    assert r.status_code == 200
    uid = r.json["id"]
    with app.app_context():
        assert (
            db().execute("SELECT active FROM users WHERE id=?", (uid,)).fetchone()[0]
            == 0
        )
    assert (
        post(admin, "/admin/accounts", {**data, "username": "NEW.USER"}).status_code
        == 409
    )
    assert (
        post(
            admin,
            "/admin/accounts",
            {
                "id": uid,
                "username": "renamed.user",
                "department": "Updated",
                "active": True,
            },
        ).status_code
        == 200
    )
    assert post(cs["employee"], f"/admin/accounts/{uid}/delete", {}).status_code == 403
    assert post(admin, f"/admin/accounts/{uid}/delete", {}).status_code == 409
    with app.app_context():
        assert (
            db().execute("SELECT active FROM users WHERE id=?", (uid,)).fetchone()[0]
            == 1
        )
    assert (
        post(
            admin,
            "/admin/accounts",
            {
                "id": uid,
                "username": "renamed.user",
                "department": "Updated",
                "active": False,
            },
        ).status_code
        == 200
    )
    assert post(admin, f"/admin/accounts/{uid}/delete", {}).status_code == 200
    with app.app_context():
        assert not db().execute("SELECT 1 FROM users WHERE id=?", (uid,)).fetchone()
    draft(cs["employee"])
    assert post(admin, "/admin/accounts/1/delete", {}).status_code == 409
    assert post(admin, "/admin/accounts/8/delete", {}).status_code == 409
    assert (
        post(
            admin,
            "/admin/accounts",
            {"id": 8, "username": "admin", "department": "D", "active": False},
        ).status_code
        == 409
    )


def test_unused_but_assigned_account_cannot_delete(system):
    app, cs = system
    hr(app)
    admin = cs["admin"]
    uid = post(
        admin,
        "/admin/accounts",
        {
            "username": "assigned",
            "department": "D",
            "password": secrets.token_urlsafe(),
        },
    ).json["id"]
    assert (
        post(
            admin,
            "/admin/policies",
            {
                "claim_type": "Others",
                "definition": {
                    "Department Head": [],
                    "Accounting": [3],
                    "Executive": [uid],
                    "Final Accounting": [3],
                },
            },
        ).status_code
        == 200
    )
    assert (
        post(
            admin,
            "/admin/accounts",
            {"id": uid, "username": "assigned", "department": "D", "active": False},
        ).status_code
        == 200
    )
    assert post(admin, f"/admin/accounts/{uid}/delete", {}).status_code == 409


def test_hr_directory_head_assignment(system):
    app, clients = system
    admin = clients["admin"]
    employee = {"id": 1, "username": "employee", "department": "D"}
    path = "/admin/accounts"
    assert post(admin, path, {**employee, "supervisor_id": 5}).status_code == 403
    assert "supervisor_id" not in admin.get("/api/v1/configuration").json["users"][0]
    hr(app)
    assert post(admin, path, {**employee, "supervisor_id": 5}).status_code == 200
    assert post(admin, path, employee).status_code == 200
    for invalid in (1, 8, 9999, True):
        assert (
            post(admin, path, {**employee, "supervisor_id": invalid}).status_code == 422
        )
    directory = admin.get("/api/v1/configuration").json["users"]
    assert next(row for row in directory if row["id"] == 1)["supervisor_id"] == 5
    assert post(admin, path, {**employee, "supervisor_id": None}).status_code == 200
    with app.app_context():
        assert (
            db().execute("SELECT supervisor_id FROM users WHERE id=1").fetchone()[0]
            is None
        )

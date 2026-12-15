import secrets

from sample_login import TEST_LOGIN
from samples import post


def login(app):
    c = app.test_client()
    token = c.get("/api/v1/auth/csrf").json["token"]
    r = c.post(
        "/api/v1/auth/login",
        json={"username": "employee", "password": TEST_LOGIN},
        headers={"X-CSRF-Token": token},
    )
    assert r.status_code == 200
    c.token = r.json["token"]
    return c


def test_password_change_revokes_other_devices(system):
    app, cs = system
    other = login(app)
    c = cs["employee"]
    assert (
        post(
            c, "/auth/password", {"current_password": "wrong", "new_password": "x"}
        ).status_code
        == 422
    )
    assert other.get("/api/v1/auth/me").status_code == 200
    old_token = c.token
    result = post(
        c, "/auth/password", {"current_password": TEST_LOGIN, "new_password": "x"}
    )
    assert result.status_code == 200
    assert result.json["token"] != old_token
    assert c.get("/api/v1/auth/me").status_code == 200
    assert (
        c.post(
            "/api/v1/auth/logout", json={}, headers={"X-CSRF-Token": old_token}
        ).status_code
        == 403
    )
    c.token = result.json["token"]
    assert (
        post(
            c,
            "/auth/password",
            {"current_password": "wrong", "new_password": secrets.token_urlsafe(18)},
        ).status_code
        == 422
    )
    assert other.get("/api/v1/auth/me").status_code == 401
    fresh = app.test_client()
    token = fresh.get("/api/v1/auth/csrf").json["token"]
    assert (
        fresh.post(
            "/api/v1/auth/login",
            json={"username": "employee", "password": TEST_LOGIN},
            headers={"X-CSRF-Token": token},
        ).status_code
        == 401
    )
    assert (
        fresh.post(
            "/api/v1/auth/login",
            json={"username": "employee", "password": "x"},
            headers={"X-CSRF-Token": token},
        ).status_code
        == 200
    )


def test_logout_all_and_csrf(system):
    app, cs = system
    c = cs["employee"]
    other = login(app)
    assert c.post("/api/v1/auth/logout-all", json={}).status_code == 403
    assert post(c, "/auth/logout-all", {}).status_code == 200
    assert other.get("/api/v1/auth/me").status_code == 401
    assert cs["outsider"].get("/api/v1/auth/me").status_code == 200
    assert login(app).get("/api/v1/auth/me").status_code == 200


def test_hr_reset_revokes_sessions(system):
    app, cs = system
    from backend.models import db

    with app.app_context(), db():
        db().execute("INSERT INTO user_roles VALUES (8,'HR_ADMIN')")
    result = post(
        cs["admin"],
        "/admin/accounts",
        {
            "id": 1,
            "username": "employee",
            "department": "D",
            "active": True,
            "password": "z" * 4001,
        },
    )
    assert result.status_code == 200
    assert cs["employee"].get("/api/v1/auth/me").status_code == 401

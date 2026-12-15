import pytest
from sample_login import login


def test_health_and_csrf(app):
    c = app.test_client()
    assert c.get("/api/v1/health").json["status"] == "ok"
    assert c.get("/api/v1/auth/me").status_code == 401
    assert c.post("/api/v1/auth/login", json={}).status_code == 403


def test_api_http_errors_are_json_and_preserve_headers(app):
    c = app.test_client()
    token = login(c, "demo.employee").json["token"]
    tid = c.post("/api/v1/tickets", json={}, headers={"X-CSRF-Token": token}).json["id"]
    r = c.post(
        f"/api/v1/tickets/{tid}/comment",
        data="not json",
        content_type="text/plain",
        headers={"X-CSRF-Token": token},
    )
    assert r.status_code == 415
    assert r.is_json and isinstance(r.json["error"]["message"], str)
    r = c.put("/api/v1/health", json={}, headers={"X-CSRF-Token": token})
    assert r.status_code == 405 and r.is_json
    assert "GET" in r.headers["Allow"]
    assert r.headers["X-Request-ID"]


def test_api_server_error_hides_exception(app):
    @app.get("/api/v1/test-error")
    def broken():
        raise RuntimeError("private-value-must-not-leak")

    app.config["PROPAGATE_EXCEPTIONS"] = False
    r = app.test_client().get("/api/v1/test-error")
    assert r.status_code == 500 and r.is_json
    assert "private-value" not in r.get_data(as_text=True)


def test_roles_logout(app):
    c = app.test_client()
    token = login(c, "demo.hr").json["token"]
    assert c.get("/api/v1/admin/users").status_code == 200
    assert c.get("/api/v1/admin/approval-policies").status_code == 403
    assert (
        c.post(
            "/api/v1/auth/logout", json={}, headers={"X-CSRF-Token": token}
        ).status_code
        == 200
    )
    assert c.get("/api/v1/auth/me").status_code == 401
    login(c, "demo.accounting")
    assert c.get("/api/v1/admin/users").status_code == 403
    assert c.get("/api/v1/admin/approval-policies").status_code == 200


def test_disabled_and_audit(app):
    import sqlite3

    from backend.models import db

    c = app.test_client()
    login(c, "demo.employee")
    with app.app_context():
        conn = db()
        conn.execute("UPDATE users SET active=0 WHERE username='demo.employee'")
        conn.commit()
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute("DELETE FROM audit_logs")
    assert c.get("/api/v1/auth/me").status_code == 401


def test_migration_repeat(app):
    from backend.models import db, migrate

    with app.app_context():
        before = db().execute("SELECT count(*) FROM schema_migrations").fetchone()[0]
        migrate()
        assert (
            db().execute("SELECT count(*) FROM schema_migrations").fetchone()[0]
            == before
        )
        assert db().execute("PRAGMA foreign_keys").fetchone()[0] == 1
        assert db().execute("PRAGMA journal_mode").fetchone()[0] == "wal"


def test_background_reads_do_not_restore_a_signed_out_session(app):
    """A late notification or asset response must not reissue the old cookie."""
    client = app.test_client()
    signed_in = login(client, "demo.employee")
    assert signed_in.status_code == 200
    name = app.config["SESSION_COOKIE_NAME"]
    assert client.get_cookie(name)
    for path in (
        "/api/v1/auth/me",
        "/api/v1/notifications",
        "/api/v1/health",
        "/api/v1/auth/csrf",
    ):
        response = client.get(path)
        assert response.status_code == 200
        assert "Set-Cookie" not in response.headers, path

    result = client.post(
        "/api/v1/auth/logout",
        json={},
        headers={"X-CSRF-Token": signed_in.json["token"]},
    )
    assert result.status_code == 200
    assert client.get_cookie(name) is None
    assert client.get("/api/v1/auth/me").status_code == 401

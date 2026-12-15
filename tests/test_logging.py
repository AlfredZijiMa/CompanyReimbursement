import json
from pathlib import Path

from sample_login import TEST_LOGIN, login


def test_request_and_login_logging(app):
    import io

    console = io.StringIO()
    app.extensions["operational_logger"].handlers[0].setStream(console)
    c = app.test_client()
    r = login(c, "demo.employee")
    assert r.status_code == 200
    info = c.get("/api/v1/auth/me").json
    assert info["last_login_at"] and info["last_login_ip"] == "127.0.0.1"
    c.get(
        "/api/v1/health?password=do-not-log",
        headers={"X-Forwarded-For": "203.0.113.123"},
    )
    token = r.json["token"]
    c.post("/api/v1/auth/logout", json={}, headers={"X-CSRF-Token": token})
    csrf = c.get("/api/v1/auth/csrf").json["token"]
    invalid = "secret-never-log"
    c.post(
        "/api/v1/auth/login",
        json={"username": "demo.employee", "password": invalid},
        headers={"X-CSRF-Token": csrf},
    )
    text = Path(app.extensions["log_path"]).read_text(encoding="utf-8")
    assert (
        TEST_LOGIN not in text
        and invalid not in text
        and token not in text
        and csrf not in text
        and "do-not-log" not in text
    )
    records = [json.loads(line[line.index("{") :]) for line in text.splitlines()]
    success = next(x for x in records if x["event"] == "LOGIN_SUCCESS")
    assert (
        success["user"] == "demo.employee"
        and success["method"] == "POST"
        and success["function"] == "api.login"
    )
    assert success["status"] == 200 and success["duration_ms"] >= 0
    health = next(x for x in records if x.get("function") == "api.health")
    assert health["ip"] == "127.0.0.1"
    assert any(x["event"] == "LOGIN_FAILED" and x["status"] == 401 for x in records)
    assert any(x["event"] == "LOGOUT" and x["user"] == "demo.employee" for x in records)
    assert "+08:00" in text and "LOGIN_SUCCESS" in console.getvalue()
    r = c.post("/api/v1/auth/logout", json={})
    assert r.status_code == 403 and r.headers["X-Request-ID"]
    old = info["last_login_at"]
    login(c, "demo.employee")
    assert c.get("/api/v1/auth/me").json["last_login_at"] >= old
    assert "previous_login_at" in Path(app.extensions["log_path"]).read_text(
        encoding="utf-8"
    )

import io
import json
import uuid

from PIL import Image
from sample_login import TEST_LOGIN
from werkzeug.security import generate_password_hash

from backend import create_app
from backend.models import db

# Keep the real authentication path inexpensive for disposable fixtures only.
TEST_HASH = generate_password_hash(TEST_LOGIN, method="pbkdf2:sha256:1000")


def seed_auth_accounts():
    conn = db()
    with conn:
        for username, role in [
            ("demo.employee", "EMPLOYEE"),
            ("demo.hr", "HR_ADMIN"),
            ("demo.accounting", "ACCOUNTING_ADMIN"),
        ]:
            conn.execute(
                "INSERT OR IGNORE INTO users(username,password_hash,department) VALUES (?,?,?)",
                (username, TEST_HASH, "DEMO"),
            )
            uid = conn.execute(
                "SELECT id FROM users WHERE username=?", (username,)
            ).fetchone()[0]
            conn.execute("INSERT OR IGNORE INTO user_roles VALUES (?,?)", (uid, role))


def sample_system(tmp_path):
    app = create_app(
        {
            "TESTING": True,
            "RUNTIME_LOGGING": False,
            "DATABASE": str(tmp_path / "test.db"),
            "SECRET_KEY": "test",
        }
    )
    with app.app_context():
        with db():
            for i, name in enumerate(
                [
                    "employee",
                    "hr",
                    "accountant",
                    "executive",
                    "head",
                    "payout",
                    "outsider",
                    "admin",
                ],
                1,
            ):
                db().execute(
                    "INSERT INTO users(id,username,password_hash,department) VALUES (?,?,?,?)",
                    (i, name, TEST_HASH, "D"),
                )
                db().execute(
                    "INSERT INTO user_roles VALUES (?,?)",
                    (i, "ACCOUNTING_ADMIN" if name == "admin" else "EMPLOYEE"),
                )
            db().execute("UPDATE users SET supervisor_id=5 WHERE id=1")
            for typ, node, uid in [
                ("Others", "Department Head", 5),
                ("Trip / Car", "HR", 2),
                ("Commuting", "Arranger", 2),
            ]:
                db().execute(
                    "INSERT INTO approval_policies(claim_type,definition) VALUES (?,?)",
                    (
                        typ,
                        json.dumps(
                            {
                                node: [uid],
                                "Accounting": [3],
                                "Executive": [4],
                                "Final Accounting": [3],
                            }
                        ),
                    ),
                )
            for uid, permission in [
                (3, "ACCOUNTING"),
                (3, "SIGNATURE"),
                (3, "BATCH"),
                (6, "PAYOUT_LOW"),
                (6, "PAYOUT_HIGH"),
            ]:
                db().execute(
                    "INSERT INTO operational_grants VALUES (?,?,?)",
                    (uid, permission, "D"),
                )
    clients = {}
    for name in [
        "employee",
        "hr",
        "accountant",
        "executive",
        "head",
        "payout",
        "outsider",
        "admin",
    ]:
        c = app.test_client()
        token = c.get("/api/v1/auth/csrf").json["token"]
        r = c.post(
            "/api/v1/auth/login",
            json={"username": name, "password": TEST_LOGIN},
            headers={"X-CSRF-Token": token},
        )
        c.token = r.json["token"]
        clients[name] = c
    return app, clients


def post(c, path, data, key=None):
    return c.post(
        "/api/v1" + path,
        json=data,
        headers={"X-CSRF-Token": c.token, "Idempotency-Key": key or uuid.uuid4().hex},
    )


def get(c, tid):
    return c.get("/api/v1/tickets/" + str(tid)).json


def image_bytes():
    f = io.BytesIO()
    Image.new("RGB", (3, 3), "red").save(f, format="PNG")
    return f.getvalue()


def attachment(c, t, raw=None, name="receipt.png"):
    job = post(
        c, f"/tickets/{t['id']}/uploads", {"revision": t["revision"], "filename": name}
    ).json
    return c.post(
        f"/api/v1/tickets/{t['id']}/uploads/{job['id']}",
        data={
            "revision": str(t["revision"]),
            "file": (io.BytesIO(raw or image_bytes()), name),
        },
        headers={"X-CSRF-Token": c.token},
        content_type="multipart/form-data",
    )


def draft(c, amount="1000.01", kind="Others"):
    t = post(c, "/tickets", {}).json
    assert attachment(c, t).status_code == 200
    t = get(c, t["id"])
    expense = {
        "receipt_id": t["attachments"][0]["id"],
        "id": "line1",
        "date": "2026-11-11",
        "description": "Stationery",
        "merchant": "Shop",
        "currency": "HKD",
        "amount": amount,
    }
    if kind == "Trip / Car":
        expense["trip"] = {"category": "supplies"}
    r = post(
        c,
        f"/tickets/{t['id']}",
        {
            "revision": t["revision"],
            "company_id": 1,
            "title": "Office supplies",
            "claim_type": kind,
            "arranger_id": 2 if kind == "Commuting" else None,
            "lines": [expense],
        },
    )
    assert r.status_code == 200, r.json
    t = r.json
    return get(c, t["id"])


def submit(c, t):
    r = post(c, f"/tickets/{t['id']}/submit", {"revision": t["revision"]})
    assert r.status_code == 200, r.json
    return r.json


def decide(c, t, node, action="approve", **extra):
    if action == "return":
        extra.setdefault("reason_category", "other")
    t = get(c, t["id"])
    task = next(
        x
        for x in t["tasks"]
        if x["node"] == node and x["workflow_revision"] == t["workflow_revision"]
    )
    return post(
        c,
        f"/tickets/{t['id']}/decision",
        {"revision": t["revision"], "task_id": task["id"], "action": action, **extra},
    )


def ready(cs, amount="1000.01"):
    t = submit(cs["employee"], draft(cs["employee"], amount))
    assert decide(cs["head"], t, "Department Head").status_code == 200
    assert decide(cs["accountant"], t, "Accounting").status_code == 200
    assert decide(cs["executive"], t, "Executive").status_code == 200
    r = decide(cs["accountant"], t, "Final Accounting", "ready")
    assert r.status_code == 200, r.json
    assert r.json["status"] == "Awaiting payment"
    return r.json

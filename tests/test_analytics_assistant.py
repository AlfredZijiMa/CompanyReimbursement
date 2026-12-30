import json
import secrets
from unittest.mock import Mock

from samples import post

from backend import create_app
from backend.ba_assistant import deepseek
from backend.ba_assistant.service import Fixture
from backend.models import db

ASK = "/analytics/ask"
GET = "/api/v1/analytics"
MIXED = "How much is unpaid and what counts?"
COUNT = "How many claims are visible?"


def test_modes_and_access(system, tmp_path, monkeypatch):
    app, users = system
    client = users["executive"]
    monkeypatch.setenv("FACET_RAG_MODE", "fixture")
    assert (
        create_app(
            {
                "TESTING": True,
                "DATABASE": str(tmp_path / "other.db"),
                "FACET_RAG_MODE": "off",
            }
        ).config["FACET_RAG_MODE"]
        == "off"
    )
    for mode in ("off", "unknown", "openai"):
        app.config["FACET_RAG_MODE"] = mode
        assert "assistant" not in client.get(GET).json
        assert post(client, ASK, {"question": COUNT}).status_code == 404
    app.config["FACET_RAG_MODE"] = "fixture"
    assert client.get(GET).json["assistant"] == "fixture"
    assert client.post(GET + "/ask", json={"question": COUNT}).status_code == 403
    anon = app.test_client()
    anon.token = anon.get("/api/v1/auth/csrf").json["token"]
    assert post(anon, ASK, {"question": COUNT}).status_code == 401
    for role in ("employee", "admin"):
        denied = post(users[role], ASK, {"question": MIXED})
        assert denied.status_code == 403 and set(denied.json) == {"error"}


def test_scoped_balances(system, monkeypatch):
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    app, users = system
    app.config["FACET_RAG_MODE"] = "fixture"
    client = users["accountant"]
    dates = {"from": "2026-12-01", "to": "2026-12-01", "type": "", "department": ""}

    def records():
        with app.app_context():
            return [
                list(
                    map(tuple, db().execute("SELECT * FROM " + table + " ORDER BY id"))
                )
                for table in ("tickets", "payment_attempts", "ticket_events")
            ]

    with app.app_context(), db():
        db().execute(
            "UPDATE operational_grants SET department='Design' WHERE permission='ACCOUNTING' AND user_id=3"
        )
        for tid, status, amount, dept, stamp in [
            (1, "Payment in progress", "1000.00", "Design", "2026-11-30 16:00:00"),
            (2, "Awaiting payment", "210.05", "Design", "2026-12-01 15:59:59"),
            (3, "Paid", "60.00", "Design", "2026-12-01 00:00:00"),
            (4, "Awaiting payment", "99.00", "Sales", "2026-12-01 00:00:00"),
            (5, "Awaiting payment", "25.00", "Design", "2026-11-30 15:59:59"),
            (6, "Awaiting payment", "10.00", "Design", "2026-12-01 16:00:00"),
        ]:
            db().execute(
                "INSERT INTO tickets(id,claimant_id,status,claimed_amount,approved_amount,claimant_department,submitted_at) VALUES(?,1,?,?,?,?,?)",
                (tid, status, amount, amount, dept, stamp),
            )
        db().execute(
            "UPDATE tickets SET approved_payouts=? WHERE id=1",
            (
                json.dumps(
                    [
                        {"currency": "HKD", "hkd": "600.00"},
                        {"currency": "USD", "hkd": "400.00"},
                    ]
                ),
            ),
        )
        for currency, state in [("HKD", "Succeeded"), ("USD", "In progress")]:
            db().execute(
                "INSERT INTO payment_attempts(ticket_id,payable_revision,amount,operator_id,method,payment_date,reference,status,currency) VALUES(1,1,?,6,'Cash','2026-12-01',?,?,?)",
                ("600.00" if currency == "HKD" else "50.00", currency, state, currency),
            )
    before = records()
    summary = client.get(GET, query_string=dates).json
    assert (summary["unpaid"], summary["paid"], summary["count"]) == (
        "610.05",
        "660.00",
        3,
    )

    def ask(q, filters=dates, who=client, language="en"):
        response = post(
            who, ASK, {"question": q, "filters": filters, "language": language}
        )
        assert response.status_code == 200
        return response.json

    for question, (kind, metric, source) in Fixture.examples.items():
        lang = "en" if question.isascii() else "zh"
        result = ask(question, language=lang)
        assert set(result) == {
            "kind",
            "fact",
            "answer",
            "mode",
            "scope",
            "filters",
            "citations",
        }
        assert (result["mode"], result["scope"], result["filters"], result["kind"]) == (
            "fixture",
            "departments",
            dates,
            kind,
        )
        assert result["fact"] == (
            {
                "metric": metric,
                "value": str(summary[metric]),
                "unit": "HKD" if metric == "unpaid" else "tickets",
                "source": "GET /api/v1/analytics",
            }
            if metric
            else None
        )
        assert [c["id"] for c in result["citations"]] == ([source] if source else [])
        if source:
            assert result["answer"].isascii() == (lang == "en")
    assert ask(COUNT, {**dates, "department": "Sales"})["fact"]["value"] == "0"
    assert ask(MIXED, {**dates, "type": "Commuting"})["fact"]["value"] == "0.00"
    assert ask(MIXED, who=users["executive"])["fact"]["value"] == "709.05"
    for q in (
        "Approve this claim",
        "Pay now",
        "Export claims",
        "Forecast next month",
        "請付款",
    ):
        result = ask(q)
        assert (
            result["kind"] == "abstain"
            and result["answer"]
            and result["fact"] is None
            and not result["citations"]
        )
    assert before == records()
    with app.app_context(), db():
        db().execute("DELETE FROM operational_grants WHERE user_id=3")
    assert post(client, ASK, {"question": COUNT}).status_code == 403


def test_bad_payloads_and_failure(system, monkeypatch):
    app, users = system
    app.config["FACET_RAG_MODE"] = "fixture"
    c = users["executive"]
    for extra in (
        [{"question": v} for v in (" ", None, 1, "x" * 401)]
        + [
            {"language": "fr"},
            {"filters": []},
            {"role": "director"},
            {"scope": "company"},
            {"sql": "query"},
            {"summary": {}},
            {"identity": 1},
        ]
        + [
            {"filters": f}
            for f in (
                {"from": "2026-02-30"},
                {"to": "20260101"},
                {"from": "2026-01-02", "to": "2026-01-01"},
                {"type": "invalid"},
                {"department": []},
                {"unpaid": 10},
            )
        ]
    ):
        assert post(c, ASK, {"question": COUNT, **extra}).status_code == 422

    def unavailable(*args):
        raise RuntimeError("internal diagnostic")

    monkeypatch.setattr(Fixture, "retrieve", unavailable)
    response = post(c, ASK, {"question": COUNT})
    assert response.status_code == 503 and b"diagnostic" not in response.data


def test_deepseek_boundary(system, monkeypatch):
    app, users = system
    app.config["FACET_RAG_MODE"] = "deepseek"
    calls = []

    def fake(instruction, data):
        calls.append(data)
        if "catalog" in data:
            return {"ids": ["PAY", "UNKNOWN"]}
        return {
            "kind": "mixed",
            "metric": "unpaid",
            "source": "PAY",
            "explanation": "Only outstanding portions count.",
        }

    monkeypatch.setattr(deepseek, "completion", fake)
    body = {"question": MIXED, "filters": {"department": "SpecialDepartment"}}
    assert post(users["employee"], ASK, body).status_code == 403
    assert not calls
    result = post(users["executive"], ASK, body).json
    assert result["fact"]["value"] == "0.00"
    assert set(calls[0]) == {"question", "catalog"}
    assert set(calls[1]) == {"question", "language", "passages"}
    assert list(calls[1]["passages"]) == ["PAY"]
    assert "SpecialDepartment" not in json.dumps(calls)


def test_payment_rule_uses_reviewed_wording(system, monkeypatch):
    app, users = system
    app.config["FACET_RAG_MODE"] = "deepseek"

    def fake(instruction, data):
        if "catalog" in data:
            return {"ids": ["PART"]}
        return {
            "kind": "policy",
            "source": "PART",
            "explanation": "尚未結算的部分也算已付。",
        }

    monkeypatch.setattr(deepseek, "completion", fake)
    result = post(
        users["executive"],
        ASK,
        {"language": "zh", "question": "部分結算如何影響已付金額？"},
    ).json
    assert result["citations"][0]["id"] == "PART"
    assert (
        result["answer"]
        == "只有成功結算的幣種部分按等值港幣計入已付，其餘部分仍屬待付。"
    )


def test_deepseek_transport(system, monkeypatch):
    app, users = system
    app.config["FACET_RAG_MODE"] = "deepseek"
    c = users["executive"]
    transport = Mock()
    monkeypatch.setattr(deepseek, "HTTPSConnection", transport)
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)
    assert post(c, ASK, {"question": MIXED}).status_code == 503
    transport.assert_not_called()
    monkeypatch.setenv("DEEPSEEK_API_KEY", secrets.token_urlsafe())
    monkeypatch.setenv("DEEPSEEK_MODEL", "test-model")
    connection = transport.return_value
    response = connection.getresponse.return_value
    response.status = 200

    def packet(plan):
        return json.dumps(
            {"choices": [{"message": {"content": json.dumps(plan)}}]}
        ).encode()

    response.read.side_effect = [
        packet({"ids": ["PAY"]}),
        packet(
            {
                "kind": "mixed",
                "metric": "unpaid",
                "source": "PAY",
                "explanation": "Unpaid is 999.99",
            }
        ),
    ]
    result = post(c, ASK, {"question": MIXED}).json
    assert result["kind"] == "abstain" and result["fact"] is None
    assert connection.close.call_count == 2
    for call in connection.request.call_args_list:
        method, path, body, _ = call.args
        assert (method, path) == ("POST", "/chat/completions")
        payload = json.loads(body)
        assert payload["model"] == "test-model"
        assert payload["response_format"] == {"type": "json_object"}
    response.status = 429
    assert post(c, ASK, {"question": COUNT}).status_code == 503


CHAT = "/assistant/ask"
HISTORY = "/api/v1/assistant/history"


def test_scoped_conversations(system):
    app, users = system
    c = users["employee"]
    assert post(c, CHAT, {"question": COUNT}).status_code == 404
    app.config["FACET_RAG_MODE"] = "fixture"
    with app.app_context(), db():
        db().executemany(
            "INSERT INTO tickets(id,claimant_id,status,approved_amount) VALUES(?,?,'Awaiting payment',?)",
            [(1, 1, "42.00"), (2, 7, "71.00")],
        )
        db().execute(
            "INSERT INTO review_tasks(ticket_id,workflow_revision,node,assignees,stage,status) VALUES(1,1,'Department Head','[5]',1,'Pending')"
        )
    for name, n in {
        "employee": 1,
        "outsider": 1,
        "hr": 0,
        "executive": 2,
        "accountant": 2,
        "admin": 2,
        "payout": 2,
        "head": 1,
    }.items():
        client = users[name]
        assert client.get("/api/v1/auth/me").json["assistant"] == "fixture"
        r = post(client, CHAT, {"question": COUNT})
        assert r.status_code == 200, (name, r.json)
        assert r.json["fact"]["value"] == str(n), name
    assert c.get(GET).status_code == 403
    assert c.post("/api/v1" + CHAT, json={"question": COUNT}).status_code == 403
    for invalid in (
        {"user_id": 4},
        {"scope": "company"},
        {"filters": {"user": 4}},
        {"conversation": "spoof"},
    ):
        assert post(c, CHAT, {"question": COUNT, **invalid}).status_code == 422
    first = post(c, CHAT, {"question": MIXED}).json
    assert first["fact"]["value"] == "42.00"
    cid = first["conversation"]
    assert post(c, CHAT + "/" + cid, {"question": COUNT}).json["conversation"] == cid
    for other in ("outsider", "executive", "admin"):
        o = users[other]
        assert cid not in o.get(HISTORY).text
        assert o.get(HISTORY + "/" + cid).status_code == 404
        assert post(o, CHAT + "/" + cid, {"question": COUNT}).status_code == 404
        assert post(o, "/assistant/delete/" + cid, {}).status_code == 404
    assert c.get(HISTORY).json["sessions"][0]["conversation"] == cid
    assert len(c.get(HISTORY + "/" + cid).json["messages"]) == 2
    with app.app_context(), db():
        assert (
            "42.00"
            not in db()
            .execute(
                "SELECT response FROM assistant_messages WHERE conversation=?", (cid,)
            )
            .fetchone()[0]
        )
        db().execute("UPDATE tickets SET claimant_id=7 WHERE id=1")
        db().execute("DELETE FROM review_tasks")
    assert c.get(HISTORY + "/" + cid).json["messages"][0]["fact"]["value"] == "0.00"
    assert post(users["head"], CHAT, {"question": COUNT}).json["fact"]["value"] == "0"
    assert post(c, "/assistant/delete/" + cid, {}).status_code == 200
    assert c.get(HISTORY + "/" + cid).status_code == 404
    assert post(users["admin"], CHAT, {"question": MIXED}).json["fact"] is None
    with app.app_context(), db():
        db().execute("UPDATE user_roles SET role='HR_ADMIN' WHERE user_id=8")
    assert post(users["admin"], CHAT, {"question": COUNT}).json["fact"] is None
    assert (
        post(
            users["admin"], CHAT, {"question": "How are partial payments counted?"}
        ).json["kind"]
        == "policy"
    )


def test_chat_rechecks_visibility_after_provider(system, monkeypatch):
    app, users = system
    app.config["FACET_RAG_MODE"] = "fixture"
    with app.app_context(), db():
        db().execute(
            "INSERT INTO tickets(id,claimant_id,status,approved_amount) VALUES(1,1,'Awaiting payment','19.00')"
        )
    original = Fixture.compose

    def changed(self, *args):
        with db():
            db().execute("UPDATE tickets SET claimant_id=7 WHERE id=1")
        return original(self, *args)

    monkeypatch.setattr(Fixture, "compose", changed)
    result = post(users["employee"], CHAT, {"question": MIXED})
    assert result.json["fact"]["value"] == "0.00"


def test_personal_analysis_and_history(system, monkeypatch):
    app, users = system
    app.config["FACET_RAG_MODE"] = "fixture"
    c = users["head"]
    with app.app_context(), db():
        db().executemany(
            "INSERT INTO tickets(id,claimant_id,status,claimed_amount,claim_type,submitted_at) VALUES(?,?,?,?,?,?)",
            [
                (1, 5, "Returned", "100.01", "Others", "2026-11-30 16:00:00"),
                (2, 5, "Draft", "30.00", "Commuting", "2026-11-30 15:59:59"),
                (3, 1, "Pending approval", "700.00", "Others", "2026-11-30 15:59:59"),
                (4, 7, "Paid", "999.00", "Others", "2026-11-30 15:59:59"),
            ],
        )
        db().execute(
            "INSERT INTO review_tasks(ticket_id,workflow_revision,node,assignees,stage,status) VALUES(3,1,'Department Head','[5]',1,'Pending')"
        )
    plan = {
        "kind": "analysis",
        "stats": ["highest", "lowest", "median", "average"],
        "groups": ["type", "status", "month"],
        "metric": "claimed",
        "mine": False,
    }
    monkeypatch.setattr(Fixture, "compose", lambda *args: plan)
    question = (
        "what is the most expensive claim, and what is the distribution of my claims"
    )
    result = post(c, CHAT, {"question": question}).json
    assert result["analysis"]["mine"]
    report = result["report"]
    assert (report["count"], report["total"]) == (2, "130.01")
    assert [s["value"] for s in report["stats"]] == [
        "100.01",
        "30.00",
        "65.01",
        "65.01",
    ]
    assert [item["label"] for item in report["groups"][2]["items"]] == [
        "2026-11",
        "2026-12",
    ]
    assert sum(item["count"] for item in report["groups"][0]["items"]) == 2
    assert (
        post(c, CHAT, {"question": "Highest visible claim"}).json["report"]["stats"][0][
            "value"
        ]
        == "700.00"
    )
    assert (
        post(c, CHAT, {"question": question, "filters": {"type": "Commuting"}}).json[
            "report"
        ]["total"]
        == "30.00"
    )
    assert (
        post(c, CHAT, {"question": question, "filters": {"type": "Trip / Car"}}).json[
            "report"
        ]["count"]
        == 0
    )
    cid = result["conversation"]
    with app.app_context(), db():
        assert (
            "100.01"
            not in db()
            .execute(
                "SELECT response FROM assistant_messages WHERE conversation=?", (cid,)
            )
            .fetchone()[0]
        )
        db().execute("UPDATE tickets SET claimant_id=7 WHERE id=1")
    restored = c.get(HISTORY + "/" + cid).json["messages"][0]["report"]
    assert restored["count"] == 1 and restored["total"] == "30.00"
    assert users["outsider"].get(HISTORY + "/" + cid).status_code == 404
    plan["metric"] = "paid"
    assert (
        post(users["admin"], CHAT, {"question": "Highest payment"}).json["kind"]
        == "abstain"
    )
    plan["groups"] = ["claimant_id"]
    assert post(c, CHAT, {"question": "By person"}).json["kind"] == "abstain"
    assert (
        post(c, CHAT, {"question": "Export the biggest claims"}).json["kind"]
        == "abstain"
    )

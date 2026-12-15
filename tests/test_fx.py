import pytest
from samples import decide, draft, get, post, submit


@pytest.mark.parametrize("dispatch", [False, True])
def test_mixed_payout(system, dispatch):
    _, cs = system
    c = cs["employee"]
    t = draft(c)
    path = f"/tickets/{t['id']}"

    def act(actor, route, **data):
        return post(
            cs[actor], path + route, dict(revision=get(c, t["id"])["revision"], **data)
        )

    usd = dict(
        t["lines"][0],
        currency="USD",
        original_amount="10.005",
        rate="7.8",
        payout_currency="USD",
    )
    lines = [
        usd,
        dict(
            usd,
            id="other",
            payout_currency="HKD",
            receipt_ids=[t["attachments"][0]["id"]],
        ),
    ]

    def save():
        return act("employee", "", claim_type="Others", company_id=1, lines=lines)

    usd["payout_currency"] = "EUR"
    assert save().status_code == 422
    usd["payout_currency"] = "USD"
    assert save().json["claimed_amount"] == "156.08"
    for proof in [None, 999999, t["attachments"][0]["id"]]:
        for line in lines:
            line["rate_file_id"] = proof
        usd["receipt_ids"] = []
        assert save().status_code == 200
        assert act("employee", "/submit").status_code == 422
    usd["receipt_ids"] = [proof]
    t = submit(c, save().json)
    for actor, node in [
        ("head", "Department Head"),
        ("accountant", "Accounting"),
        ("executive", "Executive"),
    ]:
        assert decide(cs[actor], t, node).status_code == 200
    correction = dict(amounts=["9.95", "71.10"], reason="Reviewed", reconfirmed=True)
    r = act("accountant", "/adjust", **correction)
    assert r.json["approved_amount"] == "148.71", r.json
    r = decide(cs["accountant"], t, "Final Accounting", "ready")
    assert r.json["remaining_payouts"] == {"USD": "9.95", "HKD": "71.10"}, r.json
    if dispatch:
        r = act("payout", "/collection", signed_and_collected=True)
    else:
        assert (
            act(
                "accountant",
                "/signature",
                verified=True,
                date="2026-12-14",
                reference="paper",
            ).status_code
            == 200
        )
        payment = dict(
            currency="USD",
            amount="9.95",
            method="Bank transfer",
            date="2026-12-14",
            reference="test",
        )
        assert (
            act("payout", "/payment", **payment).json["status"] == "Payment in progress"
        )
        assert act("payout", "/payment", **payment).status_code == 409
        assert (
            act("payout", "/settlement", outcome="Failed", evidence="test").status_code
            == 200
        )
        assert act("payout", "/payment", **payment).status_code == 200
        assert act("payout", "/settlement", outcome="Succeeded", evidence="test").json[
            "remaining_payouts"
        ] == {"HKD": "71.10"}
        summary = cs["accountant"].get("/api/v1/analytics").json
        assert (summary["paid"], summary["unpaid"]) == ("77.61", "71.10")
        assert cs["payout"].get("/api/v1/batches").json["dispatch"][0][
            "remaining_payouts"
        ] == {"HKD": "71.10"}
        assert act("accountant", "/adjust", **correction).status_code == 409
        assert act("payout", "/payment", **payment).status_code == 422
        r = act("payout", "/collection", signed_and_collected=True)
    assert r.json["status"] == "Paid", r.json
    assert len([p for p in r.json["payments"] if p["status"] == "Succeeded"]) == 2


def test_manual_trip_cap():
    from backend.domain import DomainError, approve_payouts

    lines = [
        dict(
            id="a",
            payout_currency="JPY",
            rate=".05",
            amount="140.00",
            original_amount="2800",
            assessment={"eligible": "112.50"},
        )
    ]
    with pytest.raises(DomainError):
        approve_payouts(lines)
    with pytest.raises(DomainError):
        approve_payouts(lines, ["2251"])
    assert approve_payouts(lines, ["2250"])[1] == "112.50"


def test_restore_and_upgrade_legacy_settlement(tmp_path):
    import sqlite3
    from pathlib import Path

    from scripts.storage import backup

    source = tmp_path / "legacy.sqlite3"
    scripts = sorted((Path(__file__).resolve().parents[1] / "migrations").glob("*.sql"))
    with sqlite3.connect(source) as conn:
        for path in scripts:
            if path.name.startswith("025_"):
                break
            conn.executescript(path.read_text(encoding="utf-8-sig"))
        conn.execute(
            "INSERT INTO users(id,username,password_hash,department) VALUES(1,'synthetic','unused','Demo')"
        )
        conn.execute("INSERT INTO tickets(id,claimant_id,status) VALUES(1,1,'Paid')")
        conn.execute(
            "INSERT INTO payment_attempts(ticket_id,payable_revision,amount,operator_id,method,payment_date,reference,status) VALUES(1,1,'10.00',1,'Cash','2026-12-14','test','Succeeded')"
        )
    conn.close()
    copy = backup(source, tmp_path / "backup.sqlite3")
    restored = backup(copy, tmp_path / "restored.sqlite3")
    with sqlite3.connect(restored) as conn:
        conn.executescript(path.read_text(encoding="utf-8-sig"))
        assert conn.execute(
            "SELECT currency,amount FROM payment_attempts"
        ).fetchone() == ("HKD", "10.00")
        assert conn.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        assert not conn.execute("PRAGMA foreign_key_check").fetchall()
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute("UPDATE payment_attempts SET currency='USD'")
    conn.close()


def test_default_foreign_approval_and_grouping(system):
    _, cs = system
    c = cs["employee"]
    ticket = draft(c)
    path = f"/tickets/{ticket['id']}"
    proof = ticket["attachments"][0]["id"]
    lines = [
        dict(
            ticket["lines"][0],
            id=str(i),
            currency=code,
            payout_currency=code,
            original_amount="10.005",
            rate="7.8",
            rate_file_id=proof,
            receipt_ids=[proof],
        )
        for i, code in enumerate(["USD", "USD", "EUR"])
    ]
    ticket = submit(
        c,
        post(
            c,
            path,
            dict(
                revision=ticket["revision"],
                company_id=1,
                claim_type="Others",
                lines=lines,
            ),
        ).json,
    )
    for actor, node in [
        ("head", "Department Head"),
        ("accountant", "Accounting"),
        ("executive", "Executive"),
    ]:
        assert decide(cs[actor], ticket, node).status_code == 200
    approved = decide(cs["accountant"], ticket, "Final Accounting", "ready").json
    assert approved["approved_amount"] == "234.12"
    assert approved["payouts"] == {"USD": "20.010", "EUR": "10.005"}
    dispatch = cs["payout"].get("/api/v1/batches").json["dispatch"][0]
    assert dispatch["remaining_payouts"] == approved["payouts"]
    result = post(
        cs["payout"],
        "/tickets/collections",
        dict(
            signed_and_collected=True,
            tickets=[dict(id=ticket["id"], revision=approved["revision"])],
        ),
    )
    assert result.json == {"paid": 1}
    assert get(c, ticket["id"])["remaining_payouts"] == {}

from pathlib import Path

from samples import decide, draft, submit

from backend.models import db


def test_summary_and_applicant_notification_follow_submission(system):
    app, cs = system
    owner = cs["employee"]
    t = draft(owner)
    url = f"/api/v1/tickets/{t['id']}/summary"

    def notices():
        return [
            n
            for n in owner.get("/api/v1/notifications").json["items"]
            if n["kind"] == "PRINT_SUMMARY"
        ]

    assert owner.get(url).status_code == 409
    t = submit(owner, t)
    assert owner.get(url).json["ticket_number"] == t["ticket_number"]
    assert cs["accountant"].get(url).status_code == 403
    assert decide(cs["head"], t, "Department Head").status_code == 200 and not notices()
    assert decide(cs["accountant"], t, "Accounting").status_code == 200
    assert [n["ticket_id"] for n in notices()] == [t["id"]]
    with app.app_context(), db():
        conn = db()
        conn.execute("DELETE FROM notifications WHERE kind='PRINT_SUMMARY'")
        migration = (
            Path(__file__).resolve().parents[1]
            / "migrations/024_cover_sheet_notification.sql"
        ).read_text()
        conn.executescript(migration)
        conn.executescript(migration)
        assert (
            conn.execute(
                "SELECT count(*) FROM notifications WHERE kind='PRINT_SUMMARY'"
            ).fetchone()[0]
            == 1
        )
    returned = decide(
        cs["executive"], t, "Executive", "return", reason="Replace evidence", fields=[]
    ).json
    assert owner.get(url).status_code == 409 and not notices()
    latest = submit(owner, returned)
    sheet = owner.get(url).json
    assert (
        sheet["workflow_revision"] == 2
        and sheet["ticket_number"] == t["ticket_number"]
        and not notices()
    )
    decide(cs["head"], latest, "Department Head")
    decide(cs["accountant"], latest, "Accounting")
    assert len(notices()) == 1

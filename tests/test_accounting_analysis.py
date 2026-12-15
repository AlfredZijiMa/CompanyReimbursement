from backend.models import db


def test_analysis_includes_all_filtered_tickets_and_exact_totals(system):
    app, cs = system
    url = "/api/v1/admin/accounting-analysis"
    with app.app_context(), db():
        conn = db()
        conn.executemany(
            """INSERT INTO tickets(claimant_id,company_id,claim_type,claimed_amount,approved_amount,
            updated_at,draft_number) VALUES(1,1,?,'0.10',?,'2026-12-10 16:00:00',?)""",
            [
                (
                    "Others" if i % 2 else "Trip / Car",
                    None if i % 2 else "0.05",
                    f"DRAFT-{i}",
                )
                for i in range(30)
            ],
        )
        conn.execute("UPDATE tickets SET deleted_at=CURRENT_TIMESTAMP WHERE id=1")
        conn.execute(
            "INSERT INTO tickets(claimant_id,claim_type,updated_at) VALUES(1,'Commuting','2026-12-10 15:59:59')"
        )
        conn.execute("INSERT INTO user_roles VALUES(3,'TICKET_REGISTER')")
    for reader in [cs["admin"], cs["accountant"]]:
        data = reader.get(
            url + "?type=Others&type=Trip+%2F+Car&start=2026-12-11&end=2026-12-11"
        ).json
        assert data["count"] == len(data["items"]) == 30
        assert (data["claimed"], data["approved"]) == ("3.00", "0.75")
        assert "Deleted" in {r["status"] for r in data["items"]}
        assert reader.get(url + "?type=Others").json["count"] == 15
        assert reader.get(url + "?end=2026-12-10").json["count"] == 1
        assert reader.get(url + "?start=2030-01-01").json["claimed"] == "0.00"
    assert cs["employee"].get(url).status_code == 403


def test_merged_filters_dates_and_history(system):
    app, cs = system
    with app.app_context(), db():
        conn = db()
        conn.execute("""INSERT INTO tickets(id,claimant_id,company_id,claim_type,claimed_amount,ticket_number,
            draft_number,status,submitted_at) VALUES(1,1,2,'Others','12.34','FA000001','original','Paid','2026-12-10 16:00:00')""")
        conn.execute(
            "INSERT INTO tickets(claimant_id,company_id,draft_number) VALUES(1,2,'draft')"
        )
        for kind, stamp in [
            ("CREATED", "2026-12-01 00:00:00"),
            ("SUBMITTED", "2026-12-10 16:00:00"),
        ]:
            conn.execute(
                "INSERT INTO ticket_events(ticket_id,actor_id,kind,created_at,revision,payload) VALUES(1,1,?,?,1,'{}')",
                (kind, stamp),
            )
    url = "/api/v1/admin/accounting-analysis"
    client = cs["admin"]
    assert client.get(url).json["count"] == 2
    assert client.get(url + "?issued_only=1").json["count"] == 1
    filters = "?applicant=employee&number=fa000&company=2&type=Others&status=Paid&start=2026-12-01&end=2026-12-01"
    result = client.get(
        url + filters + "&issued_from=2026-12-11&issued_through=2026-12-11"
    ).json
    assert result["count"] == 1 and result["claimed"] == "12.34"
    assert result["items"][0]["history"] == [
        {"kind": "SUBMITTED", "created_at": "2026-12-10 16:00:00", "actor": "employee"}
    ]
    assert client.get(url + filters + "&issued_through=2026-12-10").json["count"] == 0

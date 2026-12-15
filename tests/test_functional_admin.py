from samples import post, ready


def test_signed_collection_report(system, tmp_path):
    import io
    import json

    from samples import image_bytes

    from scripts.storage import backup

    app, clients = system
    t = ready(clients, "11.20")
    c = clients["payout"]
    confirmation = json.dumps(
        {
            "tickets": [{"id": t["id"], "revision": t["revision"]}],
            "signed_and_collected": True,
        }
    )

    def collect(content):
        return c.post(
            "/api/v1/tickets/collections",
            data={
                "confirmation": confirmation,
                "signed_report": (io.BytesIO(content), "signed.png"),
            },
            headers={"X-CSRF-Token": c.token, "Idempotency-Key": "report-with-scan"},
        )

    raw = image_bytes()
    assert collect(b"invalid").status_code == 422
    assert c.get(f"/api/v1/tickets/{t['id']}").json["status"] == "Awaiting payment"
    assert collect(raw).json == collect(raw).json == {"paid": 1}
    (batch,) = c.get("/api/v1/batches").json["batches"]
    url = c.get(f"/api/v1/batches/{batch['id']}/reports/1").json["signed_report"]["url"]
    assert c.get(url).data == raw
    assert clients["outsider"].get(url).status_code in (403, 404)
    assert clients["outsider"].get(url + "?view=1").status_code in (403, 404)
    dest = tmp_path / "backup.sqlite3"
    backup(app.config["DATABASE"], dest, app.config["ATTACHMENT_ROOT"])
    assert (
        next(dest.with_suffix(".attachments").glob("signed-reports/*")).read_bytes()
        == raw
    )


def test_late_signed_report_only_updates_selected_version(
    system, monkeypatch, tmp_path
):
    import io
    from importlib import import_module

    from samples import image_bytes

    from scripts.storage import backup

    app, cs = system
    accountant, payout = cs["accountant"], cs["payout"]

    def collect():
        ticket = ready(cs, "17.25")
        assert (
            post(
                payout,
                "/tickets/collections",
                {
                    "tickets": [{"id": ticket["id"], "revision": ticket["revision"]}],
                    "signed_and_collected": True,
                },
            ).status_code
            == 200
        )

    with monkeypatch.context() as patch:
        patch.setattr(
            import_module("backend.tickets"),
            "save_collection_reports",
            lambda ids: None,
        )
        collect()
    collect()
    collect()
    groups = accountant.get("/api/v1/batches").json["batches"]
    (current,) = [b for b in groups if isinstance(b["id"], int)]
    (legacy,) = [b for b in groups if isinstance(b["id"], str)]
    raw = image_bytes()

    def attach(client, url, key, content=raw):
        return client.post(
            url + "/signed-file",
            data={"signed_report": (io.BytesIO(content), "signed.png")},
            headers={"X-CSRF-Token": client.token, "Idempotency-Key": key},
        )

    for batch in (current, legacy):
        url = f"/api/v1/batches/{batch['id']}/reports/1"
        detail = accountant.get(url).json
        assert detail["can_attach_signed_report"]
        (file,) = detail["rows"][0]["attachments"]
        assert accountant.get(file["url"]).data == raw
        assert accountant.get(file["url"] + "?view=1").mimetype == "image/png"
        assert attach(payout, url, "denied").status_code == 403
        assert attach(accountant, url, "upload-invalid", b"bad").status_code == 422
        key = "signed-" + str(batch["id"])
        assert (
            attach(accountant, url, key).status_code
            == attach(accountant, url, key).status_code
            == 200
        )
        assert not accountant.get(url).json["can_attach_signed_report"]
        assert accountant.get(url + "/signed-file").data == raw
        preview = accountant.get(url + "/signed-file?view=1")
        assert preview.data == raw and preview.mimetype == "image/png"
        assert preview.headers["Content-Disposition"].startswith("inline")
        assert attach(accountant, url, key + "-replace").status_code == 409
    assert (
        accountant.get(f"/api/v1/batches/{current['id']}/reports/2").json[
            "signed_report"
        ]
        is None
    )
    dest = tmp_path / "late-reports.sqlite3"
    backup(app.config["DATABASE"], dest, app.config["ATTACHMENT_ROOT"])
    copies = list(dest.with_suffix(".attachments").glob("signed-reports/*"))
    assert len(copies) == 2 and all(p.read_bytes() == raw for p in copies)
    assert copies[0].samefile(copies[1])
    receipt = next(
        p
        for p in dest.with_suffix(".attachments").rglob("*")
        if p.is_file() and p.parent.name != "signed-reports"
    )
    assert receipt.samefile(copies[0])
    from pypdf import PdfWriter

    document = io.BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=100, height=100)
    writer.write(document)
    document.seek(0)
    version_two = f"/api/v1/batches/{current['id']}/reports/2/signed-file"
    uploaded = accountant.post(
        version_two,
        data={"signed_report": (document, "signed.pdf")},
        headers={"X-CSRF-Token": accountant.token, "Idempotency-Key": "signed-pdf"},
    )
    assert uploaded.status_code == 200
    preview = accountant.get(version_two + "?view=1")
    assert preview.mimetype == "text/html" and b"/pdf-viewer.js" in preview.data
    assert (
        accountant.get(version_two)
        .headers["Content-Disposition"]
        .startswith("attachment")
    )


def test_dispatch_band_settings_and_summary(system):
    _, clients = system
    admin = clients["admin"]
    config = admin.get("/api/v1/configuration").json
    data = {
        "amount": "1000.00",
        "expected_amount": config["threshold"],
        "expected_grants": [
            g for g in config["grants"] if g["permission"].startswith("PAYOUT_")
        ],
        "dispatchers": {"PAYOUT_LOW": 3, "PAYOUT_HIGH": 7},
    }
    assert post(clients["employee"], "/admin/threshold", data).status_code == 403
    assert post(admin, "/admin/threshold", data).status_code == 200
    assert post(admin, "/admin/threshold", data).status_code == 409
    low = ready(clients, "1000.00")
    high = ready(clients, "1000.01")
    for who, ticket in [("accountant", low), ("outsider", high)]:
        assert [
            r["id"] for r in clients[who].get("/api/v1/batches").json["dispatch"]
        ] == [ticket["id"]]
    assert (
        post(
            clients["outsider"],
            f"/tickets/{low['id']}/payment",
            {"revision": low["revision"]},
        ).status_code
        == 403
    )
    path = f"/tickets/{low['id']}/collection"
    confirmation = {"revision": low["revision"], "signed_and_collected": True}
    assert post(clients["outsider"], path, confirmation).status_code == 403
    assert (
        post(
            clients["accountant"], path, {**confirmation, "signed_and_collected": False}
        ).status_code
        == 422
    )
    paid = post(clients["accountant"], path, confirmation, "collection-test")
    assert paid.status_code == 200 and paid.json["status"] == "Paid"
    assert len(paid.json["payments"]) == len(paid.json["signatures"]) == 1
    assert (
        post(clients["accountant"], path, confirmation, "collection-test").status_code
        == 200
    )
    assert post(clients["accountant"], path, confirmation).status_code == 409
    assert clients["accountant"].get("/api/v1/batches").json["dispatch"] == []

    signature = post(
        clients["accountant"],
        f"/tickets/{high['id']}/signature",
        {
            "revision": high["revision"],
            "verified": True,
            "date": "2026-11-30",
            "reference": "summary",
        },
    )
    pending = post(
        clients["outsider"],
        f"/tickets/{high['id']}/payment",
        {
            "revision": signature.json["revision"],
            "amount": "1000.01",
            "date": "2026-11-30",
            "method": "Bank transfer",
            "reference": "transfer",
        },
    ).json
    confirmation["revision"] = pending["revision"]
    path = f"/tickets/{high['id']}/collection"
    assert post(clients["accountant"], path, confirmation).status_code == 403
    settled = post(clients["outsider"], path, confirmation).json
    assert (
        settled["status"] == "Paid"
        and len(settled["payments"]) == len(settled["signatures"]) == 1
    )
    assert settled["payments"][0]["method"] == "Bank transfer"


def test_submit_selected_dispatches_atomically(system):
    _, clients = system
    first = ready(clients, "12.34")
    second = ready(clients, "56.78")
    unchecked = ready(clients, "9.00")
    rows = [{"id": t["id"], "revision": t["revision"]} for t in (first, second)]
    payload = {"tickets": rows, "signed_and_collected": True}
    url = "/tickets/collections"
    dispatcher = clients["payout"]
    assert post(clients["employee"], url, payload).status_code == 403
    assert (
        post(
            dispatcher,
            url,
            {**payload, "tickets": [rows[0], {**rows[1], "revision": 0}]},
        ).status_code
        == 409
    )
    assert (
        post(dispatcher, url, {**payload, "tickets": [rows[0], rows[0]]}).status_code
        == 422
    )
    unchanged = dispatcher.get(f"/api/v1/tickets/{first['id']}").json
    assert (
        unchanged["status"] == "Awaiting payment"
        and not unchanged["payments"]
        and not unchanged["signatures"]
    )
    for _ in range(2):
        assert post(dispatcher, url, payload, "submit-report").json == {"paid": 2}
    for row in rows:
        paid = dispatcher.get(f"/api/v1/tickets/{row['id']}").json
        assert (
            paid["status"] == "Paid"
            and len(paid["payments"]) == len(paid["signatures"]) == 1
        )
    assert [t["id"] for t in dispatcher.get("/api/v1/batches").json["dispatch"]] == [
        unchecked["id"]
    ]
    assert post(
        dispatcher,
        url,
        {
            **payload,
            "tickets": [{"id": unchecked["id"], "revision": unchecked["revision"]}],
        },
    ).json == {"paid": 1}
    (batch,) = dispatcher.get("/api/v1/batches").json["batches"]
    assert [r["version"] for r in batch["reports"]] == [2, 1]
    path = f"/api/v1/batches/{batch['id']}/reports/"
    assert [r["id"] for r in dispatcher.get(path + "1").json["rows"]] == [
        first["id"],
        second["id"],
    ]
    assert [r["id"] for r in dispatcher.get(path + "2").json["rows"]] == [
        unchecked["id"]
    ]


def test_report_history_and_personal_archive(system, monkeypatch):
    from importlib import import_module

    from backend.models import db

    app, clients = system
    legacy = ready(clients, "23.40")
    current = ready(clients, "30.00")
    with monkeypatch.context() as patch:
        patch.setattr(
            import_module("backend.tickets"),
            "save_collection_reports",
            lambda ids: None,
        )
        assert (
            post(
                clients["payout"],
                f"/tickets/{legacy['id']}/collection",
                {"revision": legacy["revision"], "signed_and_collected": True},
            ).status_code
            == 200
        )
    assert (
        post(
            clients["payout"],
            "/tickets/collections",
            {
                "tickets": [{"id": current["id"], "revision": current["revision"]}],
                "signed_and_collected": True,
            },
        ).status_code
        == 200
    )
    with app.app_context(), db():
        db().execute("DELETE FROM operational_grants WHERE user_id=3")
    accountant = clients["accountant"]
    assert accountant.get("/api/v1/auth/me").json["weekly_reports"]

    def listing(client):
        return client.get("/api/v1/batches").json["batches"]

    groups = listing(accountant)
    assert len(groups) == 2 and not listing(clients["employee"])
    for batch in groups:
        path = f"/batches/{batch['id']}/reports/1"
        original = accountant.get("/api/v1" + path).json
        assert (
            original["total"] in ("23.40", "30.00")
            and original["rows"][0]["status"] == "Paid"
        )
        assert post(clients["employee"], path + "/archive", {}).status_code == 404
        for _ in range(2):
            assert post(accountant, path + "/archive", {}).status_code == 200
        assert accountant.get("/api/v1" + path).json == original
    assert all(b["reports"][0]["archived"] for b in listing(accountant))
    assert not any(b["reports"][0]["archived"] for b in listing(clients["payout"]))


def test_admin_only_operations_and_assignment(system):
    app, cs = system
    admin = cs["admin"]
    assert admin.get("/api/v1/configuration").status_code == 200
    assert admin.get("/api/v1/auth/me").status_code == 200
    for path in ["/tickets", "notifications", "analytics", "arrangers", "batches"]:
        assert admin.get("/api/v1/" + path.lstrip("/")).status_code == 403
    assert post(admin, "/tickets", {}).status_code == 403
    assert (
        post(
            admin,
            "/admin/grants",
            {"user_id": 8, "permission": "ACCOUNTING", "department": "D"},
        ).status_code
        == 403
    )
    assert (
        post(
            admin,
            "/admin/policies",
            {
                "claim_type": "Others",
                "definition": {
                    "Department Head": [8],
                    "Accounting": [3],
                    "Executive": [4],
                    "Final Accounting": [3],
                },
            },
        ).status_code
        == 422
    )
    assert 8 not in [
        u["id"] for u in cs["employee"].get("/api/v1/arrangers").json["users"]
    ]
    assert cs["employee"].get("/api/v1/tickets").status_code == 200


def test_weekly_report_ticket_evidence_and_print_title(system):
    from samples import image_bytes

    _, cs = system
    owner = cs["payout"]
    a, b = (ready(cs, amount) for amount in ("12.50", "7.00"))
    dispatch = owner.get("/api/v1/batches").json["dispatch"]
    assert {r["print_title"] for r in dispatch} == {a["title"], b["title"]}
    for row in dispatch:
        (receipt,) = row["attachments"]
        assert owner.get(receipt["url"]).data == image_bytes()
        assert owner.get(receipt["url"] + "?view=1").mimetype == "image/png"
        assert cs["outsider"].get(receipt["url"]).status_code == 404
    assert cs["outsider"].get("/api/v1/batches").json["dispatch"] == []
    post(
        owner,
        "/tickets/collections",
        {
            "tickets": [{"id": a["id"], "revision": a["revision"]}],
            "signed_and_collected": True,
        },
    )
    (batch,) = owner.get("/api/v1/batches").json["batches"]
    path = f"/api/v1/batches/{batch['id']}/reports/1"
    for archived in (False, True):
        if archived:
            assert (
                post(owner, path.removeprefix("/api/v1") + "/archive", {}).status_code
                == 200
            )
        (row,) = owner.get(path).json["rows"]
        assert row["print_title"] == a["title"]
        (file,) = row["attachments"]
        assert file["filename"] == "receipt.png"
        for query, mode in [("", "attachment"), ("?view=1", "inline")]:
            response = owner.get(file["url"] + query)
            assert response.data == image_bytes() and response.headers[
                "Content-Disposition"
            ].startswith(mode)
            assert cs["outsider"].get(file["url"] + query).status_code == 404
        assert (
            owner.get(
                path + f"/tickets/{b['id']}/files/{b['attachments'][0]['id']}"
            ).status_code
            == 404
        )
        assert (
            owner.get(
                path + f"/tickets/{a['id']}/files/{b['attachments'][0]['id']}"
            ).status_code
            == 404
        )

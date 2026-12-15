"""Long report and pagination fixtures. Only used with disposable storage."""

from samples import draft, ready, sample_system

from backend.domain import report_snapshot
from backend.models import db


def acceptance_fixture(data):
    app, clients = sample_system(data)
    ready(clients, "500.00")
    ready(clients, "1500.00")
    draft(clients["employee"], "250.00", "Commuting")
    with app.app_context(), db():
        db().execute(
            "INSERT INTO weekly_batches(week,operator_id) VALUES ('2026-12-07',6)"
        )
        for i in range(80):
            tid = (
                db()
                .execute(
                    """
                INSERT INTO tickets(claimant_id,claimant_department,title,claim_type,status,
                    claimed_amount,approved_amount,payable_revision,ticket_number)
                VALUES (1,'D',?,'Others','Awaiting payment','12.50','12.50',1,?)
                """,
                    (
                        f"Long report row {i + 1:03d} - synthetic office expense / 測試報銷明細",
                        f"20991207-{i + 1}",
                    ),
                )
                .lastrowid
            )
            db().execute(
                "INSERT INTO batch_memberships(batch_id,ticket_id,payable_revision) VALUES (1,?,1)",
                (tid,),
            )
        report_snapshot(1)
    return app

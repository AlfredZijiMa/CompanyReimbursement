"""Build examples in a temporary test directory for the browser suite."""

from sample_login import TEST_LOGIN
from samples import draft, post, ready, sample_system
from werkzeug.security import generate_password_hash

from backend.models import db


def workflow_fixture(data, case):
    app, clients = sample_system(data)
    if case == "expense-first":
        post(clients["employee"], "/tickets", {})
    elif case == "weekly-evidence":
        saved = ready(clients, "320.00")
        response = post(
            clients["payout"],
            f"/tickets/{saved['id']}/collection",
            {"revision": saved["revision"], "signed_and_collected": True},
        )
        assert response.status_code == 200
        ready(clients, "450.00")
    else:
        with app.app_context(), db():
            db().execute(
                "DELETE FROM operational_grants WHERE user_id=6 AND permission='PAYOUT_HIGH'"
            )
            db().execute(
                "INSERT INTO users(id,username,password_hash,department) VALUES (9,?,?,?)",
                ("highpayout", generate_password_hash(TEST_LOGIN), "D"),
            )
            db().execute("INSERT INTO user_roles VALUES (9,'EMPLOYEE')")
            db().execute("INSERT INTO operational_grants VALUES (9,'PAYOUT_HIGH','D')")
        for kind, amount in [
            ("Others", "1000.00"),
            ("Trip / Car", "1000.01"),
            ("Commuting", "500.00"),
        ]:
            draft(clients["employee"], amount, kind)
    return app

import json

from samples import decide, draft, submit

from backend.models import db
from backend.workflow_graph import graph_key


def test_old_route_survives_current_cycle_and_resubmits_in_order(system):
    app, clients = system
    first = "Department Head"
    old = {
        first: [],
        "Accounting": [],
        "Executive": [first, "Accounting"],
        "Final Accounting": ["Executive"],
    }
    ticket = submit(clients["employee"], draft(clients["employee"]))
    with app.app_context(), db():
        snapshot = ticket["policy_snapshot"]
        snapshot["$workflow"]["parents"] = old
        db().execute(
            "UPDATE tickets SET policy_snapshot=? WHERE id=?",
            (json.dumps(snapshot), ticket["id"]),
        )
        db().execute(
            "UPDATE review_tasks SET status='Pending', stage=0 WHERE ticket_id=? AND node='Accounting'",
            (ticket["id"],),
        )
        graph = {
            "parents": old,
            "definition": {
                first: [],
                "Accounting": [3],
                "Executive": [4],
                "Final Accounting": [3],
            },
            "version": 1,
        }
        state = {
            "claim_type": "Others",
            "department": "*",
            "revision": 1,
            "published": graph,
            "draft": None,
        }
        db().execute(
            "INSERT INTO settings VALUES(?,?)",
            (graph_key("Others", "*"), json.dumps(state)),
        )
    assert decide(clients["accountant"], ticket, "Accounting").status_code == 200
    returned = decide(
        clients["head"], ticket, first, "return", reason="Check expense"
    ).json
    for current in (
        submit(clients["employee"], returned),
        submit(clients["employee"], draft(clients["employee"])),
    ):
        active = [
            task
            for task in current["tasks"]
            if task["workflow_revision"] == current["workflow_revision"]
        ]
        assert [task["node"] for task in active if task["status"] == "Pending"] == [
            first
        ]
        assert len({task["stage"] for task in active}) == 4
        assert decide(clients["accountant"], current, "Accounting").status_code == 403

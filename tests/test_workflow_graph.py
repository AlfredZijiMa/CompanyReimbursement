from samples import decide, draft, post, submit

from backend.models import db


def test_save_activates_graph_and_preserves_submitted_route(system):
    app, cs = system
    with app.app_context(), db():
        db().execute("INSERT INTO user_roles VALUES(2,'HR_ADMIN')")
    graph = {
        "definition": {
            "Department Head": [],
            "Accounting": [3],
            "Extra review": [7],
            "Executive": [4],
            "Final Accounting": [3],
        },
        "parents": {
            "Department Head": [],
            "Accounting": ["Department Head"],
            "Extra review": ["Department Head"],
            "Executive": ["Extra review", "Accounting"],
            "Final Accounting": ["Executive"],
        },
    }
    base = {"claim_type": "Others", "department": "D"}

    def action(actor, action, revision, **extra):
        return post(
            cs[actor],
            "/admin/workflow-graph",
            {**base, "action": action, "expected_revision": revision, **extra},
        )

    assert action("employee", "save", 0, graph=graph).status_code == 403
    assert action("hr", "save", 0, graph=graph).status_code == 403
    assert action("admin", "save", 0, graph=graph).status_code == 409
    with app.app_context(), db():
        db().execute(
            "INSERT INTO approval_policies(claim_type,department,definition) SELECT claim_type,'D',definition FROM approval_policies WHERE claim_type='Others' AND department='*'"
        )
    assert action("admin", "save", 0, graph=graph).status_code == 200
    assert action("hr", "discard", 1).status_code == 403
    grant = {"user_id": 7, "permission": "BATCH", "department": "D"}
    assert post(cs["admin"], "/admin/grants", grant).status_code == 403
    assert post(cs["hr"], "/admin/grants", grant).status_code == 200
    assert action("hr", "publish", 1).status_code == 403
    assert action("admin", "save", 0, graph=graph).status_code == 409
    assert action("admin", "publish", 1).status_code == 422
    ticket = submit(cs["employee"], draft(cs["employee"]))
    assert decide(cs["outsider"], ticket, "Extra review").status_code == 403
    assert decide(cs["head"], ticket, "Department Head").status_code == 200
    assert decide(cs["outsider"], ticket, "Extra review").status_code == 200
    assert decide(cs["executive"], ticket, "Executive").status_code == 403
    assert action("admin", "retire", 1).status_code == 200
    r = decide(
        cs["accountant"],
        ticket,
        "Accounting",
        "return",
        reason="Fix line",
        fields=["lines"],
        nodes=["Accounting"],
    )
    assert r.status_code == 200
    ticket = submit(cs["employee"], r.json)
    current = {t["node"]: t for t in ticket["tasks"] if t["workflow_revision"] == 2}
    assert (
        current["Extra review"]["status"] == "Waiting"
        and current["Accounting"]["status"] == "Waiting"
    )
    assert decide(cs["head"], ticket, "Department Head").status_code == 200
    assert decide(cs["outsider"], ticket, "Extra review").status_code == 200
    assert decide(cs["accountant"], ticket, "Accounting").status_code == 200
    assert decide(cs["executive"], ticket, "Executive").status_code == 200
    assert (
        decide(cs["accountant"], ticket, "Final Accounting", "ready").json["status"]
        == "Awaiting payment"
    )
    fresh = submit(cs["employee"], draft(cs["employee"]))
    assert "Extra review" not in {t["node"] for t in fresh["tasks"]}


def test_graph_rejects_cycles_and_bypass(system):
    _, cs = system
    path = "/admin/workflow-graph"
    base = {"claim_type": "Trip / Car", "department": "*"}
    graph = {
        "definition": {
            "HR": [2],
            "Accounting": [3],
            "Executive": [4],
            "Final Accounting": [3],
        },
        "parents": {
            "HR": [],
            "Accounting": [],
            "Executive": ["HR"],
            "Final Accounting": ["Executive"],
        },
    }
    for parents in (["HR"], ["HR", "Accounting", "Final Accounting"]):
        graph["parents"]["Executive"] = parents
        assert (
            post(
                cs["admin"],
                path,
                {**base, "action": "save", "expected_revision": 0, "graph": graph},
            ).status_code
            == 422
        )

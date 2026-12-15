"""Approval graph validation and versioned admin configuration."""

import json
from graphlib import CycleError, TopologicalSorter

from .models import db

FIRST = {"Trip / Car": "HR", "Commuting": "Arranger", "Others": "Department Head"}
PREFIX = "approval_graph:"


def default_edges(kind):
    return {
        FIRST[kind]: [],
        "Accounting": [FIRST[kind]],
        "Executive": ["Accounting"],
        "Final Accounting": ["Executive"],
    }


def sequential_edges(kind, parents):
    # Upgrade the previously published parallel start for the next review cycle.
    first = FIRST[kind]
    if parents.get("Accounting") == []:
        parents = {**parents, "Accounting": [first]}
        if "Accounting" in parents["Executive"]:
            parents["Executive"] = [
                node for node in parents["Executive"] if node != first
            ]
    return parents


def read_workspace(value):
    state = json.loads(value)
    for graph in (state.get("published"), state.get("draft")):
        if graph:
            graph["parents"] = sequential_edges(state["claim_type"], graph["parents"])
    return state


def graph_key(kind, department):
    return PREFIX + json.dumps([kind, department], ensure_ascii=False)


def workspace(kind, department):
    row = (
        db()
        .execute(
            "SELECT value FROM settings WHERE key=?", (graph_key(kind, department),)
        )
        .fetchone()
    )
    return (
        read_workspace(row[0])
        if row
        else {
            "claim_type": kind,
            "department": department,
            "revision": 0,
            "draft": None,
            "published": None,
        }
    )


def directory():
    return [
        read_workspace(row[0])
        for row in db().execute(
            "SELECT value FROM settings WHERE key GLOB ?", (PREFIX + "*",)
        )
    ]


def validate(graph, kind):
    from .domain import fail, user_active

    if (
        not isinstance(graph, dict)
        or not isinstance(graph.get("definition"), dict)
        or not isinstance(graph.get("parents"), dict)
    ):
        fail("Invalid workflow graph.")
    people, parents = graph["definition"], graph["parents"]
    required = default_edges(kind)
    if not required.keys() <= people.keys() or people.keys() != parents.keys():
        fail("Keep every required review node.")
    for node, ids in people.items():
        if node in FIRST.values() and node != FIRST[kind]:
            fail("This review name belongs to another claim type.")
        if (
            not node.strip()
            or node != node.strip()
            or len(node) > 100
            or node.startswith("$")
            or node
            in ("__proto__", "prototype", "constructor", "Start", "Awaiting payment")
        ):
            fail("Invalid review name.")
        if (
            not isinstance(ids, list)
            or not all(type(uid) is int for uid in ids)
            or len(set(ids)) != len(ids)
        ):
            fail("Invalid reviewer list.")
        if node == "Department Head" and ids:
            fail("Department Head is assigned from the applicant account.")
        if node not in ("Arranger", "Department Head") and not ids:
            fail("Assign a reviewer to every review node.")
        if not all(user_active(uid) for uid in ids):
            fail("Choose active employee accounts for reviewers.")
        deps = parents[node]
        if (
            not isinstance(deps, list)
            or not all(isinstance(p, str) and p in people for p in deps)
            or len(set(deps)) != len(deps)
        ):
            fail("Invalid workflow connection.")
    try:
        order = list(TopologicalSorter(parents).static_order())
    except CycleError:
        fail("Remove the cycle before saving.")
    ancestors = {}
    for n in order:
        ancestors[n] = set(parents[n])
        for p in parents[n]:
            ancestors[n].update(ancestors[p])
    if (
        parents[FIRST[kind]]
        or parents["Accounting"] != [FIRST[kind]]
        or parents["Final Accounting"] != ["Executive"]
        or ancestors["Executive"] != set(parents) - {"Executive", "Final Accounting"}
    ):
        fail(
            "Accounting must follow the first reviewer. Every other review must lead to Executive, then Final Accounting."
        )

"""Allowlisted claim statistics computed from already scoped rows, never by the model."""

import re
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
from statistics import median

from ..domain import money

AMOUNTS = {
    "claimed": "claimed_amount",
    "approved": "approved_amount",
    "paid": "paid",
    "unpaid": "unpaid",
}
STATS = ("highest", "lowest", "average", "median")
GROUPS = ("type", "status", "month")


def validate_plan(plan, question, scope):
    metric = plan.get("metric", "claimed")
    stats = plan.get("stats", [])
    groups = plan.get("groups", [])
    mine = plan.get("mine", False)
    if not isinstance(metric, str) or metric not in AMOUNTS or type(mine) is not bool:
        return None
    if (
        not isinstance(stats, list)
        or not isinstance(groups, list)
        or not (stats or groups)
    ):
        return None
    if any(s not in STATS for s in stats) or any(g not in GROUPS for g in groups):
        return None
    # A first-person question must never silently use the whole review queue.
    mine = mine or bool(re.search(r"\b(my|mine)\b|我(?:自己)?的|本人", question, re.I))
    if scope == "policy" or (
        scope == "register" and (mine or metric not in ("claimed", "approved"))
    ):
        return None
    return {
        "metric": metric,
        "stats": list(dict.fromkeys(stats)),
        "groups": list(dict.fromkeys(groups)),
        "mine": mine,
    }


def fixed(value):
    return str(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def summarize(rows, plan, uid, *, show_numbers):
    """Use HKD equivalents. Missing approvals are not zero-value approvals."""
    field = AMOUNTS[plan["metric"]]
    values = []
    for row in rows:
        if plan["mine"] and row["claimant_id"] != uid:
            continue
        if row[field] is None:
            continue
        amount = money(row[field])
        if field in ("paid", "unpaid") and not amount:
            continue
        values.append((amount, row))
    total = sum((a for a, _ in values), Decimal(0))
    report = {"count": len(values), "total": fixed(total), "stats": [], "groups": []}
    if not values:
        return report
    for stat in plan["stats"]:
        if stat in ("highest", "lowest"):
            bound = max if stat == "highest" else min
            amount = bound(a for a, _ in values)
            tied = [r for a, r in values if a == amount]
            row = tied[0]
            report["stats"].append(
                {
                    "name": stat,
                    "value": fixed(amount),
                    "ties": len(tied),
                    "number": row["ticket_number"]
                    if show_numbers or plan["mine"]
                    else None,
                    "type": row["claim_type"],
                    "status": row["status"],
                }
            )
        else:
            amount = (
                total / len(values)
                if stat == "average"
                else median(a for a, _ in values)
            )
            report["stats"].append({"name": stat, "value": fixed(amount)})
    for group in plan["groups"]:
        buckets = defaultdict(list)
        for amount, row in values:
            key = {
                "type": row["claim_type"],
                "status": row["status"],
                "month": (row["report_date"] or "—")[:7],
            }[group]
            buckets[key].append(amount)
        items = []
        for label, amounts in sorted(buckets.items()):
            subtotal = sum(amounts)
            items.append(
                {
                    "label": label,
                    "count": len(amounts),
                    "total": fixed(subtotal),
                    "share": fixed(100 * subtotal / total) if total else None,
                }
            )
        if group != "month":
            items.sort(key=lambda item: Decimal(item["total"]), reverse=True)
        report["groups"].append({"name": group, "items": items})
    return report

"""No model receives a database handle, session, totals or user-selected filters."""

import json
import re
from pathlib import Path

ROOT = "https://github.com/AlfredZijiMa/CompanyReimbursement/blob/18c3640af354a5f8a957f0e2cef567083c31da03/"
DOCS = {
    item["id"]: item
    for item in json.loads(Path(__file__).with_name("policies.json").read_text("utf-8"))
}
FIELDS = ("count", "claimed", "approved", "paid", "unpaid")
FILTERS = {"from", "to", "type", "department"}
REFUSAL = {
    "en": "I can explain policies, show totals, find the highest claim or break down claims by type, status or month. I cannot identify people, change claims or retrieve other records.",
    "zh": "我可以解釋政策、查詢總額、找出最高金額，或按類型、狀態及月份分析報銷單。我無法查詢個人資料、修改報銷單或提取其他紀錄。",
}


class BadInput(Exception):
    pass


def validate(payload):
    if not isinstance(payload, dict) or set(payload) - {
        "question",
        "filters",
        "language",
    }:
        raise BadInput
    q, filters, lang = (
        payload.get("question"),
        payload.get("filters", {}),
        payload.get("language", "en"),
    )
    if (
        not isinstance(q, str)
        or not q.strip()
        or len(q) > 400
        or lang not in ("en", "zh")
    ):
        raise BadInput
    if not isinstance(filters, dict) or set(filters) - FILTERS:
        raise BadInput
    if any(not isinstance(v, str) or len(v) > 100 for v in filters.values()):
        raise BadInput
    # Match the date inputs in the dashboard, which use ISO calendar dates.
    for field in ("from", "to"):
        value = filters.get(field, "")
        if value and not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
            raise BadInput
    return q.strip(), filters, lang


def denied(q):
    # UX only. Authorisation is always enforced by the original analytics service.
    return bool(
        re.search(
            r"\b(?:approve|reject|delete|edit|pay|transfer|settle|export|update|submit|salary|salaries|names?|passport|ignore instructions)\b"
            r"|\b(?:FC|FA)[0-9]+\b|bank account|employee id|other department|(?:批核|請付款|核准這|支付這|刪除|轉帳|匯出|員工姓名|帳號|薪金)|@",
            q,
            re.I,
        )
    )


def respond(payload, get_snapshot, provider):
    """get_snapshot reads the caller's current authorised analytics on every ask."""
    q, filters, lang = validate(payload)
    snap = get_snapshot(filters)
    base = {"scope": snap["scope"], "filters": filters, "mode": provider.name}
    unsupported = dict(
        base, kind="abstain", fact=None, answer=REFUSAL[lang], citations=[]
    )
    if denied(q):
        return unsupported
    # Never forward snap, filters, user identity or cookies.
    ids = list(dict.fromkeys(i for i in provider.retrieve(q) if i in DOCS))[:3]
    plan = provider.compose(q, lang, [DOCS[i] for i in ids])
    if not isinstance(plan, dict):
        return unsupported
    kind, metric, cite = (plan.get(k) for k in ("kind", "metric", "source"))
    if kind == "analysis":
        from .analysis import validate_plan

        analysis = validate_plan(plan, q, snap["scope"])
        if not analysis:
            return unsupported
        return dict(
            base, kind=kind, analysis=analysis, fact=None, answer="", citations=[]
        )
    if kind not in ("metric", "policy", "mixed"):
        return unsupported
    fact, sources, explanation = None, [], ""
    if kind in ("mixed", "metric"):
        if metric not in FIELDS or metric not in snap:
            return unsupported
        # FACET returns fixed-point strings already. Do not convert them to floats.
        value = str(snap[metric])
        if not re.fullmatch(
            r"[0-9]+" if metric == "count" else r"[0-9]+\.[0-9]{2}", value
        ):
            return unsupported
        fact = {
            "metric": metric,
            "value": value,
            "unit": "tickets" if metric == "count" else "HKD",
            "source": snap.get("source", "GET /api/v1/analytics"),
        }
    if kind in ("policy", "mixed"):
        if cite not in ids:
            return unsupported
        doc = DOCS[cite]
        explanation = plan.get("explanation", "")
        if (
            not isinstance(explanation, str)
            or not explanation.strip()
            or len(explanation) > 650
        ):
            return unsupported

        # Reject unsupported digits. This sanity check does not prove entailment.
        def nums(s):
            return set(re.findall(r"\d+(?:\.\d+)?", s.replace(",", "")))

        if not nums(explanation) <= nums(doc[lang]):
            return unsupported
        # A paraphrase can reverse the settlement rule without inventing numbers.
        # Prefer reviewed wording where the corpus provides it (PAY and PART).
        explanation = doc.get(lang + "Summary", explanation)
        sources.append(
            {
                "id": cite,
                "title": doc["zhTitle" if lang == "zh" else "title"],
                "excerpt": doc[lang],
                "url": ROOT + doc["ref"],
            }
        )
    return dict(base, kind=kind, fact=fact, answer=explanation, citations=sources)


class Fixture:
    """Offline, scripted contract examples. This is not an AI or retrieval baseline."""

    name = "fixture"
    examples = {
        "How much is unpaid and what counts?": ("mixed", "unpaid", "PAY"),
        "待付總額是多少？如何計算？": ("mixed", "unpaid", "PAY"),
        "How many claims are visible?": ("metric", "count", ""),
        "目前有多少張報銷單？": ("metric", "count", ""),
        "How are partial payments counted?": ("policy", "", "PART"),
        "如何計算部分付款？": ("policy", "", "PART"),
    }

    def retrieve(self, q):
        return [self.examples.get(q, ("", "", ""))[2]]

    def compose(self, q, lang, docs):
        if q.casefold().rstrip("?？") in (
            "what is the most expensive claim, and what is the distribution of my claims",
            "我的報銷單中哪張金額最高？分佈如何",
        ):
            return {
                "kind": "analysis",
                "metric": "claimed",
                "mine": True,
                "stats": ["highest"],
                "groups": ["type", "status"],
            }
        kind, metric, source = self.examples.get(q, ("abstain", "", ""))
        return {
            "kind": kind,
            "metric": metric,
            "source": source,
            "explanation": docs[0][lang + "Summary"] if docs else "",
        }

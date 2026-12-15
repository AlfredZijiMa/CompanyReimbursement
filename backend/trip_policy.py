"""Sample FACET travel policy. Monetary inputs are normalized first."""

import re
from collections import defaultdict
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from .domain import fail

VERSION = "FACET demo travel policy v1"
DAILY = {
    "USA": ("USD", 95),
    "Sharjah": ("AED", 230),
    "Italy": ("EUR", 75),
    "Japan": ("JPY", 8000),
    "Taiwan": ("TWD", 950),
    "Thailand": ("THB", 800),
}
CITIES = set(
    "北京 上海 廣州 深圳 杭州 南京 蘇州 寧波 廈門 青島 天津 重慶 成都 武漢 西安 長沙 東莞 佛山 珠海 中山".split()
)
MEALS = ["breakfast", "lunch", "dinner"]
HK_MEALS = {"flight": (55, 85, 95), "rail": (45, 60, 75)}
CATEGORIES = {
    "meal",
    "hotel",
    "airfare",
    "rail",
    "transit",
    "taxi",
    "transfer",
    "parking",
    "toll",
    "transport",
    "fuel",
    "supplies",
    "visa",
    "entertainment",
    "personal",
    "other",
    "car",
}
FIELDS = (
    "category destination city room meal context direction receipt_time journey_time journey_date "
    "diners count shared provided overlap exception notes business_km total_km rail_class nights"
).split()


def assess(lines, raw_lines, submitting=False):
    groups = defaultdict(set)
    uncertain_meals = set()
    for line, raw in zip(lines, raw_lines):
        source = raw.get("trip", {})
        if not isinstance(source, dict):
            fail("Invalid travel expense.")
        trip = {}
        for field in FIELDS:
            value = source.get(field, "")
            if not isinstance(value, str) or len(value) > 500:
                fail("Invalid travel expense field.")
            trip[field] = value.strip()
        if any(
            trip[k] not in ("", "yes")
            for k in ("exception", "shared", "overlap", "provided")
        ):
            fail("Invalid travel policy selection.")
        if trip["count"] and not re.fullmatch(r"[1-9][0-9]{0,3}", trip["count"]):
            fail("Enter the number of diners as a positive whole number.")
        if trip["category"] and trip["category"] not in CATEGORIES:
            fail("Invalid travel expense category.")
        if trip["category"] == "transport" and source.get("travel_mode"):
            mode = source["travel_mode"]
            if mode not in ("driving", "high_speed_rail", "air", "train", "other"):
                fail("Invalid travel mode.")
            trip["travel_mode"] = mode
        if trip["nights"] and not re.fullmatch(r"[1-9][0-9]{0,3}", trip["nights"]):
            fail("Enter a positive whole number of nights (up to 9999).")
        line["trip"] = trip
        if submitting and trip["category"] in ("hotel", "meal"):
            hk_day = trip["category"] == "meal" and trip["context"] in HK_MEALS
            if not hk_day and trip["destination"] not in {*DAILY, "Other", "Mainland"}:
                fail("Select the expense location.")
            if not hk_day and trip["destination"] == "Mainland" and not trip["city"]:
                fail("Select the Mainland city.")
            if trip["category"] == "meal" and trip["meal"] not in MEALS:
                fail("Select breakfast, lunch or dinner.")
            if (
                trip["category"] == "meal"
                and trip["shared"]
                and int(trip["count"] or "1") < 2
            ):
                fail("Enter the number of diners for the shared meal.")
        if trip["category"] == "meal":
            slot = (line["date"], trip["meal"])
            if trip["shared"] or trip["overlap"] or trip["count"] not in ("", "1"):
                uncertain_meals.add(slot)
            groups[(*slot, trip["diners"].casefold())].add(
                (trip["destination"], trip["city"], trip["context"])
            )

    used = defaultdict(Decimal)
    for line in lines:
        trip = line["trip"]
        cat, dest, city = (trip[k] for k in ("category", "destination", "city"))
        result = {"version": VERSION, "eligible": None, "reason": "review"}
        line["assessment"] = result
        actual = Decimal(line["amount"])
        if not cat:
            continue
        if cat not in ("meal", "hotel"):
            result.update(eligible=str(actual), reason="actual")
            continue
        mainland = dest == "Mainland"
        pending = False
        if cat == "hotel":
            if not dest or (mainland and not city):
                continue
            if not mainland:
                result.update(eligible=str(actual), reason="actual")
                continue
            currency, limit = "CNY", Decimal(280 if city in CITIES else 220)
            nights = int(trip["nights"] or "1")
            if not line["date"]:
                continue
            start = date.fromisoformat(line["date"]).toordinal()
            keys = [
                ("room", start + i, city, trip["room"].casefold())
                for i in range(nights)
            ]
        else:
            meal, context = trip["meal"], trip["context"]
            if meal not in MEALS:
                continue
            index = MEALS.index(meal)
            if context in HK_MEALS:
                currency, limit = "HKD", Decimal(HK_MEALS[context][index])
            elif context in ("local", "travel") and (
                dest in DAILY or (mainland and city)
            ):
                currency, daily = (
                    ("CNY", 130 if city in CITIES else 110) if mainland else DAILY[dest]
                )
                limit = (
                    Decimal(daily)
                    * (Decimal(".2"), Decimal(".3"), Decimal(".5"))[index]
                )
            else:
                continue
            slot = (line["date"], meal)
            diner_slot = (*slot, trip["diners"].casefold())
            pending = slot in uncertain_meals or len(groups[diner_slot]) > 1
            keys = [("meal", *diner_slot, currency)]
        result.update(cap=str(limit * len(keys)), currency=currency)
        if currency != "HKD" and line["currency"] != currency:
            continue
        original = actual if currency == "HKD" else Decimal(line["original_amount"])
        if pending:
            # Accounting allocates ambiguous receipts. Preserve the known group ceiling.
            if trip["count"] and int(trip["count"]) > 1:
                limit *= int(trip["count"])
                result["cap"] = str(limit)
            if trip["shared"] and int(trip["count"] or "1") == 1:
                continue  # Group size unknown.
        remaining = original
        for key in keys:
            allowed = min(remaining, max(Decimal(0), limit - used[key]))
            used[key] += allowed
            remaining -= allowed
            if remaining == 0:
                break
        rate = Decimal(1) if currency == "HKD" else Decimal(line["rate"])
        ceiling = str(
            ((original - remaining) * rate).quantize(
                Decimal(".01"), rounding=ROUND_HALF_UP
            )
        )
        result["ceiling"] = ceiling
        if not pending:
            result.update(eligible=ceiling, reason="cap")

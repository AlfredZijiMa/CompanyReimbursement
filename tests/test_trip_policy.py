import pytest
from samples import decide, draft, get, post, submit

from backend.domain import normalize_lines, trip_review_total
from backend.trip_policy import assess


def meal(**fields):
    return {
        "category": "meal",
        "destination": "Japan",
        "context": "local",
        "meal": "lunch",
        "diners": "Test diner",
        **fields,
    }


def calculate(trip, currency="JPY", original="2800", rate=".05", count=1):
    raw = [
        dict(
            id=str(i),
            date="2026-12-02",
            description="Test",
            currency=currency,
            original_amount=original,
            rate=rate,
            rate_reference="fixture",
            amount=original,
            trip=trip,
        )
        for i in range(count)
    ]
    lines, _ = normalize_lines(raw, True)
    assess(lines, raw)
    return [line["assessment"]["eligible"] for line in lines]


def test_combines_receipts_and_preserves_receipt_value():
    assert calculate(meal(), count=2) == ["120.00", "0.00"]
    assert calculate(meal(provided="yes")) == ["120.00"]
    assert calculate(meal(shared="yes")) == [None]
    assert calculate(meal(count="2")) == [None]
    assert calculate(meal(overlap="yes")) == [None]
    assert calculate(meal(destination="Other")) == [None]
    assert calculate(
        meal(context="travel", journey_date="2026-12-02", journey_time="21:01")
    ) == ["120.00"]


@pytest.mark.parametrize(
    "context,clock,expected",
    [
        ("rail", "14:00", "60.00"),
        ("rail", "14:01", "60.00"),
        ("flight", "15:00", "85.00"),
    ],
)
def test_travel_day(context, clock, expected):
    assert calculate(
        meal(
            context=context,
            destination="Mainland" if context == "rail" else "Japan",
            city="深圳",
            receipt_time=clock,
            journey_time="16:00",
            direction="departure",
            journey_date="2026-12-02",
        ),
        "HKD",
        "99",
    ) == [expected]


def test_business_mileage_and_nonstandard_rail():
    assert calculate(
        {"category": "fuel", "business_km": "35.5", "total_km": "100"}, "HKD", "120"
    ) == ["120.00"]
    assert calculate(
        {"category": "fuel", "business_km": "35", "total_km": "0"}, "HKD", "120"
    ) == ["120.00"]
    assert calculate({"category": "rail", "rail_class": "other"}, "HKD", "120") == [
        "120.00"
    ]


def test_transport_modes_are_optional_and_survive_submission_without_files(system):
    _, clients = system
    employee = clients["employee"]
    ticket = post(employee, "/tickets", {}).json
    path = f"/tickets/{ticket['id']}"
    modes = ["driving", "high_speed_rail", "air", "train", "other", ""]
    lines = [
        dict(
            id=str(i),
            date="2026-12-10",
            description="Travel",
            currency="HKD",
            amount="12.00",
            trip={"category": "transport", "travel_mode": mode},
        )
        for i, mode in enumerate(modes)
    ]
    saved = post(
        employee,
        path,
        dict(
            revision=ticket["revision"],
            company_id=1,
            claim_type="Trip / Car",
            lines=lines,
        ),
    )
    assert saved.status_code == 200, saved.json
    submitted = submit(employee, saved.json)
    assert not submitted["attachments"]
    assert decide(clients["hr"], submitted, "HR").status_code == 200
    reviewed = get(clients["accountant"], ticket["id"])
    assert [line["trip"].get("travel_mode", "") for line in reviewed["lines"]] == modes
    assert all(line["assessment"]["eligible"] == "12.00" for line in reviewed["lines"])


def test_arrival_window_and_ticket_wide_meal_overlap():
    trip = meal(
        context="flight",
        direction="arrival",
        journey_time="12:00",
        receipt_time="12:30",
        journey_date="2026-12-02",
    )
    assert calculate(trip, "HKD", "99") == ["85.00"]
    raw = [
        dict(
            id=str(i),
            date="2026-12-02",
            amount="99",
            currency="HKD",
            description="Test",
            trip=t,
        )
        for i, t in enumerate((trip, meal()))
    ]
    lines, _ = normalize_lines(raw, True)
    assess(lines, raw)
    assert all(line["assessment"]["eligible"] is None for line in lines)


@pytest.mark.parametrize("city,cap", [("上海", "280.00"), ("Other", "220.00")])
def test_mainland_room_night(city, cap):
    assert calculate(
        {"category": "hotel", "destination": "Mainland", "city": city},
        "CNY",
        "320",
        "1",
        2,
    ) == [cap, "0.00"]


@pytest.mark.parametrize("shared,expected", [("", "120.00"), ("yes", None)])
def test_claim_preview_submission_and_payment(system, shared, expected):
    _, clients = system
    c = clients["employee"]
    t = draft(c, kind="Trip / Car")
    path = f"/tickets/{t['id']}"
    line = {
        **t["lines"][0],
        "trip": meal(shared=shared, count="2" if shared else "1"),
        "original_amount": "2800",
        "rate": ".05",
        "rate_file_id": t["attachments"][0]["id"],
        "rate_reference": "fixture",
        "currency": "JPY",
        "assessment": {"eligible": "99999"},
    }
    assert (
        post(clients["outsider"], path + "/trip-preview", {"lines": [line]}).status_code
        == 404
    )
    preview = post(c, path + "/trip-preview", {"lines": [line]})
    assert preview.json["lines"][0]["assessment"]["eligible"] == expected
    assert get(c, t["id"])["revision"] == t["revision"]
    saved = post(
        c,
        path,
        {**{k: t[k] for k in ("revision", "claim_type", "title")}, "lines": [line]},
    ).json
    t = submit(c, saved)
    assert t["claimed_amount"] == "140.00"
    assert t["lines"][0]["assessment"] == preview.json["lines"][0]["assessment"]
    for actor, node in [
        ("hr", "HR"),
        ("accountant", "Accounting"),
        ("executive", "Executive"),
    ]:
        assert decide(clients[actor], t, node).status_code == 200
    accountant = clients["accountant"]
    if not shared:
        latest = get(c, t["id"])
        assert (
            post(
                accountant,
                path + "/adjust",
                {
                    "revision": latest["revision"],
                    "amount": "120.01",
                    "reason": "Above cap",
                    "reconfirmed": True,
                },
            ).status_code
            == 422
        )
    if shared:
        latest = get(c, t["id"])
        assert (
            post(
                accountant,
                path + "/adjust",
                {
                    "revision": latest["revision"],
                    "amount": "100",
                    "reason": "Reviewed synthetic split",
                    "reconfirmed": True,
                },
            ).status_code
            == 200
        )
    final = decide(accountant, t, "Final Accounting", "ready")
    assert final.status_code == 200
    assert final.json["approved_amount"] == (expected or "100.00")


@pytest.mark.parametrize("action", ["ready", "return"])
def test_final_accounting_shared_breakfast_without_adjustment(system, action):
    _, clients = system
    employee = clients["employee"]
    ticket = draft(employee, kind="Trip / Car")
    lines = [
        {**ticket["lines"][0], "id": str(index), "amount": amount, "trip": trip}
        for index, (amount, trip) in enumerate(
            [
                ("18.40", {"category": "transport"}),
                ("9.60", {"category": "transport"}),
                (
                    "133.00",
                    meal(context="flight", meal="breakfast", count="3", shared="yes"),
                ),
                ("581.00", {"category": "transport"}),
            ]
        )
    ]
    saved = post(
        employee,
        f"/tickets/{ticket['id']}",
        {**{k: ticket[k] for k in ("revision", "claim_type", "title")}, "lines": lines},
    )
    assert saved.status_code == 200
    ticket = submit(employee, saved.json)
    assert ticket["claimed_amount"] == "742.00"
    assert ticket["lines"][2]["assessment"]["eligible"] is None
    for actor, node in [
        ("hr", "HR"),
        ("accountant", "Accounting"),
        ("executive", "Executive"),
    ]:
        assert decide(clients[actor], ticket, node).status_code == 200
    result = decide(
        clients["accountant"],
        ticket,
        "Final Accounting",
        action,
        reason="Receipt reviewed",
    )
    assert result.status_code == 200, result.json
    if action == "ready":
        assert result.json["status"] == "Awaiting payment"
        assert result.json["approved_amount"] == "742.00"
    else:
        assert result.json["status"] == "Returned"
        assert result.json["approved_amount"] is None


def test_numeric_only_hk_breakfast_without_itinerary():
    assert calculate(
        {"category": "meal", "context": "flight", "meal": "breakfast"}, "HKD", "68"
    ) == ["55.00"]


def test_confirm_pending_lines_with_and_without_numeric_ceiling():
    raw = [
        {
            "id": "a",
            "date": "2026-12-02",
            "amount": "175",
            "currency": "HKD",
            "description": "Group breakfast",
            "trip": meal(context="flight", meal="breakfast", shared="yes", count="3"),
        },
        {
            "id": "b",
            "date": "2026-12-03",
            "amount": "40",
            "currency": "HKD",
            "description": "Unlisted destination",
            "trip": meal(destination="Other"),
        },
    ]
    lines, _ = normalize_lines(raw, True)
    assess(lines, raw)
    assert all(line["assessment"]["eligible"] is None for line in lines)
    assert str(trip_review_total(lines)) == "205.00"


def test_two_nights_and_multiple_receipts():
    assert calculate(
        {"category": "hotel", "destination": "Mainland", "city": "上海", "nights": "2"},
        "CNY",
        "320",
        "1",
        2,
    ) == ["320.00", "240.00"]

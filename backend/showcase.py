"""Create example histories through the same routes used by the browser."""

from datetime import datetime, timedelta
from io import BytesIO
from zoneinfo import ZoneInfo

from PIL import Image, ImageDraw, ImageFont

API = "/api/v1"


def receipt(number, lines):
    """Render a fresh receipt with matching line amounts and fictional exchange rates."""
    image = Image.new("RGB", (800, 520), "#fffaf2")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, 800, 100), fill="#651124")

    def label(x, y, text, size=23, color="#33252a", anchor="la"):
        draw.text(
            (x, y),
            text,
            font=ImageFont.load_default(size=size),
            fill=color,
            anchor=anchor,
        )

    label(40, 30, "FACET    /    DEMO RECEIPT", 32, "#ffe6b9")
    label(760, 35, f"No. {number:04d}", 25, "#ffe6b9", "ra")
    label(40, 137, lines[0]["merchant"], 30)
    label(760, 143, lines[0]["date"], 22, anchor="ra")
    draw.line((40, 195, 760, 195), "#b18044", 2)
    for index, line in enumerate(lines):
        y = 225 + index * 70
        label(40, y, line["description"])
        amount = line.get("original_amount", line.get("amount"))
        label(760, y, f"{line['currency']}  {amount}", 23, anchor="ra")
        if "rate" in line:
            label(
                40,
                y + 30,
                f"Sample rate   1 {line['currency']} = HKD {line['rate']}",
                18,
            )
    draw.line((40, 400, 760, 400), "#b18044", 2)
    label(40, 440, "Fictional data   /   No payment or tax value", 22, "#901729")
    content = BytesIO()
    image.save(content, format="PNG")
    content.seek(0)
    return content


class DemoSessions:
    def __init__(self, app, ids, password, admin_password):
        self.ids = ids
        self.clients = {}
        self.tokens = {}
        for actor in ids:
            client = self.clients[actor] = app.test_client()
            self.tokens[actor] = client.get(API + "/auth/csrf").json["token"]
            result = self.post(
                actor,
                "/auth/login",
                username="demo_" + actor,
                password=admin_password if actor == "admin" else password,
            )
            self.tokens[actor] = result["token"]

    def post(self, actor, path, *, form=None, **payload):
        options = {"data": form} if form else {"json": payload}
        response = self.clients[actor].post(
            API + path, headers={"X-CSRF-Token": self.tokens[actor]}, **options
        )
        if response.status_code != 200:
            raise RuntimeError(
                f"Demo step failed for {actor} at {path} ({response.status_code}): "
                f"{(response.json or {}).get('error')}"
            )
        return response.json

    def draft(self, actor, kind, company, lines):
        ticket = self.post(actor, "/tickets")
        path = f"/tickets/{ticket['id']}"
        filename = f"sample-{ticket['id']:03d}.png"
        job = self.post(
            actor, path + "/uploads", revision=ticket["revision"], filename=filename
        )
        uploaded = self.post(
            actor,
            path + "/uploads/" + job["id"],
            form={
                "revision": str(ticket["revision"]),
                "file": (receipt(ticket["id"], lines), filename),
            },
        )
        for i, line in enumerate(lines):
            line.update(id=f"line-{i + 1}", receipt_ids=[uploaded["attachment_id"]])
            if line["currency"] != "HKD":
                line["rate_file_id"] = uploaded["attachment_id"]
        current = self.clients[actor].get(API + path).json
        return self.post(
            actor,
            path,
            revision=current["revision"],
            company_id=company,
            claim_type=kind,
            lines=lines,
            arranger_id=self.ids["arranger"] if kind == "Commuting" else None,
        )

    def update(self, actor, ticket, endpoint, **payload):
        return self.post(
            actor,
            f"/tickets/{ticket['id']}/{endpoint}",
            revision=ticket["revision"],
            **payload,
        )

    def review(self, ticket, stop):
        reviewers = {
            "Department Head": "head",
            "Arranger": "arranger",
            "HR": "hr",
            "Accounting": "accounting",
            "Executive": "director",
            "Final Accounting": "accounting",
        }
        while ticket["status"] == "Pending approval":
            task = next(task for task in ticket["tasks"] if task["status"] == "Pending")
            node = task["node"]
            if node == stop:
                return ticket
            if stop == "Returned":
                return self.update(
                    reviewers[node],
                    ticket,
                    "decision",
                    task_id=task["id"],
                    action="return",
                    fields=["lines"],
                    reason_category="other",
                    reason="Please add the project name to the expense description.",
                )
            ticket = self.update(
                reviewers[node],
                ticket,
                "decision",
                task_id=task["id"],
                action="ready" if node == "Final Accounting" else "approve",
            )
        return ticket


def create_examples(api):
    today = datetime.now(ZoneInfo("Asia/Hong_Kong")).date()

    def example(
        stage,
        merchant,
        description,
        amount,
        *,
        kind="Others",
        company=1,
        actor="requester",
        trip=None,
        extra=None,
    ):
        def expense(title, value):
            return {
                "date": (today - timedelta(days=2)).isoformat(),
                "merchant": merchant,
                "description": title,
                "amount": value,
                "currency": "HKD",
            }

        lines = [expense(description, amount)]
        if trip:
            lines[0]["trip"] = trip
        if extra:
            lines.append(extra)
        ticket = api.draft(actor, kind, company, lines)
        if stage == "Draft":
            return
        submitted = api.update(actor, ticket, "submit")
        ticket = api.review(submitted, stage)
        operator = "cashier" if ticket["payout_role"] == "PAYOUT_LOW" else "treasury"
        if stage == "Payment in progress":
            signed = api.update(
                "accounting",
                ticket,
                "signature",
                verified=True,
                reference="DEMO-SIGN",
                date=today.isoformat(),
            )
            api.update(
                operator,
                signed,
                "payment",
                amount=signed["approved_amount"],
                method="Bank transfer",
                date=today.isoformat(),
                reference="DEMO-TRANSFER",
            )
        elif stage in ("Paid", "Archived"):
            paid = api.update(operator, ticket, "collection", signed_and_collected=True)
            if stage == "Archived":
                api.update(actor, paid, "archive")

    example("Archived", "Inkstone Demo", "Sample catalogues", "345.00")
    example("Paid", "Studio Paper Demo", "Sketch pads", "126.40")
    example(
        "Payment in progress",
        "Arc Exhibits Demo",
        "Showcase hire",
        "2180.00",
        company=2,
    )
    example(
        "Awaiting payment",
        "Studio Paper Demo",
        "Sample cards",
        "182.00",
        extra={
            "date": (today - timedelta(days=2)).isoformat(),
            "merchant": "Studio Paper Demo",
            "description": "Imported swatches",
            "currency": "USD",
            "original_amount": "22.50",
            "rate": "7.80",
            "payout_currency": "USD",
        },
    )
    example(
        "Awaiting payment",
        "Arc Exhibits Demo",
        "Display lighting",
        "1400.00",
        actor="studio",
        company=2,
    )
    example(
        "Final Accounting",
        "Demo Rail",
        "Station lunch",
        "88.00",
        kind="Trip / Car",
        trip={
            "category": "meal",
            "context": "rail",
            "meal": "lunch",
            "receipt_time": "12:30",
        },
    )
    example("Executive", "Inkstone Demo", "Collection launch prints", "780.00")
    example("Accounting", "Demo Shuttle", "Evening shuttle", "95.00", kind="Commuting")
    example(
        "HR",
        "Demo Rail",
        "Trade fair train fare",
        "438.00",
        kind="Trip / Car",
        trip={"category": "transport", "travel_mode": "high_speed_rail"},
    )
    example(
        "Arranger",
        "Demo Shuttle",
        "Workshop shuttle",
        "62.00",
        kind="Commuting",
        company=2,
    )
    example("Department Head", "Arc Exhibits Demo", "Velvet trays", "425.00")
    example("Returned", "Studio Paper Demo", "Printing", "310.00")
    example("Draft", "Studio Paper Demo", "Gift wrapping samples", "86.50")

from samples import draft, submit


def test_review_applicant_matches_partial_name(system):
    _, cs = system
    ticket = submit(cs["employee"], draft(cs["employee"]))
    url = "/api/v1/tickets?view=review&claimant="
    result = cs["head"].get(url + "%20PLOY%20").json
    assert [row["id"] for row in result["tickets"]] == [ticket["id"]]
    assert result["counts"]["Pending approval"] == result["total"] == 1
    assert cs["head"].get(url + "other").json["total"] == 0
    assert cs["outsider"].get(url + "ploy").json["total"] == 0
    assert cs["accountant"].get(url + "other&claimant=yee").json["total"] == 1


def test_claimant_scope_and_department_choices(system):
    app, cs = system
    draft(cs["employee"])
    assert (
        cs["employee"]
        .get("/api/v1/tickets?claimant=employee&claimant=outsider")
        .status_code
        == 403
    )
    assert (
        cs["accountant"]
        .get("/api/v1/tickets?view=all&claimant=employee&claimant=outsider")
        .status_code
        == 200
    )
    assert cs["employee"].get("/api/v1/tickets?search=nonexistent").json[
        "departments"
    ] == ["D"]
    assert cs["outsider"].get("/api/v1/tickets?view=all").json["departments"] == []

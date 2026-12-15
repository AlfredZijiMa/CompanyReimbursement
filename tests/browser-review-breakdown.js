const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  const ticket = {
    id: 2,
    claimant_id: 1,
    claimant: "Applicant",
    department: "Test",
    status: "Pending approval",
    title: "Travel",
    claim_type: "Commuting",
    arranger_id: 3,
    claimed_amount: "175.00",
    revision: 1,
    workflow_revision: 1,
    permissions: { edit: false },
    tasks: [
      {
        id: 1,
        stage: 1,
        status: "Pending",
        assignees: [3],
        assigned_names: ["Reviewer"],
        workflow_revision: 1,
        node: "Arranger",
      },
    ],
    events: [],
    uploads: [],
    payments: [],
    signatures: [],
    batches: [],
    lines: ["87.50", "85.40", "2.10"].map((amount, i) => ({
      id: String(i),
      date: "2026-12-01",
      description: "Fare " + i,
      currency: "HKD",
      amount,
    })),
    attachments: [[0], [1, 2]].map((lines, i) => ({
      id: i + 5,
      filename: "receipt" + i + ".pdf",
      active: 1,
      line_ids: lines.map(String),
      size: 200,
      uploader: "Applicant",
      created_at: "2026-12-01 02:00:00",
    })),
  };
  await page.route("**/api/v1/**", (r) => {
    const path = new URL(r.request().url()).pathname;
    let json = {};
    if (path.endsWith("/me"))
      json = {
        id: 3,
        username: "Reviewer",
        department: "Test",
        roles: [],
        permissions: [],
      };
    if (path.endsWith("/tickets/2")) json = ticket;
    if (path.endsWith("/notifications")) json = { items: [], unread: 0 };
    return r.fulfill({ json });
  });
  await page.goto(testOrigin + "/review?ticket=2");
  await page
    .locator(".reviewer-role dd")
    .getByText("Arranger", { exact: true })
    .waitFor();
  const tables = page.locator(".receipt-breakdown");
  if ((await tables.count()) !== 2) throw Error("Expected two receipt groups");
  for (let i = 0; i < 2; i++) {
    const group = tables.nth(i);
    if (
      (await group.locator("tbody tr").count()) !== i + 1 ||
      (await group.locator("tfoot td").innerText()) !== "HKD 87.50"
    )
      throw Error("Wrong receipt subtotal");
    if (
      !((await group.getByRole("link").getAttribute("href")) || "").includes(
        "/files/" + (5 + i) + "?view=1",
      )
    )
      throw Error("Wrong preview");
  }
  await page.locator(".review-claim-total").getByText("HKD 175.00").waitFor();
  await page.getByRole("button", { name: /Approve.*Arranger/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Cancel" })
    .click();
  await page.setViewportSize({ width: 390, height: 844 });
  if (
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    )
  )
    throw Error("Mobile overflow");
};

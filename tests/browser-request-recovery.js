const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  await page.unrouteAll();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const tickets = new Map();
  let loseResponse = true,
    failDetail = false,
    requests = 0;
  const makeTicket = (id) => ({
    id,
    claimant_id: 1,
    title: "Retry draft " + id,
    claimant: "Synthetic",
    department: "D",
    claim_type: "Others",
    status: "Draft",
    revision: 1,
    workflow_revision: 0,
    claimed_amount: "0.00",
    permissions: { edit: true },
    lines: [],
    attachments: [],
    tasks: [],
    events: [],
    payments: [],
    signatures: [],
    uploads: [],
    batches: [],
  });
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      path = request.url().split("?")[0];
    if (path.endsWith("/me"))
      return route.fulfill({
        json: {
          id: 1,
          username: "Synthetic",
          department: "D",
          roles: ["EMPLOYEE"],
          permissions: [],
        },
      });
    if (path.endsWith("/notifications"))
      return route.fulfill({ json: { items: [], unread: 0 } });
    if (path.endsWith("/csrf"))
      return route.fulfill({ json: { token: "synthetic" } });
    if (path.endsWith("/tickets") && request.method() === "POST") {
      requests++;
      const key = request.headers()["idempotency-key"];
      if (!key) throw new Error("Missing key");
      if (!tickets.has(key)) tickets.set(key, makeTicket(tickets.size + 1));
      if (loseResponse) {
        loseResponse = false;
        return route.abort("failed");
      }
      return route.fulfill({ json: tickets.get(key) });
    }
    if (/\/tickets\/\d+$/.test(path)) {
      if (failDetail)
        return route.fulfill({
          status: 503,
          json: { error: { message: "Detail unavailable" } },
        });
      return route.fulfill({
        json: [...tickets.values()].find((t) => path.endsWith("/" + t.id)),
      });
    }
    return route.fulfill({
      json: {
        tickets: [...tickets.values()],
        total: tickets.size,
        counts: { Draft: tickets.size },
      },
    });
  });
  await page.goto(testOrigin);
  await page.getByRole("button", { name: "+ New ticket", exact: true }).click();
  await page.getByRole("alert").waitFor();
  await page.getByRole("button", { name: "+ New ticket", exact: true }).click();
  await page.locator(".ticket-detail h1").waitFor();
  if (tickets.size !== 1 || requests !== 2)
    throw new Error("Retry created duplicate draft: " + tickets.size);
  await page.getByRole("button", { name: /My reimbursements/ }).click();
  await page.getByRole("button", { name: "+ New ticket", exact: true }).click();
  await page.locator(".ticket-detail h1").waitFor();
  if (tickets.size !== 2) throw new Error("New intent reused old draft");
  await page.getByRole("button", { name: /My reimbursements/ }).click();
  await page.locator(".ticket-table tbody tr").first().waitFor();
  if (
    await page
      .getByRole("button", { name: "Upload files", exact: true })
      .count()
  )
    throw Error("Dashboard upload still visible");
  failDetail = true;
  await page.getByRole("button", { name: /#1 · Retry draft/ }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: "Detail unavailable" })
    .waitFor();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: "Detail unavailable" })
    .waitFor();
  failDetail = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.locator(".ticket-detail h1").waitFor();
  await page.getByRole("button", { name: /My reimbursements/ }).click();
  if (errors.length) throw new Error(errors.join(";"));
  return {
    passed: true,
    drafts: tickets.size,
    createRequests: requests,
    unhandledErrors: errors,
  };
};

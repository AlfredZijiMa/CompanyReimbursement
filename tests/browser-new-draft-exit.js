const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  let ticket,
    deletions = 0,
    saves = 0;
  const button = (name) => page.getByRole("button", { name, exact: true });
  const back = () =>
    page.getByRole("button", { name: /My reimbursements$/ }).click();
  await page.route("**/api/v1/**", (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    let json = {};
    if (path.endsWith("/me"))
      json = {
        id: 1,
        username: "example",
        department: "Test",
        permissions: [],
        roles: [],
      };
    if (path.endsWith("/csrf")) json = { token: "test" };
    if (path.endsWith("/notifications")) json = { items: [], unread: 0 };
    if (path.endsWith("/tickets") && request.method() === "GET")
      json = { tickets: [], total: 0, counts: {}, departments: [] };
    if (path.endsWith("/tickets") && request.method() === "POST") {
      if (request.postDataJSON().provisional)
        throw Error("New ticket created provisionally");
      json = ticket = {
        id: 2,
        claimant_id: 1,
        claimant: "example",
        provisional: false,
        status: "Draft",
        title: "2-example-Others",
        claim_type: "Others",
        company_id: 1,
        company_name: "FACET",
        companies: [
          { id: 1, name: "FACET" },
          { id: 2, name: "FACET Atelier" },
        ],
        department: "Test",
        claimed_amount: "0.00",
        revision: 1,
        permissions: { edit: true },
        tasks: [],
        events: [],
        attachments: [],
        lines: [],
        uploads: [],
        payments: [],
        signatures: [],
        batches: [],
      };
    }
    if (path.endsWith("/tickets/2")) {
      if (request.method() === "POST") {
        ticket = {
          ...ticket,
          ...request.postDataJSON(),
          provisional: false,
          revision: 2,
        };
        saves++;
      }
      json = ticket;
    }
    if (path.endsWith("/delete")) deletions++;
    return route.fulfill({ json });
  });
  await page.goto(testOrigin + "/dashboard");
  await page.getByText("No tickets yet").waitFor();
  if (await button("Create ticket").count())
    throw Error("Duplicate create action");
  await button("+ New ticket").click();
  const title = page.getByRole("heading", { name: "2-example-Others" });
  const type = page.getByLabel("Type", { exact: true });
  await title.waitFor();
  await page.reload();
  await title.waitFor();
  if (saves || deletions) throw Error("Refresh modified the new draft");
  await type.selectOption("Trip / Car");
  await back();
  await button("Keep editing").click();
  await back();
  await page.getByRole("dialog").waitFor();
  await page.mouse.click(4, 4);
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  if ((await type.inputValue()) !== "Trip / Car" || saves || deletions)
    throw Error("Dismissal changed the draft");
  await page.getByRole("link", { name: "Review & approval" }).click();
  await button("Discard").click();
  await page.waitForURL("**/review");
  if (deletions) throw Error("Discarding edits deleted the draft");
  await page.getByRole("link", { name: "My reimbursements" }).click();
  await button("+ New ticket").click();
  await title.waitFor();
  const company = page.getByRole("combobox", { name: /Company/ });
  if ((await company.inputValue()) !== "1")
    throw Error("Expected FACET as the default company");
  if ((await company.boundingBox()).y <= (await title.boundingBox()).y)
    throw Error("Title must appear above Company");
  await company.selectOption({ label: "FACET Atelier" });
  await back();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await page.getByText("No tickets yet").waitFor();
  if (saves !== 1 || deletions !== 0)
    throw Error("Explicitly saved draft was discarded");
  if (ticket.company_id !== 2)
    throw Error("Company choice missing from saved draft");
};

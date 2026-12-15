const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  const ticket = {
    id: 1,
    claimant_id: 1,
    claimant: "Example",
    department: "Test",
    company_id: 1,
    company_name: "FACET",
    companies: [{ id: 1, name: "FACET" }],
    title: "Shared receipt",
    claim_type: "Trip / Car",
    status: "Draft",
    revision: 1,
    permissions: { edit: true },
    tasks: [],
    events: [],
    lines: [],
    uploads: [],
    payments: [],
    signatures: [],
    batches: [],
    attachments: [
      { id: 1, active: true, filename: "receipt.pdf", line_ids: [], size: 100 },
      { id: 2, active: true, filename: "invoice.pdf", line_ids: [], size: 120 },
    ],
  };
  await page.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = path.endsWith("/me")
      ? {
          id: 1,
          username: "Example",
          department: "Test",
          roles: [],
          permissions: [],
        }
      : path.endsWith("/tickets/1")
        ? ticket
        : path.endsWith("/trip-preview")
          ? { lines: [] }
          : path.endsWith("/csrf")
            ? { token: "test" }
            : { items: [], unread: 0 };
    return route.fulfill({ json });
  });
  await page.goto(testOrigin + "/dashboard?ticket=1");
  const add = page.getByRole("button", { name: "+ Add expense" });
  const category = page.getByLabel("Expense category");
  await add.click();
  const progress = page.getByRole("list", { name: "Approval progress" });
  if (
    !(await progress.isVisible()) ||
    (await progress.locator("xpath=ancestor::details").count())
  )
    throw Error("Approval progress must always be visible");
  for (const limit of [
    "Max 50 per ticket",
    "Max 20 per expense · 100 per ticket",
    "Max 10 MB per file",
  ]) {
    if (!(await page.getByText(limit, { exact: true }).isVisible()))
      throw Error("Missing limit: " + limit);
  }
  const merchant = page.locator(".trip-extra summary");
  await merchant.focus();
  await page.keyboard.press("Enter");
  if (!(await merchant.getByText("Hide", { exact: true }).isVisible()))
    throw Error("Missing expanded merchant action");
  await page.keyboard.press("Enter");
  if (!(await merchant.getByText("Show", { exact: true }).isVisible()))
    throw Error("Missing collapsed merchant action");
  const row = page.locator(".expense-card").first();
  await row.click();
  if (!(await row.getByText("Show details").isVisible()))
    throw Error("Missing expand action");
  await row.click();
  if (!(await row.getByText("Hide details").isVisible()))
    throw Error("Missing collapse action");
  const receipt = page.getByRole("checkbox", { name: "receipt.pdf" });
  const invoice = page.getByRole("checkbox", { name: "invoice.pdf" });
  await receipt.check();
  await invoice.check();
  await category.selectOption("meal");
  await page
    .getByLabel("Meal location or Hong Kong travel day")
    .selectOption("Japan");
  await page.getByRole("radio", { name: "Lunch", exact: true }).check();
  await page.getByLabel("Description", { exact: true }).fill("Lunch");
  await page.getByLabel("HKD amount", { exact: true }).fill("100");
  await add.click();
  await category.selectOption("transport");
  await receipt.uncheck();
  await invoice.uncheck();
  await page.getByLabel("Description", { exact: true }).fill("Taxi");
  await page.locator(".expense-card").first().click();
  if (!(await receipt.isChecked()) || !(await invoice.isChecked()))
    throw Error("First expense links changed");
  if (
    (await category.inputValue()) !== "meal" ||
    (await page.getByLabel("Description", { exact: true }).inputValue()) !==
      "Lunch"
  )
    throw Error("First expense lost");
  await category.selectOption("hotel");
  await category.selectOption("meal");
  if (
    (await page
      .getByLabel("Meal location or Hong Kong travel day")
      .inputValue()) !== "Japan" ||
    !(await page.getByRole("radio", { name: "Lunch", exact: true }).isChecked())
  )
    throw Error("Meal details lost after category switch");
  await page.locator(".expense-card").nth(1).click();
  if ((await receipt.isChecked()) || (await invoice.isChecked()))
    throw Error("Second expense links changed");
  if (
    (await category.inputValue()) !== "transport" ||
    (await page.getByLabel("Description", { exact: true }).inputValue()) !==
      "Taxi"
  )
    throw Error("Second expense lost");
};

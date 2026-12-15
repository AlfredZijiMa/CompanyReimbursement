const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  const user = {
    id: 1,
    username: "Tester",
    department: "Demo",
    roles: ["EMPLOYEE"],
    permissions: [],
  };
  const ticket = {
    id: 1,
    company_id: 1,
    companies: [{ id: 1, name: "Demo" }],
    claimant_id: 1,
    title: "Travel",
    claimant: user.username,
    department: "Demo",
    claim_type: "Others",
    status: "Draft",
    revision: 1,
    workflow_revision: 0,
    claimed_amount: "10.00",
    approved_amount: null,
    permissions: { edit: true },
    lines: [
      {
        id: "a",
        date: "2026-12-14",
        description: "Taxi",
        merchant: "",
        currency: "HKD",
        amount: "10.00",
        original_amount: "",
        rate: "",
        rate_reference: "",
      },
    ],
    attachments: [
      {
        id: 5,
        filename: "Bank.pdf",
        active: 1,
        line_ids: [],
        size: 1024,
        mime: "application/pdf",
      },
    ],
    tasks: [],
    events: [],
    payments: [],
    signatures: [],
    uploads: [],
    batches: [],
  };
  await page.unrouteAll();
  await page.route("**/api/v1/**", (route) => {
    const url = route.request().url().split("?")[0];
    if (url.endsWith("/tickets/1") && route.request().method() === "POST") {
      const line = route.request().postDataJSON().lines[0];
      if (
        line.rate_file_id !== 5 ||
        !line.receipt_ids.includes(5) ||
        line.payout_currency !== "USD"
      )
        return route.abort();
      ticket.lines = [{ ...line, amount: "78.04" }];
      ticket.attachments[0].line_ids = ["a"];
      ticket.claimed_amount = "78.04";
    }
    return route.fulfill({
      json: url.endsWith("/csrf")
        ? { token: "test" }
        : url.endsWith("/me")
          ? user
          : url.endsWith("/tickets/1")
            ? ticket
            : { tickets: [ticket], counts: { Draft: 1 }, total: 1 },
    });
  });
  await page.goto(testOrigin + "/dashboard?ticket=1");
  await page
    .locator(".expense-money select")
    .selectOption("USD", { timeout: 4000 });
  await page.locator("#expense-amount").fill("10.005");
  await page.locator(".fx-fields input").first().fill("7.8");
  const output = page.locator(".fx-fields output");
  if (!(await output.innerText()).includes("HKD 78.04"))
    throw Error("Conversion");
  await page.locator(".fx-fields select").first().selectOption("USD");
  if (!(await output.innerText()).includes("USD 10.005")) throw Error("Payout");
  await page
    .getByText(/Select exchange-rate proof for expense/)
    .waitFor({ timeout: 2000 });
  await page.locator(".fx-fields select").last().selectOption("5");
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    if (
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      )
    )
      throw Error("Overflow " + width);
  }
  await page
    .getByRole("button", { name: "Save draft", exact: true })
    .click({ timeout: 2500 });
  await page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll("button")).some(
        (b) => b.textContent.trim() === "Submit" && !b.disabled,
      ),
    null,
    { timeout: 3000 },
  );
  Object.assign(ticket, {
    status: "Awaiting payment",
    claimant_id: 2,
    approved_amount: "148.71",
    permissions: { edit: false, accounting: true, payment: true },
    payouts: { USD: "9.95", HKD: "71.10" },
    remaining_payouts: { USD: "9.95", HKD: "71.10" },
    approved_payouts: [
      { id: "a", amount: "9.95" },
      { id: "b", amount: "71.10" },
    ],
  });
  ticket.lines.push({ ...ticket.lines[0], id: "b", payout_currency: "HKD" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.reload();
  await page
    .getByRole("button", { name: "Accounting correction" })
    .click({ timeout: 3000 });
  const form = page.locator(".action-form");
  if (!(await form.innerText()).includes("148.71"))
    throw Error("Approval total");
  await form.locator("input").first().fill("10");
  if (!(await form.innerText()).includes("149.10"))
    throw Error("Adjusted total");
  await form.getByRole("button", { name: "Close" }).click({ timeout: 2000 });
  await page
    .getByRole("button", { name: "Record payment attempt" })
    .click({ timeout: 3000 });
  const currency = form.locator("select").first();
  await currency.selectOption("USD", { timeout: 2000 });
  if (!(await currency.innerText()).includes("USD 9.95"))
    throw Error("Payment amount");
  Object.assign(ticket, {
    status: "Draft",
    claimant_id: 1,
    permissions: { edit: true },
    approved_amount: null,
    approved_payouts: [],
    claimed_amount: "125.80",
  });
  const original = ticket.lines[0];
  ticket.lines = [
    {
      ...original,
      currency: "CNY",
      payout_currency: "CNY",
      original_amount: "100",
      rate: "1.18",
      amount: "118.00",
    },
    {
      ...original,
      id: "b",
      description: "Ferry",
      currency: "EUR",
      payout_currency: "HKD",
      original_amount: "1",
      rate: "7.8",
      amount: "7.80",
    },
  ];
  await page.reload();
  const cards = page.locator(".expense-card");
  await cards.first().waitFor({ timeout: 3000 });
  if ((await cards.first().getAttribute("aria-expanded")) === "true")
    await cards.first().click();
  const check = async (locator, expected) => {
    const text = (await locator.innerText()).replace(/\s+/g, " ");
    if (!text.includes(expected)) throw Error(expected + " missing in " + text);
  };
  await check(cards.first(), "CNY 100.00");
  await check(cards.last(), "EUR 1.00");
  await check(cards.last(), "HKD 7.80");
  const subtotal = page.locator(".expense-subtotal");
  for (const value of ["CNY 100.00", "HKD 7.80", "HKD 125.80"])
    await check(subtotal, value);
  for (const width of [1920, 1440, 1024, 375]) {
    await page.setViewportSize({ width, height: 1000 });
    if (
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth > innerWidth ||
          [
            ...document.querySelectorAll(
              ".expense-card,.expense-amounts,.expense-subtotal",
            ),
          ].some((e) => e.scrollWidth > e.clientWidth + 1),
      )
    )
      throw Error("Subtotal overflow " + width);
    await page
      .locator(".expense-columns > section")
      .first()
      .screenshot({ path: "artifacts/display-" + width + ".png" });
  }
  await page.getByRole("button", { name: "繁體中文" }).click({ timeout: 2500 });
  await check(subtotal, "折合港幣總額");
  await check(cards.last(), "消費金額");
  await cards.first().click();
  await page.locator(".fx-fields select").first().selectOption("HKD");
  await check(subtotal.locator("strong").first(), "HKD 125.80");
  if ((await subtotal.innerText()).includes("CNY"))
    throw Error("Stale subtotal");
  await page.locator("#expense-amount").fill("200");
  await check(subtotal, "HKD 243.80");
  return "Passed";
};

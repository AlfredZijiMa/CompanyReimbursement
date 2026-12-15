const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page, base = testOrigin) => {
  await page.goto(base);
  await page.getByLabel("Username", { exact: true }).fill("employee");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.FACET_TEST_LOGIN);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.includes("login"));
  await page
    .getByLabel("Password", { exact: true })
    .waitFor({ state: "hidden" });
  const ticketId = await page.evaluate(async () => {
    const { token } = await (await fetch("/api/v1/auth/csrf")).json();
    async function post(path, data) {
      const response = await fetch("/api/v1" + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": token,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify(data),
      });
      if (!response.ok) throw Error(await response.text());
      return response.json();
    }
    const draft = await post("/tickets", {});
    const lines = ["18.40", "9.60", "133.00", "581.00"].map(
      (amount, index) => ({
        id: crypto.randomUUID(),
        amount,
        date: "2026-10-26",
        currency: "HKD",
        merchant: "Test merchant",
        description: index === 2 ? "Shared breakfast" : "Transport " + index,
        trip:
          index === 2
            ? {
                category: "meal",
                meal: "breakfast",
                context: "flight",
                count: "3",
                shared: "yes",
              }
            : { category: "transport" },
      }),
    );
    await post("/tickets/" + draft.id, {
      revision: draft.revision,
      company_id: 1,
      title: "Subtotal regression",
      claim_type: "Trip / Car",
      lines,
    });
    return draft.id;
  });
  await page.goto(base + "/dashboard?ticket=" + ticketId);
  const table = page.getByRole("table", { name: "Expense subtotals" });
  await table
    .getByRole("row", { name: /Claimed subtotal.*HKD 742\.00/ })
    .waitFor();
  await table
    .getByRole("row", { name: /Eligible subtotal before review.*HKD 609\.00/ })
    .waitFor();
  await table
    .getByRole("row", {
      name: /Shared breakfast.*HKD 133\.00.*Pending Accounting review.*HKD 165/,
    })
    .waitFor();
  if (
    !(await table.evaluate(
      (el) =>
        document.querySelector(".expense-list").compareDocumentPosition(el) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ))
  )
    throw Error("Subtotal table must follow expenses");
  await page.goto(base + "/dashboard?ticket=2");
  await page.getByLabel("Expense category").selectOption("meal");
  const location = page.getByLabel("Meal location or Hong Kong travel day");
  await location.selectOption("flight");
  await page.getByRole("radio", { name: "Breakfast", exact: true }).check();
  await page.getByLabel("HKD amount", { exact: true }).fill("68");
  const capped = page
    .locator(".trip-breakdown tfoot tr")
    .filter({ hasText: /Eligible subtotal before review.*55\.00/ });
  await capped.waitFor();
  await page.locator(".trip-breakdown tbody tr").first().waitFor();
  if (await page.locator(".trip-breakdown summary").count())
    throw Error("Policy summary must always be visible");
  if (await page.getByLabel("Hong Kong receipt time").count())
    throw Error("Unexpected timing input");
  await page.getByLabel("Shared meal", { exact: true }).check();
  await page.getByLabel("Number of diners").waitFor();
  await page
    .getByText("Pending Accounting review", { exact: false })
    .first()
    .waitFor();
  await page.getByLabel("Shared meal", { exact: true }).uncheck();
  await capped.waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  if (
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    )
  )
    throw Error("Mobile form overflows");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await page
    .getByRole("button", { name: "Submit", exact: true })
    .waitFor({ state: "hidden" });
  await page.reload();
  await capped.waitFor();
};

const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  const base = testOrigin,
    errors = [];
  const check = (ok, message) => {
    if (!ok) throw new Error(message);
  };
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base);
  await page.getByLabel("Username", { exact: true }).fill("employee");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.FACET_TEST_LOGIN);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.locator("#main-navigation").waitFor();
  for (const [id, number] of [
    [1, "FC000001"],
    [2, "FA000001"],
  ]) {
    await page.goto(base + "/dashboard?ticket=" + id);
    if (id === 2) {
      await page
        .getByRole("combobox", { name: /^Company/ })
        .selectOption({ label: "FACET Atelier" });
      await page
        .getByRole("button", { name: "Save draft", exact: true })
        .click();
    }
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    await page
      .locator(".ticket-detail")
      .getByText("#" + number, { exact: true })
      .waitFor();
  }
  await page.goto(base + "/dashboard");
  const filtered = page.waitForResponse(
    (r) =>
      r.url().includes("/api/v1/tickets?") &&
      new URL(r.url()).searchParams.get("search") === "FA000001",
  );
  await page
    .getByRole("searchbox", { name: "Search", exact: true })
    .fill("FA000001");
  await filtered;
  const row = page.locator("tbody tr").filter({ hasText: "FA000001" });
  await row.waitFor();
  await page.waitForFunction(
    () => document.querySelectorAll("tbody tr").length === 1,
  );
  check(
    (await page.locator("tbody tr").count()) === 1,
    "Search did not isolate numbered ticket",
  );
  await row.getByRole("button").first().click();
  await page
    .locator(".ticket-detail")
    .getByText("#FA000001", { exact: true })
    .waitFor();
  await page.getByRole("button", { name: /My reimbursements/ }).click();
  await page.setViewportSize({ width: 375, height: 812 });
  await row.getByRole("button", { name: /FA000001/ }).waitFor();
  check(errors.length === 0, errors.join(";"));
  return { passed: true, pageErrors: errors };
};

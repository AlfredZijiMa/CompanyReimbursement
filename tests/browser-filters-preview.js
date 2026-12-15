const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  page.setDefaultTimeout(6000);
  const p = page,
    base = testOrigin,
    check = (ok, msg) => {
      if (!ok) throw new Error(msg);
    };
  await p.goto(base);
  await p.getByLabel("Username", { exact: true }).fill("employee");
  await p
    .getByLabel("Password", { exact: true })
    .fill(process.env.FACET_TEST_LOGIN);
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.locator(".account-trigger").waitFor();
  await p.locator("tbody tr").nth(19).waitFor();
  check((await p.locator("tbody tr").count()) === 20, "Default page size");
  await p.getByRole("button", { name: "Next", exact: true }).click();
  await p.waitForURL(/page=2/);
  await p.locator("tbody tr").nth(19).waitFor();
  await p.getByRole("combobox", { name: /Rows per page/ }).selectOption("50");
  await p.locator("tbody tr").nth(49).waitFor();
  check(!p.url().includes("page=2"), "Page size did not reset page");
  await p.locator(".ticket-filter-disclosure summary").click();
  await p.locator(".type-filter-trigger").click();
  await Promise.all([
    p.waitForResponse((r) => r.url().includes("type=Commuting") && r.ok()),
    // The controlled checkbox updates after the router commits the new query.
    p.getByRole("checkbox", { name: "Commuting" }).click(),
  ]);
  await p.getByRole("checkbox", { name: "Commuting", checked: true }).waitFor();
  await p.locator("tbody tr").nth(1).waitFor({ state: "hidden" });
  await p.locator("tbody tr").first().waitFor();
  check((await p.locator("tbody tr").count()) === 1, "Type filter");
  await Promise.all([
    p.waitForResponse(
      (r) => r.url().includes("no-such-synthetic-claim") && r.ok(),
    ),
    p
      .getByRole("searchbox", { name: "Search", exact: true })
      .fill("no-such-synthetic-claim"),
  ]);
  await p.locator("tbody tr").waitFor({ state: "hidden" });
  // Create an independent PDF draft, never alter a submitted record.
  await p.goto(base + "/dashboard");
  const created = p.waitForResponse(
    (r) => r.url().endsWith("/tickets") && r.request().method() === "POST",
  );
  await p.getByRole("button", { name: "+ New ticket", exact: true }).click();
  const t = await (await created).json();
  await p
    .locator(".ticket-detail input[type=file]")
    .setInputFiles("artifacts/synthetic-two-pages.pdf");
  await p
    .getByRole("list", { name: "Supporting files" })
    .getByText("synthetic-two-pages.pdf", { exact: true })
    .waitFor();
  await p.locator(".inline-upload").waitFor({ state: "hidden" });
  const [preview] = await Promise.all([
    p.waitForEvent("popup"),
    p
      .getByRole("link", {
        name: /^Preview in a new tab · synthetic-two-pages\.pdf/,
      })
      .click(),
  ]);
  await preview.locator('.page[data-page-number="2"]').scrollIntoViewIfNeeded();
  await preview.getByText("2 / 2", { exact: true }).waitFor();
  const href = await preview
    .getByRole("link", { name: "Download original", exact: true })
    .getAttribute("href");
  const response = await p.request.get(base + href);
  check(
    response.ok() &&
      response.headers()["content-type"].includes("application/pdf") &&
      response.headers()["content-disposition"].includes("attachment"),
    "PDF original download",
  );
  await preview.close();
  await p.setViewportSize({ width: 375, height: 812 });
  check(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    "PDF mobile overflow",
  );
  return {
    passed: true,
    pagination: true,
    filters: true,
    pdfNavigation: true,
    downloadFallback: true,
    ticketId: t.id,
  };
};

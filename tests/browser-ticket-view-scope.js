const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  await page.unrouteAll();
  const queries = [];
  let accounting = false;
  await page.route("**/api/v1/**", (r) => {
    const url = r.request().url();
    let json = {};
    if (url.endsWith("/auth/me"))
      json = {
        id: 1,
        username: "staff",
        department: "D",
        roles: ["EMPLOYEE"],
        permissions: accounting ? ["ACCOUNTING"] : [],
      };
    else if (url.endsWith("/notifications")) json = { items: [], unread: 0 };
    else if (url.includes("/tickets")) {
      queries.push(url);
      json = { tickets: [], total: 0, counts: {}, departments: [] };
    }
    return r.fulfill({ json });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(testOrigin + "/dashboard");
  await page
    .getByRole("heading", { name: "My reimbursements", exact: true })
    .waitFor();
  if (
    await page
      .getByRole("link", { name: "All reimbursements", exact: true })
      .count()
  )
    throw Error("Normal user sees All");
  if (await page.getByRole("checkbox", { name: /Assigned to me/ }).count())
    throw Error("Duplicate assigned checkbox");
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes("/tickets?") && r.url().includes("view=review"),
    ),
    page.getByRole("link", { name: "Review & approval", exact: true }).click(),
  ]);
  await page
    .getByRole("heading", { name: "Review & approval", exact: true })
    .waitFor();
  if (
    await page
      .getByRole("button", { name: /New ticket|Create ticket|Upload files/ })
      .count()
  )
    throw Error("Creation actions on approvals");
  await page
    .getByRole("heading", { name: "No assigned tasks", exact: true })
    .waitFor();
  await page.screenshot({ path: "artifacts/review-approval-desktop.png" });
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes("/tickets?") && r.url().includes("view=mine"),
    ),
    page.getByRole("link", { name: "My reimbursements", exact: true }).click(),
  ]);
  await page
    .getByRole("button", { name: "+ New ticket", exact: true })
    .waitFor();
  await page.goto(testOrigin + "/dashboard?assigned=1");
  await page.waitForFunction(() => !location.search.includes("assigned"));
  await page
    .getByRole("heading", { name: "My reimbursements", exact: true })
    .waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("button", { name: "Toggle navigation" }).click();
  await page
    .getByRole("link", { name: "Review & approval", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Review & approval", exact: true })
    .waitFor();
  if (
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    )
  )
    throw Error("Overflow");
  return {
    passed: true,
    separateReview: true,
    noCheckbox: true,
    reviewQuery: true,
    noCreateActions: true,
    mineQuery: true,
    legacyFilterRemoved: true,
    mobile: true,
  };
};

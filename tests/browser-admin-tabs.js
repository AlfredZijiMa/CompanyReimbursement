const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  await page.unrouteAll();
  await page.route("**/api/v1/**", (r) =>
    r.fulfill({
      json: r.request().url().endsWith("/auth/me")
        ? {
            id: 8,
            username: "admin",
            department: "Admin",
            roles: ["HR_ADMIN", "ACCOUNTING_ADMIN"],
            permissions: [],
          }
        : {
            users: [
              { id: 1, username: "alice", department: "Sales", active: 1 },
              { id: 2, username: "bob", department: "Sales", active: 0 },
              { id: 3, username: "charlie", department: "IT", active: 1 },
            ],
            policies: [],
            grants: [],
            threshold: "1000",
          },
    }),
  );
  await page.addInitScript(() =>
    localStorage.setItem("sidebarCollapsed", "true"),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(testOrigin + "/admin");
  await page.getByRole("tab", { name: "Accounts", exact: true }).waitFor();
  if (
    (await page.getByRole("tab").count()) !== 2 ||
    (await page.getByRole("tabpanel").count()) !== 1
  )
    throw Error("Tab structure");
  const assertDropdown = async (id) => {
    const trigger = await page
      .locator("#filter-" + id + " > button")
      .boundingBox();
    const menu = await page
      .locator("#filter-" + id + " .filter-popup")
      .boundingBox();
    if (
      !menu ||
      Math.abs(menu.x - trigger.x) > 2 ||
      Math.abs(menu.y - trigger.y - trigger.height) > 6
    )
      throw Error(id + " dropdown misplaced");
  };
  await page
    .locator(".sidebar")
    .getByRole("link", { name: "Administration", exact: true })
    .waitFor();
  if (
    await page
      .getByRole("button", { name: /^(Collapse|Expand) sidebar$/ })
      .count()
  )
    throw Error("Unexpected desktop sidebar toggle");
  await page
    .getByRole("button", { name: /Department All departments/ })
    .click();
  await assertDropdown("department");
  await page.getByRole("searchbox", { name: "Search departments" }).fill("ale");
  await page.getByRole("button", { name: "Sales", exact: true }).click();
  await page.getByRole("button", { name: /Status All statuses/ }).click();
  await assertDropdown("status");
  await page.getByRole("checkbox", { name: "Active", exact: true }).check();
  await page.getByRole("checkbox", { name: "Inactive", exact: true }).check();
  if ((await page.locator("tbody tr").count()) !== 2)
    throw Error("Multiple statuses");
  await page.getByRole("checkbox", { name: "Active", exact: true }).uncheck();
  await page.keyboard.press("Escape");
  await page
    .getByRole("searchbox", { name: "Search accounts" })
    .fill("INACT ale");
  if (
    (await page.locator("tbody tr").count()) !== 1 ||
    !(await page
      .locator("tbody")
      .textContent()
      .then((t) => t.includes("bob")))
  )
    throw Error("Combined filters");
  await page.getByRole("searchbox").fill("alice");
  await page.getByText("No matching accounts.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  if ((await page.locator("tbody tr").count()) !== 3) throw Error("Reset");
  await page.getByRole("tab", { name: "Accounts", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await page
    .getByRole("tabpanel", { name: "Payment settings", exact: true })
    .waitFor();
  await page.keyboard.press("Home");
  await page.getByRole("tabpanel", { name: "Accounts", exact: true }).waitFor();
  await page.screenshot({ path: "artifacts/admin-tabs-desktop.png" });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("button", { name: "Add account", exact: true }).click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  if (
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    )
  )
    throw Error("Mobile overflow");
  await page.screenshot({ path: "artifacts/admin-tabs-mobile.png" });
  return {
    passed: true,
    tabs: true,
    keyboard: true,
    combinedFilters: true,
    emptyReset: true,
    mobile: true,
  };
};

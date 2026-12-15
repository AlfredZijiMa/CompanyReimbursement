const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  await page.unrouteAll();
  let role = "HR_ADMIN";
  const requests = [];
  await page.route("**/api/v1/**", (route) => {
    const path = route.request().url();
    requests.push(path);
    let json = {};
    if (path.endsWith("/auth/me"))
      json = {
        id: 8,
        username: "Functional admin",
        department: "Administration",
        roles: [role],
        permissions: [],
        analytics: false,
      };
    if (path.endsWith("/configuration"))
      json = {
        users: [{ id: 1, username: "reviewer", department: "D", active: 1 }],
        policies: [
          {
            claim_type: "Trip / Car",
            department: "*",
            definition: { HR: [1] },
          },
        ],
        grants: [],
        threshold: "1000",
      };
    return route.fulfill({ json });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(testOrigin + "/dashboard");
  await page.waitForURL("**/admin");
  await page
    .getByRole("heading", { name: "Administration", exact: true })
    .waitFor();
  await page.getByRole("link", { name: "Admin audit log" }).waitFor();
  if ((await page.locator("#main-navigation nav a").count()) !== 3)
    throw Error("Extra admin navigation");
  await page.getByRole("heading", { name: "Accounts", exact: true }).waitFor();
  if (await page.getByRole("tab").count()) throw Error("HR sees finance");
  await page
    .getByRole("link", { name: "Reimbursement workflow management" })
    .click();
  await page.getByRole("heading", { name: "Commuting", exact: true }).waitFor();
  if (
    (await page.locator("main article").count()) !== 3 ||
    (await page.getByRole("button", { name: "Publish draft" }).count())
  )
    throw Error("Expected three workflows");
  await page.getByRole("combobox").selectOption("D");
  await page.getByText("Uses the default route").waitFor();
  await page.getByText("HR — reviewer", { exact: true }).waitFor();
  await page.getByRole("button", { name: "View workflow: Trip / Car" }).click();
  await page
    .getByRole("dialog")
    .getByRole("cell", { name: "reviewer", exact: true })
    .waitFor();
  if ((await page.getByRole("dialog").getByRole("button").count()) !== 1)
    throw Error("HR has workflow editing controls");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.reload();
  await page.getByRole("heading", { name: "Others", exact: true }).waitFor();
  await page.getByRole("link", { name: "Account management" }).click();
  await page.getByRole("button", { name: "Manage account" }).click();
  await page.getByRole("button", { name: "Add permission" }).waitFor();
  await page.keyboard.press("Escape");
  role = "ACCOUNTING_ADMIN";
  await page.reload();
  await page
    .getByRole("tab", { name: "Payment settings", exact: true })
    .waitFor();
  if (
    await page.getByRole("button", { name: "Add account", exact: true }).count()
  )
    throw Error("Accounting can create accounts");
  await page.getByRole("button", { name: "View account" }).click();
  if (await page.getByRole("dialog").locator("form").count())
    throw Error("Accounting has account editing controls");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page
    .getByRole("link", { name: "Reimbursement workflow management" })
    .click();
  await page.getByRole("button", { name: "Edit workflow: Trip / Car" }).click();
  await page.getByRole("button", { name: "Save assignments" }).waitFor();
  if (await page.getByRole("button", { name: /publish/i }).count())
    throw Error("Separate publish control");
  await page.goto(testOrigin + "/all");
  await page.waitForURL("**/admin");
  if (requests.some((x) => /\/tickets|\/notifications|\/analytics/.test(x)))
    throw Error("Operational data requested");
  await page.setViewportSize({ width: 375, height: 812 });
  if (
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    )
  )
    throw Error("Overflow");
  return {
    passed: true,
    adminLanding: true,
    roleSections: true,
    deepLinkBlocked: true,
    noOperationalRequests: true,
  };
};

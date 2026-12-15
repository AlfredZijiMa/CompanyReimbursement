const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  await page.unrouteAll();
  let roles = ["ACCOUNTING_ADMIN"];
  let grants = [];
  const calls = [];
  await page.route("**/api/v1/**", (r) => {
    const path = r.request().url();
    let json = { ok: true, token: "csrf" };
    if (path.endsWith("/auth/me"))
      json = {
        id: 8,
        username: "admin",
        department: "Admin",
        roles,
        permissions: [],
      };
    else if (path.endsWith("/configuration"))
      json = {
        users: [{ id: 1, username: "staff", department: "Sales", active: 1 }],
        policies: [],
        grants,
        threshold: "1000",
      };
    else if (r.request().method() === "POST") {
      let d = r.request().postDataJSON();
      calls.push({ path, data: d });
      if (path.endsWith("/admin/grants")) grants = d.remove ? [] : [d];
    }
    return r.fulfill({ json });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(testOrigin + "/admin");
  await page.getByRole("button", { name: "View account", exact: true }).click();
  const d = page.getByRole("dialog");
  if (await d.getByLabel("Password", { exact: true }).count())
    throw Error("Finance can edit password");
  if (
    await page.getByRole("button", { name: "Add account", exact: true }).count()
  )
    throw Error("Finance can create");
  if (await d.getByRole("button", { name: "Add permission" }).count())
    throw Error("Finance can grant");
  await d.getByRole("button", { name: "Close", exact: true }).click();
  roles = ["HR_ADMIN"];
  await page.reload();
  await page
    .getByRole("button", { name: "Manage account", exact: true })
    .click();
  await d.getByLabel("Password", { exact: true }).waitFor();
  await d
    .getByRole("combobox", { name: "Permission", exact: true })
    .selectOption("SIGNATURE");
  await d
    .getByRole("combobox", { name: "Authorized department", exact: true })
    .selectOption("Sales");
  await d.getByRole("button", { name: "Add permission", exact: true }).click();
  await d.getByRole("button", { name: "Remove", exact: true }).waitFor();
  if (calls[0].data.user_id !== 1 || calls[0].data.department !== "Sales")
    throw Error("Wrong target");
  await page.screenshot({ path: "artifacts/account-permissions-desktop.png" });
  await d.getByRole("button", { name: "Remove", exact: true }).click();
  await d
    .getByText("No operational permissions assigned.", { exact: true })
    .waitFor();
  await page.keyboard.press("Escape");

  roles = ["HR_ADMIN", "ACCOUNTING_ADMIN"];
  await page.reload();
  await page
    .getByRole("button", { name: "Manage account", exact: true })
    .click();
  await d.getByLabel("Password", { exact: true }).waitFor();
  await d
    .getByRole("button", { name: "Add permission", exact: true })
    .waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  if (await d.evaluate((e) => e.scrollWidth > e.clientWidth + 1))
    throw Error("Modal overflow");
  await page.keyboard.press("Escape");
  return {
    passed: true,
    permissionAddRemove: true,
    scope: true,
    hrIsolation: true,
    financeIsolation: true,
    combinedAdmin: true,
    mobile: true,
  };
};

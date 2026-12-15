const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  const rows = [
      { id: 1, username: "employee", department: "Sales", active: 1 },
      {
        id: 8,
        username: "hr.admin",
        department: "Administration",
        active: 1,
        admin_only: true,
      },
    ],
    calls = [];
  await page.route("**/api/v1/**", (route) => {
    const path = route.request().url();
    let json = { ok: true, token: "csrf" };
    if (path.endsWith("/auth/me"))
      json = {
        id: 8,
        username: "hr.admin",
        department: "Administration",
        roles: ["HR_ADMIN"],
        permissions: [],
      };
    else if (path.endsWith("/configuration"))
      json = { users: rows, policies: [], grants: [], threshold: "1000" };
    else if (route.request().method() === "POST") {
      const data = route.request().postDataJSON();
      calls.push({ path, data });
      if (
        path.endsWith("/admin/accounts") &&
        data.id &&
        typeof data.active === "boolean"
      )
        rows.find((u) => u.id === data.id).active = Number(data.active);
    }
    return route.fulfill({ json });
  });
  await page.goto(testOrigin + "/admin");
  await page.getByRole("button", { name: "Add account", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Username", { exact: true }).fill("sample");
  await dialog
    .getByRole("combobox", { name: "Department", exact: true })
    .selectOption({ label: "Sales" });
  await dialog
    .getByRole("combobox", { name: "Department head", exact: true })
    .selectOption("1");
  await dialog.getByLabel("Password", { exact: true }).fill("x");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  if (
    !calls.some(
      (x) => x.data.username === "sample" && x.data.supervisor_id === 1,
    )
  )
    throw Error("Create missing");
  await page
    .getByRole("button", { name: "Manage account", exact: true })
    .first()
    .click();
  await dialog.getByLabel("Username", { exact: true }).fill("renamed");
  await dialog
    .getByLabel("Password", { exact: true })
    .fill(crypto.randomUUID());
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  if (!calls.some((x) => x.data.id === 1 && x.data.username === "renamed"))
    throw Error("Edit missing");
  if (
    !(await page
      .getByRole("button", { name: "Delete unused account", exact: true })
      .isDisabled())
  )
    throw Error("Active account deletion enabled");
  await page
    .getByRole("button", { name: "Manage account", exact: true })
    .first()
    .click();
  await dialog.getByLabel("Active", { exact: true }).uncheck();
  await dialog.getByRole("button", { name: "Save" }).click();
  await page
    .getByRole("dialog", { name: "Confirm action", exact: true })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  await page.getByRole("cell", { name: "Inactive", exact: true }).waitFor();
  await page
    .getByRole("button", { name: "Delete unused account", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Confirm action", exact: true })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  if (!calls.some((x) => x.path.endsWith("/accounts/1/delete")))
    throw Error("Delete missing");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("button", { name: "Add account", exact: true }).click();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  if (
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    )
  )
    throw Error("Overflow");
  return {
    passed: true,
    create: true,
    editReset: true,
    activation: true,
    delete: true,
    mobileEscape: true,
  };
};

const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  await page.unrouteAll();
  const calls = [],
    native = [];
  page.on("dialog", (d) => {
    native.push(d.type());
    void d.dismiss();
  });
  await page.route("**/api/v1/**", (r) => {
    const path = r.request().url();
    let json = { ok: true, token: "csrf" };
    if (path.endsWith("/auth/me"))
      json = {
        id: 8,
        username: "admin",
        department: "Admin",
        roles: ["HR_ADMIN", "ACCOUNTING_ADMIN"],
        permissions: [],
      };
    else if (path.endsWith("/configuration"))
      json = {
        users: [{ id: 1, username: "employee", department: "D", active: 1 }],
        policies: ["*", "D"].map((department) => ({
          claim_type: "Others",
          department,
          definition: {
            "Department Head": [1],
            Accounting: [1],
            Executive: [1],
            "Final Accounting": [1],
          },
        })),
        grants: [],
        threshold: "1000",
      };
    else if (r.request().method() === "POST") calls.push(path);
    return r.fulfill({ json });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(testOrigin + "/admin");
  await page.getByRole("button", { name: "Manage account" }).click();
  await page.getByRole("switch", { name: "Active", exact: true }).uncheck();
  const trigger = page.getByRole("button", { name: "Save", exact: true });
  await trigger.click();
  const confirm = page.getByRole("dialog", {
    name: "Confirm action",
    exact: true,
  });
  await confirm.waitFor();
  if (
    !(await confirm
      .getByRole("button", { name: "Cancel", exact: true })
      .evaluate((e) => e === document.activeElement))
  )
    throw Error("Cancel not focused");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  if (
    !(await confirm
      .getByRole("button", { name: "Cancel", exact: true })
      .evaluate((e) => e === document.activeElement))
  )
    throw Error("Focus escaped");
  await page.screenshot({ path: "artifacts/app-confirmation-desktop.png" });
  await page.keyboard.press("Escape");
  await confirm.waitFor({ state: "hidden" });
  if (calls.length) throw Error("Cancelled request sent");
  if (!(await trigger.evaluate((e) => e === document.activeElement)))
    throw Error("Focus not restored");
  await trigger.click();
  await confirm.getByRole("button", { name: "Confirm", exact: true }).click();
  await confirm.waitFor({ state: "hidden" });
  await page.getByText("Saved", { exact: true }).waitFor();
  if (calls.length !== 1) throw Error("Expected one mutation");
  await page
    .getByRole("link", {
      name: "Reimbursement workflow management",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Edit workflow: Others", exact: true })
    .click();
  const editor = page.getByRole("dialog", {
    name: "Workflow: Others",
    exact: true,
  });
  await editor
    .getByRole("combobox", { name: "Department", exact: true })
    .selectOption("D");
  await confirm.waitFor();
  await page.keyboard.press("Escape");
  await confirm.waitFor({ state: "hidden" });
  if (!(await editor.isVisible())) throw Error("Parent closed");
  if (
    (await editor
      .getByRole("combobox", { name: "Department", exact: true })
      .inputValue()) !== "*"
  )
    throw Error("Cancel changed scope");
  await editor
    .getByRole("combobox", { name: "Department", exact: true })
    .selectOption("D");
  await confirm.getByRole("button", { name: "Confirm", exact: true }).click();
  await confirm.waitFor({ state: "hidden" });
  if (
    (await editor
      .getByRole("combobox", { name: "Department", exact: true })
      .inputValue()) !== "D"
  )
    throw Error("Scope not changed");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 375, height: 812 });
  await page
    .getByRole("button", { name: "Disable: Others", exact: true })
    .click();
  await confirm.waitFor();
  if (await confirm.evaluate((e) => e.scrollWidth > e.clientWidth + 1))
    throw Error("Overflow");
  await page.screenshot({ path: "artifacts/app-confirmation-mobile.png" });
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  if (native.length) throw Error("Native browser prompt used");
  return {
    passed: true,
    noNativeDialogs: true,
    cancelEscape: true,
    focusTrap: true,
    singleMutation: true,
    nestedDialog: true,
    departmentCapture: true,
    mobile: true,
  };
};

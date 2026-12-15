const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  const users = [
      { id: 1, username: "reviewer.one", department: "D", active: 1 },
      { id: 2, username: "reviewer.two", department: "D", active: 1 },
      {
        id: 8,
        username: "admin",
        department: "Admin",
        active: 1,
        admin_only: true,
      },
    ],
    policies = [
      {
        id: 1,
        claim_type: "Others",
        department: "*",
        definition: {
          "Department Head": [1],
          Accounting: [1],
          Executive: [1],
          "Final Accounting": [1],
        },
      },
      {
        claim_type: "Commuting",
        department: "*",
        definition: {
          Arranger: [],
          Accounting: [1],
          Executive: [1],
          "Final Accounting": [1],
        },
      },
    ],
    calls = [];
  let enabled = true;
  await page.route("**/api/v1/**", (route) => {
    const path = route.request().url();
    let json = { ok: true, token: "csrf" };
    if (path.endsWith("/auth/me"))
      json = {
        id: 8,
        username: "admin",
        department: "Admin",
        roles: ["ACCOUNTING_ADMIN"],
        permissions: [],
      };
    else if (path.endsWith("/configuration"))
      json = {
        users,
        policies,
        grants: [],
        threshold: "1000",
        workflow_enabled: { Others: enabled },
      };
    else if (route.request().method() === "POST") {
      const data = route.request().postDataJSON();
      calls.push({ path, data });
      if (path.endsWith("/admin/workflows")) enabled = data.enabled;
    }
    return route.fulfill({ json });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(testOrigin + "/admin");
  await page
    .getByRole("link", {
      name: "Reimbursement workflow management",
      exact: true,
    })
    .click();
  await page.getByRole("button", { name: "Edit workflow: Trip / Car" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "HR", exact: true })
    .waitFor();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("combobox").selectOption("D");
  if (await page.getByRole("button", { name: "Edit workflow: Others" }).count())
    throw Error("Unconfigured department can create an override");
  await page.getByRole("button", { name: "View workflow: Others" }).click();
  if (
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Save draft" })
      .count()
  )
    throw Error("Inherited workflow permits saving");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("combobox").selectOption("*");
  await page
    .getByRole("button", { name: "Edit workflow: Others", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  if ((await dialog.locator(".workflow-node").count()) !== 4)
    throw Error("Wrong nodes");
  if (await dialog.getByText("admin", { exact: true }).count())
    throw Error("Admin assignable");
  if (
    (await dialog
      .getByRole("button", { name: "Department Head", exact: true })
      .count()) ||
    (await dialog
      .getByLabel("Assign to")
      .locator('option[value="Department Head"]')
      .count())
  )
    throw Error("Automatic step is assignable");
  await dialog.getByText(/Assigned automatically at submission/).waitFor();
  const candidate = dialog.getByRole("button", {
    name: "Assign reviewer.two",
    exact: true,
  });
  const cell = dialog.getByRole("button", { name: "Accounting", exact: true });
  if (!(await candidate.isDisabled()))
    throw Error("Assign enabled without selection");
  const card = dialog.locator('article[aria-label="Accounting"]');
  await card.click({ position: { x: 10, y: 12 } });
  if (
    (await cell.getAttribute("aria-pressed")) !== "true" ||
    (await candidate.isDisabled())
  )
    throw Error("Cell selection failed");
  await card.dblclick({ position: { x: 10, y: 12 } });
  if (!(await candidate.isDisabled()))
    throw Error("Double-click did not clear selection");
  await dialog
    .locator(".workflow-people li")
    .filter({ hasText: "reviewer.two" })
    .dragTo(dialog.locator('article[aria-label="Executive"]'));
  await dialog
    .locator('article[aria-label="Executive"]')
    .getByText("reviewer.two", { exact: true })
    .waitFor();
  if (
    (await dialog
      .locator('article[aria-label="Executive"]')
      .getAttribute("data-dropped")) !== "true" ||
    (await dialog.locator("[data-over=true],[data-dragging=true]").count())
  )
    throw Error("Drop feedback did not finish correctly");
  await dialog
    .getByRole("combobox", { name: "Assign to", exact: true })
    .selectOption("Accounting");
  await dialog
    .getByRole("button", { name: "Assign reviewer.two", exact: true })
    .click();
  await dialog
    .locator('article[aria-label="Accounting"]')
    .getByText("reviewer.two", { exact: true })
    .waitFor();
  await page.screenshot({ path: "artifacts/workflow-editor-desktop.png" });
  await dialog
    .getByRole("button", { name: "Save assignments", exact: true })
    .click();
  await dialog.waitFor({ state: "hidden" });
  if (
    !calls.some(
      (x) =>
        x.path.endsWith("/admin/policies") &&
        x.data.definition.Executive.includes(2) &&
        x.data.definition.Accounting.includes(2),
    )
  )
    throw Error("Save assignments missing");
  await page
    .getByRole("button", { name: "Disable: Others", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Confirm action", exact: true })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Enable: Others", exact: true })
    .waitFor();
  if (!calls.some((x) => x.data.enabled === false))
    throw Error("Toggle missing");
  await page
    .getByRole("button", { name: "Edit workflow: Commuting", exact: true })
    .click();
  await dialog.getByText(/Optional here/).waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  if (
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    )
  )
    throw Error("Page overflow");
  if (await dialog.evaluate((e) => e.scrollWidth > e.clientWidth + 1))
    throw Error("Dialog overflow");
  await page.screenshot({ path: "artifacts/workflow-editor-mobile.png" });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  return {
    passed: true,
    fixedNodes: true,
    dragAndDrop: true,
    assignButton: true,
    save: true,
    toggle: true,
    commuting: true,
    mobile: true,
  };
};

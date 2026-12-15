const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  await page.unrouteAll();
  const errors = [],
    queries = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/v1/**", (route) => {
    const raw = route.request().url();
    const u = { pathname: raw.split("?")[0], search: raw.split("?")[1] || "" };
    let json = {};
    if (u.pathname.endsWith("/me"))
      json = {
        id: 1,
        username: "Test Applicant",
        department: "Operations",
        roles: ["EMPLOYEE"],
        permissions: ["ACCOUNTING"],
      };
    else if (u.pathname.endsWith("/notifications"))
      json = { items: [], unread: 0 };
    else if (u.pathname.endsWith("/tickets")) {
      queries.push(u.search);
      json = {
        tickets: [],
        total: 0,
        counts: { All: 0 },
        departments: ["Operations", "Sales"],
      };
    }
    return route.fulfill({ json });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(testOrigin + "/dashboard");
  await page
    .getByRole("heading", { name: "My reimbursements", exact: true })
    .waitFor();
  const search = page.getByRole("searchbox");
  await search.fill("receipt");
  await page.waitForFunction(
    () => new URL(location.href).searchParams.get("search") === "receipt",
  );
  const toggle = page.locator(".ticket-filter-disclosure > summary");
  const department = page.getByLabel("Department", { exact: true });
  if (await department.isVisible())
    throw Error("Filters should start collapsed");
  await toggle.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "All types", exact: true }).click();
  await page.getByRole("checkbox", { name: "Others", exact: true }).click();
  await page.waitForFunction(() =>
    new URL(location.href).searchParams.has("type", "Others"),
  );
  await page.getByRole("checkbox", { name: "Trip / Car", exact: true }).click();
  await page.waitForFunction(
    () => new URL(location.href).searchParams.getAll("type").length === 2,
  );
  await page.getByRole("checkbox", { name: "Others", exact: true }).click();
  await page.waitForFunction(
    () => !new URL(location.href).searchParams.has("type", "Others"),
  );
  await page
    .getByRole("checkbox", { name: "Trip / Car", exact: true })
    .press("Escape");
  await page
    .getByRole("group", { name: "Type", exact: true })
    .getByRole("button")
    .click();
  await page.getByLabel("Commuting", { exact: true }).click();
  await page.waitForFunction(() =>
    new URL(location.href).searchParams.has("type"),
  );
  await page
    .getByRole("radiogroup", { name: "Status", exact: true })
    .getByRole("radio", { name: /Draft/ })
    .click();
  await page.waitForFunction(
    () => new URL(location.href).searchParams.get("status") === "Draft",
  );
  const statusGroup = page.getByRole("radiogroup", {
    name: "Status",
    exact: true,
  });
  await statusGroup.getByRole("radio", { name: /Paid/ }).click();
  await page.waitForFunction(
    () =>
      new URL(location.href).searchParams.getAll("status").join(",") === "Paid",
  );
  if (
    await page
      .locator(".live-filters")
      .getByRole("checkbox", { name: "Paid", exact: true })
      .count()
  )
    throw Error("Duplicate status control");
  await statusGroup.getByRole("radio", { name: /Paid/ }).click();
  await page.waitForFunction(
    () =>
      new URL(location.href).searchParams.getAll("status").join(",") === "Paid",
  );
  await statusGroup.getByRole("radio", { name: /All/ }).focus();
  await page.keyboard.press("Space");
  await page.waitForFunction(
    () => !new URL(location.href).searchParams.has("status"),
  );
  await page.getByLabel("Department", { exact: true }).selectOption("Sales");
  await page.waitForFunction(
    () => new URL(location.href).searchParams.get("department") === "Sales",
  );
  if (await page.getByLabel("Current step", { exact: true }).count())
    throw Error("Step filter still exists");
  const applicant = page.getByRole("textbox", { name: /^Applicant\b/ });
  await applicant.fill("Alex, Sam");
  await page.waitForFunction(
    () => new URL(location.href).searchParams.getAll("claimant").length === 2,
  );
  await toggle.click();
  if ((await department.isVisible()) || !(await search.isVisible()))
    throw Error("Collapsed filter visibility");
  await toggle.click();
  if ((await department.inputValue()) !== "Sales")
    throw Error("Collapsing cleared department");
  await page.getByLabel("Minimum HKD", { exact: true }).fill("100");
  await page.waitForFunction(
    () => new URL(location.href).searchParams.get("min") === "100",
  );
  await search.dispatchEvent("compositionstart");
  await search.fill("通勤");
  await page.waitForTimeout(400);
  if (
    await page.evaluate(
      () => new URL(location.href).searchParams.get("search") === "通勤",
    )
  )
    throw Error("IME committed too early");
  await search.dispatchEvent("compositionend");
  await page.waitForFunction(
    () => new URL(location.href).searchParams.get("search") === "通勤",
  );
  if (!(await search.evaluate((e) => e === document.activeElement)))
    throw Error("Typing lost focus");
  await page
    .getByRole("button", { name: "Reset", exact: true })
    .first()
    .click();
  await page.waitForTimeout(450);
  if (await page.evaluate(() => location.search))
    throw Error("Reset resurrected filter");
  const box = await page.locator(".sidebar-account").boundingBox();
  if (box.y < 600) throw Error("Account not at bottom");
  await page.screenshot({
    path: "artifacts/live-filters-desktop.png",
    fullPage: true,
  });
  for (const [width, height] of [
    [375, 812],
    [812, 375],
  ]) {
    await page.setViewportSize({ width, height });
    if (
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth + 1,
      )
    )
      throw Error("Overflow");
    if (width < 761)
      await page.getByRole("button", { name: "Toggle navigation" }).click();
    await page.locator(".account-trigger").click();
    await page.locator(".account-actions").getByRole("link").click();
    await page.getByRole("heading", { name: "My account" }).waitFor();
    await page.goto(testOrigin + "/dashboard");
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.screenshot({
    path: "artifacts/live-filters-mobile.png",
    fullPage: true,
  });
  if (errors.length) throw Error(errors.join(";"));
  return {
    passed: true,
    autoApply: true,
    ime: true,
    reset: true,
    accountPosition: true,
    mobilePortraitLandscape: true,
    requests: queries.length,
  };
};

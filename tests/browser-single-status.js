const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  await page.unrouteAll();
  const requests = [];
  await page.route("**/api/v1/**", (r) => {
    const url = r.request().url();
    let json = {};
    if (url.endsWith("/auth/me"))
      json = {
        id: 1,
        username: "staff",
        department: "D",
        roles: ["EMPLOYEE"],
        permissions: [],
      };
    else if (url.endsWith("/notifications")) json = { items: [], unread: 0 };
    else if (url.includes("/tickets?")) {
      requests.push(url);
      json = {
        tickets: [],
        total: 0,
        counts: { All: 5, Draft: 2, Paid: 3 },
        departments: [],
      };
    }
    return r.fulfill({ json });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(testOrigin + "/dashboard?status=Draft&status=Paid");
  await page.waitForFunction(
    () =>
      new URL(location.href).searchParams.getAll("status").join(",") ===
      "Draft",
  );
  const group = page.getByRole("radiogroup", { name: "Status", exact: true });
  if ((await group.locator('[aria-checked="true"]').count()) !== 1)
    throw Error("Multiple selected");
  await group.getByRole("radio", { name: /Paid/ }).click();
  await page.waitForFunction(
    () =>
      new URL(location.href).searchParams.getAll("status").join(",") === "Paid",
  );
  await group.getByRole("radio", { name: /Paid/ }).click();
  if ((await group.locator('[aria-checked="true"]').count()) !== 1)
    throw Error("Deselected");
  await page.keyboard.press("Home");
  await page.waitForFunction(
    () => !new URL(location.href).searchParams.has("status"),
  );
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(
    () => new URL(location.href).searchParams.get("status") === "Draft",
  );
  if (
    (await group
      .getByRole("radio", { name: /Draft/ })
      .evaluate((e) => getComputedStyle(e).transitionDuration)) === "0s"
  )
    throw Error("No transition");
  await page.waitForTimeout(220);
  await page.screenshot({ path: "artifacts/single-status-desktop.png" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  if (
    (await group
      .getByRole("radio", { name: /Draft/ })
      .evaluate((e) => getComputedStyle(e).transitionDuration)) !== "0s"
  )
    throw Error("Reduced motion ignored");
  if (requests.some((url) => (url.match(/status=/g) || []).length > 1))
    throw Error("Multi-status API request");
  return {
    passed: true,
    singleSelection: true,
    legacyNormalization: true,
    keyboard: true,
    transition: true,
    reducedMotion: true,
  };
};

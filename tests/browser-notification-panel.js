const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  let items = [
      {
        id: 1,
        ticket_id: 42,
        ticket_number: "20261113-42",
        kind: "ACTION_REQUIRED",
        node: "Accounting",
        read_at: null,
        created_at: "2026-11-13 00:00:00",
      },
    ],
    unread = 120;
  const calls = [];
  await page.route("**/api/v1/**", (r) => {
    const path = r.request().url();
    let json = { ok: true, token: "csrf" };
    if (path.endsWith("/auth/me"))
      json = {
        id: 1,
        username: "staff",
        department: "D",
        roles: ["EMPLOYEE"],
        permissions: [],
      };
    else if (path.endsWith("/notifications")) json = { items, unread };
    else if (path.includes("/tickets"))
      json = { tickets: [], counts: {}, total: 0, departments: [] };
    else if (r.request().method() === "POST") {
      calls.push(path);
      if (path.endsWith("/read-all")) {
        unread = 0;
        items = items.map((n) => ({ ...n, read_at: "now" }));
      }
      if (path.endsWith("/delete-all")) {
        items = [];
        unread = 0;
      }
      if (path.endsWith("/1/read")) {
        unread = 119;
        items = items.map((n) => ({ ...n, read_at: "now" }));
      }
    }
    return r.fulfill({ json });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(testOrigin + "/account");
  let bell = page.getByRole("button", {
    name: "Notifications (120)",
    exact: true,
  });
  await bell.waitFor();
  await bell.getByText("99+", { exact: true }).waitFor();
  if (
    await page
      .locator("nav")
      .getByText(/Notifications/)
      .count()
  )
    throw Error("Sidebar duplicate");
  await bell.click();
  const d = page.getByRole("dialog", { name: "Notifications", exact: true });
  await d.waitFor();
  await page.screenshot({ path: "artifacts/notifications-desktop.png" });
  await d.getByRole("button", { name: /Action required/ }).click();
  await page.waitForURL("**/dashboard?ticket=42");
  await d.waitFor({ state: "hidden" });
  if (!calls.some((p) => p.endsWith("/1/read"))) throw Error("Not marked read");
  await page.goto(testOrigin + "/account");
  await page.getByRole("button", { name: /Notifications \(/ }).click();
  await d.getByRole("button", { name: "Mark all read", exact: true }).click();
  await page
    .getByRole("button", { name: "Notifications (0)", exact: true })
    .waitFor();
  await d
    .getByRole("button", { name: "Delete all notifications", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Confirm action", exact: true })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  await d.getByText("No notifications.", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await d.waitFor({ state: "hidden" });
  if (
    !(await page
      .getByRole("button", { name: "Notifications (0)", exact: true })
      .evaluate((e) => e === document.activeElement))
  )
    throw Error("Focus not returned");
  await page.setViewportSize({ width: 375, height: 812 });
  await page
    .getByRole("button", { name: "Notifications (0)", exact: true })
    .click();
  if (await d.evaluate((e) => e.scrollWidth > e.clientWidth + 1))
    throw Error("Panel overflow");
  await page.screenshot({ path: "artifacts/notifications-mobile.png" });
  await page.keyboard.press("Escape");
  return {
    passed: true,
    badge99plus: true,
    ticketNavigation: true,
    readAll: true,
    deleteAll: true,
    focus: true,
    mobile: true,
  };
};

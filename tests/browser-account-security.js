const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  const replacement = crypto.randomUUID();
  const errors = [],
    calls = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/v1/**", (route) => {
    const path = route.request().url().split("?")[0];
    calls.push(path);
    let json = { ok: true, token: "test" };
    if (path.endsWith("/auth/me"))
      json = {
        id: 1,
        username: "Test account",
        department: "Operations",
        roles: ["EMPLOYEE"],
        permissions: [],
      };
    if (path.endsWith("/notifications")) json = { items: [], unread: 0 };
    return route.fulfill({ json });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(testOrigin + "/account");
  await page.getByRole("heading", { name: "My account" }).waitFor();
  if ((await page.locator(".account-trigger").count()) !== 1)
    throw Error("Duplicate account entrance");
  await page
    .getByLabel("Current password", { exact: true })
    .fill(crypto.randomUUID());
  await page.getByLabel("New password", { exact: true }).fill(replacement);
  await page
    .getByLabel("Confirm new password", { exact: true })
    .fill(crypto.randomUUID());
  await page.getByRole("button", { name: "Change password" }).click();
  await page.getByRole("alert").filter({ hasText: "do not match" }).waitFor();
  if (calls.some((x) => x.endsWith("/auth/password")))
    throw Error("Mismatch submitted");
  await page
    .getByLabel("Confirm new password", { exact: true })
    .fill(replacement);
  await page.getByRole("button", { name: "Change password" }).click();
  await page
    .getByRole("status")
    .filter({ hasText: "Password updated" })
    .waitFor();
  if (!page.url().endsWith("/account")) throw Error("Unexpected logout");
  if (await page.getByLabel("Current password", { exact: true }).inputValue())
    throw Error("Password not cleared");
  await page.goto(testOrigin + "/account");
  await page.getByRole("heading", { name: "My account" }).waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  if (
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    )
  )
    throw Error("Overflow");
  await page.screenshot({
    path: "artifacts/my-account-mobile.png",
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Sign out all devices", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Confirm action", exact: true })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  await page.waitForURL("**/login");
  if (!calls.some((x) => x.endsWith("/auth/logout-all")))
    throw Error("Logout all missing");
  if (errors.length) throw Error(errors.join(";"));
  return {
    passed: true,
    passwordForm: true,
    logoutAll: true,
    singleAccountLink: true,
    mobile: true,
  };
};

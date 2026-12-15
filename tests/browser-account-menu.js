const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  let logout = 0;
  await page.route("**/api/v1/**", (route) => {
    const path = route.request().url().split("?")[0];
    let json = { ok: true, token: "test", items: [], unread: 0 };
    if (path.endsWith("/auth/me"))
      json = {
        id: 1,
        username: "Test account",
        department: "Operations",
        roles: ["HR_ADMIN"],
        permissions: [],
      };
    if (path.endsWith("/auth/logout")) logout++;
    return route.fulfill({ json });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(testOrigin + "/account");
  const trigger = page.locator(".account-trigger"),
    popup = page.locator(".account-actions");
  await trigger.waitFor();
  if ((await page.locator(".account-initial").textContent()) !== "T")
    throw Error("Uppercase initial");
  if (
    (await page.locator(".account-identity > span").textContent()) !==
    "Operations"
  )
    throw Error("Department label");
  if (await popup.count()) throw Error("Menu initially open");
  await trigger.click();
  await popup.waitFor();
  if (
    !(await popup
      .getByRole("link")
      .evaluate((el) => el === document.activeElement))
  )
    throw Error("Initial focus");
  await page.keyboard.press("Escape");
  if (await popup.count()) throw Error("Escape");
  if (!(await trigger.evaluate((el) => el === document.activeElement)))
    throw Error("Restore focus");
  await trigger.click();
  await page.getByRole("heading", { name: "My account", exact: true }).click();
  if (await popup.count()) throw Error("Outside click");
  await trigger.click();
  await popup.getByRole("link").click();
  if (await popup.count()) throw Error("Account did not close");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("button", { name: "Toggle navigation" }).click();
  await trigger.click();
  const box = await popup.boundingBox();
  if (!box || box.x < 0 || box.x + box.width > 375 || box.y < 0)
    throw Error("Mobile bounds");
  await popup.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.waitForURL("**/login");
  if (logout !== 1) throw Error("Logout request");
  return {
    passed: true,
    escape: true,
    outsideClick: true,
    focus: true,
    accountNavigation: true,
    mobile: true,
    logout: true,
  };
};

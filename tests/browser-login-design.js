const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  await page.unrouteAll();
  let signedIn = false,
    attempts = 0;
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/v1/**", (route) => {
    const url = route.request().url();
    if (url.endsWith("/csrf"))
      return route.fulfill({ json: { token: "synthetic" } });
    if (url.endsWith("/login")) {
      attempts++;
      if (attempts === 1)
        return route.fulfill({
          status: 503,
          json: { error: { message: "Please try again" } },
        });
      signedIn = true;
      return route.fulfill({ json: { token: "synthetic" } });
    }
    if (url.endsWith("/me"))
      return route.fulfill(
        signedIn
          ? {
              json: {
                id: 1,
                username: "Synthetic",
                department: "D",
                roles: [],
                permissions: [],
              },
            }
          : { status: 401, json: { error: { message: "Sign in required" } } },
      );
    return route.fulfill({ json: { tickets: [], counts: {}, total: 0 } });
  });
  await page.goto(testOrigin);
  await page.getByLabel("Username", { exact: true }).waitFor();
  for (const [width, height, label] of [
    [1440, 900, "desktop"],
    [375, 812, "mobile"],
    [812, 375, "landscape"],
  ]) {
    await page.setViewportSize({ width, height });
    const valid = await page.evaluate(() => {
      const logo = document.querySelector(".login-brand img");
      const card = document
        .querySelector(".login-page > .login-card")
        .getBoundingClientRect();
      return (
        document.documentElement.scrollWidth <= innerWidth &&
        Math.abs(
          card.left + card.width / 2 - document.documentElement.clientWidth / 2,
        ) < 2 &&
        logo.complete &&
        logo.naturalWidth > 0
      );
    });
    if (!valid) throw new Error("Overflow or missing logo: " + label);
    await page.screenshot({
      path: "artifacts/login-" + label + ".png",
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("button", { name: "繁體中文", exact: true }).click();
  await page.getByRole("button", { name: "登入", exact: true }).waitFor();
  await page.screenshot({
    path: "artifacts/login-chinese.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "English", exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill("synthetic-user");
  await page.keyboard.press("Tab");
  if (
    !(await page
      .getByLabel("Password", { exact: true })
      .evaluate((el) => el === document.activeElement))
  )
    throw new Error("Incorrect keyboard order");
  await page.keyboard.type(crypto.randomUUID());
  await page.keyboard.press("Enter");
  await page.getByRole("alert").waitFor();
  if (
    (await page.getByLabel("Username", { exact: true }).inputValue()) !==
    "synthetic-user"
  )
    throw new Error("Failed login lost input");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Toggle navigation" }).click();
  await page.locator(".account-trigger").waitFor();
  if (errors.length) throw new Error(errors.join(";"));
  return {
    passed: true,
    viewports: 3,
    bilingual: true,
    loginRetry: true,
    pageErrors: errors,
  };
};

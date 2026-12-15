const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  await page.unrouteAll();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const component of ["Administration", "Reports"]) {
    const admin = component === "Administration";
    let attempts = 0;
    await page.route("**/api/v1/**", (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/me"))
        return route.fulfill({
          json: {
            id: 1,
            username: "Demo",
            department: "Demo",
            roles: admin ? ["HR_ADMIN"] : ["EMPLOYEE"],
            permissions: admin ? [] : ["BATCH"],
          },
        });
      if (!url.endsWith(admin ? "/configuration" : "/batches"))
        return route.fulfill({ json: { items: [], unread: 0 } });
      attempts++;
      return route.fulfill(
        attempts < 3
          ? {
              status: 503,
              json: { error: { message: "Unavailable attempt " + attempts } },
            }
          : {
              json: {
                users: [],
                policies: [],
                grants: [],
                threshold: "1000.00",
                batches: [],
              },
            },
      );
    });
    await page.goto(testOrigin + (admin ? "/admin" : "/reports"));
    await page
      .getByRole("alert")
      .filter({ hasText: "Unavailable attempt 1" })
      .waitFor();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page
      .getByRole("alert")
      .filter({ hasText: "Unavailable attempt 2" })
      .waitFor();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByRole("alert").waitFor({ state: "hidden" });
    if (attempts !== 3) throw new Error("Unexpected retry count");
    await page.unrouteAll();
  }
  if (errors.length) throw new Error(errors.join(";"));
  return { passed: true, components: 2, unhandledErrors: errors };
};

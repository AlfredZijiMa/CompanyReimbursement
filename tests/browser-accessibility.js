const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  const c = await page.context().browser().newContext({ bypassCSP: true }),
    p = await c.newPage(),
    results = [];
  const base = testOrigin;
  const audit = async (route) => {
    await p.goto(base + route);
    await p.locator("h1, .login-card").first().waitFor();
    await p.addScriptTag({ path: "frontend/node_modules/axe-core/axe.min.js" });
    const result = await p.evaluate(async () => {
      const r = await axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
      });
      return r.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.map((n) => n.target),
      }));
    });
    results.push({ route, violations: result });
  };
  try {
    await audit("/login");
    await p.getByLabel("Username", { exact: true }).fill("accountant");
    await p
      .getByLabel("Password", { exact: true })
      .fill(process.env.FACET_TEST_LOGIN);
    await p.getByRole("button", { name: "Sign in", exact: true }).click();
    await p.locator(".account-trigger").waitFor();
    for (const route of [
      "/dashboard",
      "/all",
      "/review",
      "/accounting",
      "/reports",
      "/account",
      "/notifications",
      "/analytics",
    ])
      await audit(route);
    await p.setViewportSize({ width: 375, height: 812 });
    await audit("/dashboard");
    await audit("/analytics");
    return { passed: results.every((r) => !r.violations.length), results };
  } finally {
    await c.close();
  }
};

// Exercise a newly generated workspace with its own passwords and the built site.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

module.exports = async (page) => {
  const { FACET_TEST_ORIGIN: base, FACET_TEST_DIR: dir } = process.env;
  await page.goto(base + "/login");
  for (const [role, route, expected, shortcut] of [
    ["requester", "/dashboard", "FC000009", "Requester"],
    ["studio", "/dashboard", "FA000002"],
    ["head", "/review", "FC000008", "Reviewer"],
    ["hr", "/review", "FC000007"],
    ["arranger", "/review", "FA000003"],
    ["accounting", "/review", "FC000004", "Accounting"],
    ["director", "/review", "FC000005"],
    ["cashier", "/reports", "FC000003"],
    ["treasury", "/reports", "FA000002"],
    ["admin", "/admin", "demo_requester", "Admin"],
  ]) {
    const user = page.getByLabel("Username", { exact: true });
    const key = page.getByLabel("Password", { exact: true });
    const picker = page.getByRole("button", {
      name: "Demo roles",
      exact: true,
    });
    if (shortcut) {
      await picker.click();
      await page.getByRole("button", { name: shortcut, exact: true }).click();
      assert.equal(await user.inputValue(), "demo_" + role);
      assert.equal(await key.inputValue(), "");
    } else {
      await user.fill("demo_" + role);
    }
    const filename = (role === "admin" ? "admin" : "demo") + "-password.txt";
    await picker.click();
    await page.getByText("instance/facet/" + filename).waitFor();
    await page.keyboard.press("Escape");
    await key.fill(fs.readFileSync(path.join(dir, filename), "ascii").trim());
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.locator(".app-shell").waitFor();
    await page.locator('nav a[href="' + route + '"]').click();
    await page
      .locator("main")
      .getByText(expected, { exact: false })
      .first()
      .waitFor();
    if (role === "requester") {
      const list = page.locator("section.reimbursements");
      assert.equal(await list.locator(".list-heading .primary").count(), 1);
      const order = await list.evaluate((root) =>
        [...root.children]
          .map((e) => e.classList[0])
          .filter((c) =>
            [
              "list-heading",
              "status-filter-heading",
              "status-tabs",
              "list-filters",
              "ticket-filter-disclosure",
              "ticket-table",
            ].includes(c),
          ),
      );
      assert.deepEqual(order, [
        "list-heading",
        "status-filter-heading",
        "status-tabs",
        "list-filters",
        "ticket-filter-disclosure",
        "ticket-table",
      ]);
      for (const width of [1024, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const layout = await list
          .locator("tbody tr")
          .first()
          .evaluate((row) => getComputedStyle(row).display);
        assert.equal(layout, width <= 760 ? "grid" : "table-row");
      }
    }
    if (role === "cashier") {
      await page
        .locator("main")
        .getByText(/HKD 182\.00.*USD 22\.50/)
        .first()
        .waitFor();
    }
    if (role === "admin")
      assert.equal(await page.locator('nav a[href="/dashboard"]').count(), 0);
    await page.locator(".account-trigger").click();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await user.waitFor();
    await page.reload();
    await user.waitFor();
  }
};

// No server: verifies the deliverable through file:// with the browser offline.
module.exports = async (page) => {
  const base = require("node:url").pathToFileURL(
    require("node:path").resolve("docs/standalone.html"),
  ).href;
  const errors = [],
    external = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (/^https?:/.test(r.url())) external.push(r.url());
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.context().setOffline(true);
  await page.goto(base);
  await page.evaluate(() =>
    localStorage.removeItem("facet-reimbursement-walkthrough-v1"),
  );
  await page.reload();
  await page.evaluate(() => {
    window.demoAnswers = [];
    window.prompt = () => window.demoAnswers.shift() ?? null;
    window.confirm = () => true;
  });
  const check = (ok, message) => {
    if (!ok) throw new Error(message);
  };
  check(
    (await page.locator(".status-tabs button").count()) === 7,
    "Status tabs missing",
  );
  check(
    (await page.locator(".ticket-table th").count()) === 9,
    "Current app table columns missing",
  );
  await page.getByRole("button", { name: /Office stationery/ }).click();
  check(
    (await page.locator(".expense-columns > section").count()) === 3,
    "Three-column expense layout missing",
  );
  await page.screenshot({
    path: "artifacts/standalone-detail.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  for (const [who, node] of [
    ["2", "Department Head"],
    ["4", "Accounting"],
    ["5", "Executive"],
    ["4", "Final Accounting"],
  ]) {
    await page.getByLabel("Demo user").selectOption(who);
    await page
      .getByRole("button", {
        name:
          (node === "Final Accounting" ? "Confirm ready" : "Approve") +
          " · " +
          node,
        exact: true,
      })
      .click();
  }
  check(
    (await page.getByText("Awaiting payment", { exact: true }).count()) === 1,
    "Approval route did not complete",
  );
  await page.evaluate(() => (window.demoAnswers = ["SAMPLE-SIGNATURE"]));
  await page
    .getByRole("button", { name: "Verify paper signature", exact: true })
    .click();
  await page.evaluate(() => (window.demoAnswers = ["2026-11-12"]));
  await page
    .getByRole("button", { name: "Allocate / roll over", exact: true })
    .click();
  await page.getByLabel("Demo user").selectOption("6");
  await page.evaluate(
    () => (window.demoAnswers = ["Bank transfer", "SAMPLE-TRANSFER"]),
  );
  await page
    .getByRole("button", { name: "Record payment attempt", exact: true })
    .click();
  await page.evaluate(() => (window.demoAnswers = ["SAMPLE-SETTLEMENT"]));
  await page
    .getByRole("button", { name: "Record successful settlement", exact: true })
    .click();
  check(
    (await page.getByText("Paid", { exact: true }).count()) === 1,
    "Paid state missing",
  );
  await page
    .getByRole("button", { name: "Weekly reports", exact: true })
    .click();
  await page.getByRole("button", { name: /2026-11-09.*v3/ }).click();
  check(
    await page
      .locator(".report-only")
      .innerText()
      .then((t) => t.includes("HKD 480.00")),
    "Report total incorrect",
  );
  await page.getByLabel("Demo user").selectOption("5");
  await page.getByRole("button", { name: "Analytics", exact: true }).click();
  await page.getByText("Company-wide sample data", { exact: true }).waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  check(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    "Mobile overflow",
  );
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Demo guide", exact: true }).click();
  await page
    .getByRole("heading", { name: "Explore the reimbursement workflow" })
    .waitFor();
  check(
    await page
      .locator(".logo")
      .evaluate((img) => img.complete && img.naturalWidth > 0),
    "Embedded logo failed",
  );
  await page.screenshot({
    path: "artifacts/standalone-mobile.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByLabel("Demo user").selectOption("1");
  await page
    .getByRole("button", { name: "My reimbursements", exact: true })
    .click();
  await page.screenshot({
    path: "artifacts/standalone-desktop.png",
    fullPage: true,
  });
  check(!errors.length, errors.join(";"));
  check(!external.length, "External requests: " + external.join(";"));
  await page
    .getByRole("button", { name: "Reset sample data", exact: true })
    .click();
  return {
    passed: true,
    offline: true,
    externalRequests: external.length,
    workflow: "Draft → Paid",
    reports: true,
    analytics: true,
    mobile: true,
    pageErrors: errors,
  };
};

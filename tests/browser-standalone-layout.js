module.exports = async (page) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.context().setOffline(true);
  await page.goto(
    require("node:url").pathToFileURL(
      require("node:path").resolve("docs/standalone.html"),
    ).href,
  );
  await page.evaluate(() =>
    localStorage.removeItem("facet-reimbursement-walkthrough-v1"),
  );
  await page.reload();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: /^Draft / }).click();
  if ((await page.locator(".ticket-table tbody tr").count()) !== 1)
    throw Error("Draft filter");
  await page.getByRole("button", { name: /Office stationery/ }).click();
  await page
    .getByRole("button", { name: "+ Add expense", exact: true })
    .click();
  await page.locator(".expense-card").nth(1).click();
  await page.locator('[name="description-1"]').fill("Second sample expense");
  await page.locator('[name="amount-1"]').fill("25");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await page.locator(".expense-card").first().click();
  if ((await page.locator('[name="amount-0"]').inputValue()) !== "480")
    throw Error("First expense changed");
  await page.setViewportSize({ width: 375, height: 812 });
  if (
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    )
  )
    throw Error("Detail overflow");
  await page.screenshot({
    path: "artifacts/standalone-mobile-detail.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByLabel("Demo user").selectOption("4");
  await page
    .getByRole("button", { name: "Administration", exact: true })
    .click();
  await page.getByText("Accounts", { exact: true }).waitFor();
  await page.getByText("Payment threshold", { exact: true }).click();
  await page.getByLabel("Low-value ceiling (HKD)").fill("1500");
  await page
    .getByRole("button", { name: "Save threshold", exact: true })
    .click();
  await page.screenshot({
    path: "artifacts/standalone-admin.png",
    fullPage: true,
  });
  await page.evaluate(() => (window.confirm = () => true));
  await page
    .getByRole("button", { name: "Reset sample data", exact: true })
    .click();
  if (errors.length) throw Error(errors.join(";"));
  return {
    passed: true,
    statusTabs: true,
    multipleExpenseSave: true,
    mobileDetail: true,
    administration: true,
  };
};

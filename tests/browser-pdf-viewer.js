const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page, base = testOrigin) => {
  await page.goto(base);
  await page.getByLabel("Username", { exact: true }).fill("employee");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.FACET_TEST_LOGIN);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.locator("#main-navigation").waitFor();
  await page.goto(base + "/dashboard");
  await page.getByRole("button", { name: "+ New ticket", exact: true }).click();
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles("artifacts/synthetic-seven-pages.pdf");
  const row = page
    .locator(".file-list li")
    .filter({ hasText: "synthetic-seven-pages.pdf" });
  const [preview] = await Promise.all([
    page.waitForEvent("popup"),
    row.locator('a[href*="view=1"]').click(),
  ]);
  for (const lang of ["en", "zh"]) {
    const url = new URL(preview.url());
    url.searchParams.set("lang", lang);
    await preview.goto(url.href);
    const find = preview.getByRole("searchbox", {
      name: lang === "zh" ? "搜尋" : "Find",
    });
    await preview.locator("#position").getByText("1 / 7").waitFor();
    await preview
      .locator('.page[data-page-number="7"]')
      .scrollIntoViewIfNeeded();
    await preview.locator("#position").getByText("7 / 7").waitFor();
    await find.fill("Long report row 038");
    const match = preview
      .locator('.page[data-page-number="4"] .highlight.selected')
      .first();
    await match.waitFor();
    const sheet = preview.locator('.page[data-page-number="4"]');
    await preview
      .getByLabel(lang === "zh" ? "縮放" : "Zoom")
      .selectOption({ label: "100%" });
    const width = await sheet.evaluate((el) => el.clientWidth);
    await preview
      .getByLabel(lang === "zh" ? "縮放" : "Zoom")
      .selectOption({ label: "200%" });
    if ((await sheet.evaluate((el) => el.clientWidth)) < width * 1.9)
      throw Error("Zoom did not enlarge the page");
    await find.fill("測試報銷明細");
    await preview.waitForFunction(
      () =>
        Number(document.querySelector("#matches").textContent.split("/")[1]) >
        1,
    );
    await preview.waitForFunction(() =>
      document
        .querySelector(".highlight.selected")
        ?.textContent.includes("測試"),
    );
    const before = await preview.locator("#matches").innerText();
    await preview
      .getByRole("button", {
        name: lang === "zh" ? "下一個結果" : "Next match",
      })
      .click();
    await preview.waitForFunction(
      (value) => document.querySelector("#matches").textContent !== value,
      before,
    );
  }
};

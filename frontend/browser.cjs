const { chromium } = require("playwright");
const name = process.argv[2];
const base = process.env.FACET_TEST_ORIGIN;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base) || !/^[a-z-]+$/.test(name)) {
  throw new Error(
    "Use scripts/browser_tests.py with a temporary local fixture",
  );
}

async function run() {
  const browser = await chromium.launch({
    channel: process.env.FACET_BROWSER || undefined,
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    const scenario = require("../tests/browser-" + name + ".js");
    const args = [];
    if (name === "filters-preview" || name === "pdf-viewer") {
      const pages = name === "pdf-viewer" ? 7 : 2;
      const filename =
        pages === 7 ? "synthetic-seven-pages.pdf" : "synthetic-two-pages.pdf";
      await page.setContent(
        Array.from(
          { length: pages },
          (_, i) =>
            '<section style="break-after:page">Long report row ' +
            (i === 3 ? "038" : String(i)) +
            " 測試報銷明細</section>",
        ).join(""),
      );
      await page.pdf({ path: "artifacts/" + filename, format: "A4" });
    }
    if (name === "expense-first" || name === "weekly-evidence") {
      const operator = name === "weekly-evidence";
      await page.goto(base);
      await page
        .getByLabel("Username", { exact: true })
        .fill(operator ? "payout" : "employee");
      await page
        .getByLabel("Password", { exact: true })
        .fill(process.env.FACET_TEST_LOGIN);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.locator(".app-shell").waitFor();
      if (operator)
        args.push(base, "FC000001-employee-Others", "FC000002-employee-Others");
      else args.push(base + "/dashboard?ticket=1");
    }
    const result = await scenario(page, ...args);
    if (result?.passed === false) throw Error(JSON.stringify(result));
    if (errors.length) throw Error(errors.join("; "));
  } catch (error) {
    console.error(error.stack);
    if (!page.isClosed()) {
      console.error((await page.locator("body").innerText()).slice(-1700));
      await page.screenshot({ path: "artifacts/" + name + "-failure.png" });
    }
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
run();

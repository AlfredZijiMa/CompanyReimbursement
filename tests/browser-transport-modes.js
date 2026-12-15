const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page, base = testOrigin) => {
  async function login(p, username) {
    await p.goto(base);
    await p.getByLabel("Username", { exact: true }).fill(username);
    await p
      .getByLabel("Password", { exact: true })
      .fill(process.env.FACET_TEST_LOGIN);
    await p.getByRole("button", { name: "Sign in", exact: true }).click();
    await p.locator("#main-navigation").waitFor();
  }
  await login(page, "employee");
  const id = await page.evaluate(async () => {
    const { token } = await (await fetch("/api/v1/auth/csrf")).json();
    const response = await fetch("/api/v1/tickets", {
      method: "POST",
      body: "{}",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": token,
        "Idempotency-Key": crypto.randomUUID(),
      },
    });
    if (!response.ok) throw Error("Fixture creation failed");
    return (await response.json()).id;
  });
  const url = base + "/dashboard?ticket=" + id;
  await page.goto(url);
  await page
    .getByRole("combobox", { name: /Company/ })
    .selectOption({ label: "FACET" });
  await page.getByLabel("Type", { exact: true }).selectOption("Trip / Car");
  await page.getByRole("button", { name: "+ Add expense" }).click();
  await page.getByLabel("Expense category").selectOption("transport");
  const modes = [
    ["Driving", "自駕", "fuel costs", "油費"],
    ["High-speed rail", "高鐵", "high-speed rail fare", "高鐵車票"],
    ["Air travel", "飛機", "airfare", "機票"],
    ["Train", "火車", "train fare", "火車車票"],
    ["Other transport", "其他交通", "bus", "巴士"],
  ];
  for (const [en, zh, hint, zhHint] of modes) {
    await page.getByLabel("Travel mode (optional)").selectOption({ label: en });
    await page.locator(".expense-list p").filter({ hasText: hint }).waitFor();
    await page.getByRole("button", { name: "繁體中文", exact: true }).click();
    if (
      (await page
        .getByLabel("交通方式（選填）")
        .locator("option:checked")
        .innerText()) !== zh
    )
      throw Error("Wrong translated mode");
    await page.locator(".expense-list p").filter({ hasText: zhHint }).waitFor();
    await page.getByRole("button", { name: "English", exact: true }).click();
  }
  await page.getByLabel("Date", { exact: true }).fill("2026-12-10");
  await page.getByLabel("Description", { exact: true }).fill("Bus fare");
  await page.getByLabel("HKD amount", { exact: true }).fill("9.60");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  const submit = page.getByRole("button", { name: "Submit", exact: true });
  await submit.click();
  await submit.waitFor({ state: "hidden" });
  const browser = page.context().browser();
  for (const user of ["hr", "accountant"]) {
    const context = await browser.newContext();
    try {
      const reviewer = await context.newPage();
      await login(reviewer, user);
      await reviewer.goto(url);
      await reviewer
        .getByText("Travel mode: Other transport", { exact: true })
        .waitFor();
      if (user === "hr") {
        await reviewer
          .getByRole("button", { name: "Approve · HR", exact: true })
          .click();
        await reviewer
          .getByRole("dialog")
          .getByRole("button", { name: /^Confirm/ })
          .click();
        await reviewer.getByRole("dialog").waitFor({ state: "hidden" });
      } else {
        await reviewer
          .getByRole("button", { name: "繁體中文", exact: true })
          .click();
        await reviewer
          .getByText("交通方式：其他交通", { exact: true })
          .waitFor();
      }
    } finally {
      await context.close();
    }
  }
};

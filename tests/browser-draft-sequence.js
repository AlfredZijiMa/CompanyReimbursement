const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  const dashboard = testOrigin + "/dashboard";
  await page.goto(dashboard);
  await page.getByLabel("Username", { exact: true }).fill("employee");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.FACET_TEST_LOGIN);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.locator("#main-navigation").waitFor();
  const labels = [];
  for (const sequence of [4, 5]) {
    await page.goto(dashboard);
    await page.getByRole("button", { name: /New ticket/ }).click();
    const label = await page.locator("h1.ticket-name").innerText();
    if (
      !new RegExp("^#DRAFT-[0-9]{8}-" + sequence + "-employee-Others$").test(
        label,
      )
    ) {
      throw new Error("Unexpected draft heading: " + label);
    }
    labels.push(label);
  }
  await page.goto(dashboard);
  for (const label of labels) {
    await page
      .locator('td[data-label="Title"]')
      .getByRole("button", { name: label, exact: true })
      .waitFor();
  }
};

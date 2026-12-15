module.exports = async (page, url) => {
  await page.goto(url);
  const add = page.getByRole("button", { name: "+ Add expense" });
  const submit = page.getByRole("button", { name: "Submit", exact: true });
  await add.waitFor();
  const expenses = page.locator(".expense-columns > section").first();
  const files = page.getByRole("list", { name: "Supporting files" });
  if ((await expenses.boundingBox()).x >= (await files.boundingBox()).x)
    throw Error("Expenses must appear left of attachments");
  if (!(await submit.isDisabled())) throw Error("Empty ticket is submittable");
  await add.click();
  const chooser = page.waitForEvent("filechooser");
  await page
    .getByRole("button", { name: "Upload files for this expense" })
    .click();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP8zwACTGCSAQANHQEDgslx/wAAAABJRU5ErkJggg==",
    "base64",
  );
  await (
    await chooser
  ).setFiles({ name: "transport.png", mimeType: "image/png", buffer: png });
  const link = files.getByRole("checkbox", { name: "transport.png" });
  await link.waitFor();
  await page
    .getByRole("region", { name: "Upload files" })
    .waitFor({ state: "hidden" });
  if (!(await link.isChecked()))
    throw Error("Expense upload did not link its file");
  await page.reload();
  await link.waitFor();
  if (!(await link.isChecked()))
    throw Error("Upload link did not survive reload");
  await page
    .getByRole("combobox", { name: /Company/ })
    .selectOption({ label: "FACET" });
  const title = page.locator(".ticket-detail h1");
  const type = page.getByLabel("Type", { exact: true });
  const company = page.getByRole("combobox", { name: /Company/ });
  const number = (await title.innerText()).split("-employee-")[0];
  for (const kind of ["Trip / Car", "Others"]) {
    await type.selectOption(kind);
    if ((await title.innerText()) !== number + "-employee-" + kind)
      throw Error("Incorrect generated title");
  }
  const viewport = page.viewportSize();
  for (const width of [viewport.width, 390]) {
    await page.setViewportSize({ width, height: viewport.height });
    const [heading, left, right] = await Promise.all(
      [title, company, type].map((el) => el.boundingBox()),
    );
    if (
      heading.y + heading.height > left.y ||
      Math.abs(left.y - right.y) > 2 ||
      left.x + left.width > right.x ||
      right.x + right.width > width
    )
      throw Error("Unexpected ticket header layout at " + width);
  }
  await page.setViewportSize(viewport);
  async function details(description) {
    const date = page.getByLabel("Date", { exact: true });
    await date.click();
    if (!(await date.evaluate((input) => input.matches(":open"))))
      throw Error("Clicking the date field must open the calendar");
    await page.keyboard.press("Escape");
    await date.fill("2026-12-09");
    await page.getByLabel("Description", { exact: true }).fill(description);
    await page.getByLabel("HKD amount", { exact: true }).fill("12");
  }
  await details("Taxi");
  await add.click();
  if (await link.isChecked())
    throw Error("Second expense inherited the first attachment");
  await details("Bus");
  const rows = page.locator(".expense-card");
  await rows.nth(1).click();
  if (await page.getByLabel("Description", { exact: true }).count())
    throw Error("Expense did not collapse");
  await rows.first().click();
  if (
    (await page.getByLabel("Description", { exact: true }).inputValue()) !==
      "Taxi" ||
    !(await link.isChecked())
  )
    throw Error("Expense data changed");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await submit.click();
  await submit.waitFor({ state: "hidden" });
  await page.reload();
  await rows.first().waitFor();
  if ((await rows.count()) !== 2)
    throw Error("Submitted expense count changed");
};

const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page, base = testOrigin) => {
  const ticket = {
    id: 1,
    claimant_id: 1,
    claimant: "Tester",
    department: "Test",
    title: "Fixture",
    claim_type: "Others",
    status: "Draft",
    revision: 1,
    claimed_amount: "0.00",
    workflow_revision: 0,
    permissions: { edit: true },
    lines: [],
    attachments: [],
    uploads: [],
    tasks: [],
    events: [],
    payments: [],
    signatures: [],
    batches: [],
  };
  let mutations = 0;
  await page.route("**/api/v1/**", (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path.endsWith("/csrf"))
      return r.fulfill({ json: { token: "fixture" } });
    if (path.endsWith("/uploads"))
      return r.fulfill({ json: { id: "fixture-job" } });
    if (path.endsWith("/uploads/fixture-job"))
      return r.fulfill({ json: { attachment_id: 2 } });
    if (r.request().method() !== "GET") mutations++;
    const json = path.endsWith("/me")
      ? { id: 1, username: "Tester", roles: [], permissions: [] }
      : path.endsWith("/notifications")
        ? {
            unread: 0,
            items: [
              {
                id: 1,
                ticket_id: 1,
                kind: "SUBMITTED",
                created_at: "2026-12-01 12:00:00",
                read_at: "2026-12-02",
              },
            ],
          }
        : path.endsWith("/tickets/1")
          ? ticket
          : { tickets: [ticket], total: 1, counts: { Draft: 1 } };
    return r.fulfill({ json });
  });
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto(base + "/dashboard");
  const navigation = page.locator("#main-navigation");
  await navigation.waitFor();
  await page.locator("main h1").click();
  if (await page.getByRole("button", { name: "Toggle navigation" }).isVisible())
    throw Error("Desktop menu toggle is visible");
  // Desktop navigation stays pinned.
  await navigation.waitFor();
  const bell = page.getByRole("button", { name: "Notifications (0)" });
  await bell.click();
  const inbox = page.getByRole("dialog", {
    name: "Notifications",
    exact: true,
  });
  const del = inbox.getByRole("button", { name: "Delete all notifications" });
  const red = await del.evaluate((el) => {
    const [r, g, b] = getComputedStyle(el)
      .backgroundColor.match(/\d+/g)
      .map(Number);
    return r > g * 2 && r > b * 2;
  });
  if (!red) throw Error("Delete action missing danger colour");
  await del.click();
  const confirm = page.getByRole("dialog", { name: "Confirm action" });
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await inbox.getByRole("heading").click();
  await page.mouse.click(5, 100);
  await inbox.waitFor({ state: "hidden" });
  if (!(await bell.evaluate((el) => el === document.activeElement)))
    throw Error("Bell did not regain focus");
  await page.goto(base + "/dashboard?ticket=1");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload files", exact: true }).click();
  await (
    await chooser
  ).setFiles({
    name: "receipt.png",
    mimeType: "image/png",
    buffer: Buffer.from("fixture"),
  });
  const upload = page.getByRole("region", { name: "Upload files" });
  await upload.getByText("Ready", { exact: true }).waitFor();
  if (
    !(await upload.evaluate(
      (el) => el.closest(".expense-columns > section:last-child") !== null,
    )) ||
    (await page.getByRole("dialog").count())
  )
    throw Error("Upload processing must stay inside Supporting files");
  await upload.getByRole("button", { name: "Done", exact: true }).click();
  await page.mouse.click(5, 100);
  await upload.waitFor({ state: "hidden" });
  await page.goto(base + "/dashboard");
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.getByRole("button", { name: "Toggle navigation" });
  await menu.click();
  await page.locator("#main-navigation.open").waitFor();
  await page.locator("main h1").click();
  await navigation.waitFor();
  if ((await menu.getAttribute("aria-expanded")) !== "true" || mutations)
    throw Error("Outside click changed data or collapsed the navigation");
};

const testOrigin = process.env.FACET_TEST_ORIGIN;

module.exports = async (page) => {
  let removals = 0,
    uploads = 0,
    failRefresh = false,
    release;
  const ticket = {
    id: 1,
    claimant_id: 1,
    claimant: "Demo",
    department: "D",
    status: "Draft",
    revision: 1,
    workflow_revision: 0,
    company_id: 1,
    companies: [{ id: 1, name: "FACET" }],
    claim_type: "Others",
    title: "Upload recovery",
    lines: [],
    attachments: [],
    events: [],
    payments: [],
    signatures: [],
    uploads: [],
    tasks: [],
    batches: [],
    permissions: { edit: true },
  };
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const reply = (json) => route.fulfill({ json });
    const unavailable = (message) =>
      route.fulfill({ status: 503, json: { error: { message } } });
    if (path.endsWith("/me"))
      return reply({
        id: 1,
        username: "Demo",
        department: "D",
        roles: ["EMPLOYEE"],
        permissions: [],
      });
    if (path.endsWith("/csrf")) return reply({ token: "synthetic" });
    if (path.endsWith("/notifications")) return reply({ items: [], unread: 0 });
    if (path.endsWith("/remove")) {
      removals++;
      release?.();
      if (removals === 1 || removals === 3)
        return unavailable("Cancellation unavailable");
      return reply({ ok: true });
    }
    if (path.endsWith("/uploads")) return reply({ id: "job-" + uploads });
    if (path.includes("/uploads/")) {
      uploads++;
      if (uploads === 1) return unavailable("Upload unavailable");
      if (uploads === 2) {
        ticket.attachments.push({
          id: 1,
          active: true,
          filename: "ready.pdf",
          size: 9,
          line_ids: [],
        });
        failRefresh = true;
        return reply({ attachment_id: 1, duplicate: false });
      }
      await new Promise((resolve) => {
        release = resolve;
      });
      return route.abort().catch(() => {});
    }
    if (failRefresh) return unavailable("Refresh unavailable");
    return reply(ticket);
  });
  await page.goto(testOrigin + "/dashboard?ticket=1");
  const queue = page.locator(".inline-upload");
  const pick = async (name) =>
    page
      .locator("input[type=file]")
      .first()
      .setInputFiles({
        name,
        mimeType: "application/pdf",
        buffer: Buffer.from("synthetic"),
      });
  const remove = queue.getByRole("button", { name: "Remove", exact: true });
  const cancel = queue.getByRole("button", {
    name: "Cancel unfinished uploads",
    exact: true,
  });
  const alert = queue
    .getByRole("alert")
    .filter({ hasText: "Cancellation unavailable" });
  await pick("synthetic.pdf");
  await queue.getByRole("button", { name: "Retry", exact: true }).waitFor();
  await remove.click();
  await alert.waitFor();
  if ((await queue.locator(".upload-item").count()) !== 1)
    throw Error("Lost job after failed cancellation");
  await remove.click();
  await queue.locator(".upload-item").waitFor({ state: "hidden" });
  await queue.getByRole("button", { name: "Done" }).click();
  await pick("ready.pdf");
  await queue.getByText("Ready", { exact: true }).waitFor();
  await queue
    .getByRole("alert")
    .filter({ hasText: "Refresh unavailable" })
    .waitFor();
  if (await queue.getByRole("button", { name: "Retry" }).count())
    throw Error("Successful upload offered for retry");
  failRefresh = false;
  await queue.getByRole("button", { name: "Refresh" }).click();
  await queue.waitFor({ state: "hidden" });
  await pick("cancel.pdf");
  await queue
    .locator(".upload-item")
    .getByText(/^(Uploading|Checking)$/)
    .waitFor();
  await cancel.click();
  await queue.getByRole("button", { name: "Keep uploading" }).waitFor();
  if (removals !== 2) throw Error("Unconfirmed cancellation");
  await cancel.click();
  await alert.waitFor();
  await cancel.click();
  await queue.waitFor({ state: "hidden" });
  await page
    .locator(".file-list")
    .getByText("ready.pdf", { exact: true })
    .waitFor();
  if (uploads !== 3 || removals !== 4) throw Error("Unexpected retry count");
};

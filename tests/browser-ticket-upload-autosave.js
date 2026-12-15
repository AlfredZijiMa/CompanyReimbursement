const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  let ticket = {
    id: 1,
    claimant_id: 1,
    claimant: "Applicant",
    department: "Test",
    status: "Draft",
    title: "1-Applicant-Others",
    claim_type: "Others",
    revision: 1,
    workflow_revision: 0,
    claimed_amount: "0.00",
    permissions: { edit: true },
    lines: [],
    attachments: [],
    uploads: [],
    events: [],
    tasks: [],
    batches: [],
    payments: [],
    signatures: [],
  };
  let failSave = true,
    saves = 0,
    queuedLine,
    replacement;
  const names = [];
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    let json = {};
    if (path.endsWith("/me"))
      json = { id: 1, username: "Applicant", roles: [], permissions: [] };
    else if (path.endsWith("/csrf")) json = { token: "test" };
    else if (path.endsWith("/notifications")) json = { items: [], unread: 0 };
    else if (path.endsWith("/tickets/1")) {
      if (req.method() === "POST") {
        saves++;
        if (failSave)
          return route.fulfill({
            status: 409,
            json: { error: { message: "Draft save failed" } },
          });
        ticket = {
          ...ticket,
          ...req.postDataJSON(),
          revision: ticket.revision + 1,
        };
      }
      json = ticket;
    } else if (path.endsWith("/uploads")) {
      const data = req.postDataJSON();
      if (data.revision !== ticket.revision)
        throw Error("Stale queue revision");
      queuedLine = data.line_ids[0];
      replacement = data.replaces_id;
      names.push(data.filename);
      json = { id: "test-job-" + names.length };
    } else if (path.includes("/uploads/test-job-")) {
      const id = Number(path.split("-").pop());
      if (id !== 4)
        ticket.attachments.push({
          id,
          filename: names[id - 1],
          active: 1,
          line_ids: [],
        });
      ticket.revision++;
      json = { attachment_id: id === 4 ? 2 : id, duplicate: id === 4 };
    } else if (path.endsWith("/files/2")) {
      const data = req.postDataJSON();
      if (!data.remove || data.revision !== ticket.revision)
        throw Error("Incorrect removal");
      ticket.attachments = ticket.attachments.filter((a) => a.id !== 2);
      ticket.revision++;
      json = ticket;
    } else if (path.endsWith("/tickets"))
      json = { tickets: [], counts: {}, total: 0 };
    return route.fulfill({ json });
  });
  await page.goto(testOrigin + "/dashboard?ticket=1");
  const add = page.getByRole("button", { name: "+ Add expense" });
  await add.waitFor();
  if (await add.isDisabled()) throw Error("An expense requires an attachment");

  const firstDrawer = page.getByRole("region", { name: "Upload files" });
  const zone = page.locator(".support-drop");
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(["receipt"], "base.png", { type: "image/png" }),
    );
    return transfer;
  });
  await zone.dispatchEvent("dragenter", { dataTransfer });
  await zone.getByText("Release to upload").waitFor();
  await zone
    .getByText("Release to upload", { exact: true })
    .dispatchEvent("dragenter", { dataTransfer });
  await zone.dispatchEvent("dragleave", { dataTransfer });
  if ((await zone.getAttribute("data-dragging")) !== "true")
    throw Error("Highlight lost inside the drop zone");
  await zone
    .getByText("Release to upload", { exact: true })
    .dispatchEvent("dragleave", { dataTransfer });
  await zone.getByText("Choose files or drop them here").waitFor();
  await zone.dispatchEvent("dragenter", { dataTransfer });
  await zone.dispatchEvent("dragover", { dataTransfer });
  await zone.dispatchEvent("drop", { dataTransfer });
  await zone.getByText("Choose files or drop them here").waitFor();
  await dataTransfer.dispose();
  await page
    .getByRole("list", { name: "Supporting files" })
    .getByText("base.png", { exact: true })
    .waitFor();
  await firstDrawer.waitFor({ state: "hidden" });
  await add.click();
  await page.getByRole("checkbox", { name: "base.png" }).check();
  if (
    !(await page
      .getByRole("button", { name: "Save draft", exact: true })
      .isDisabled())
  )
    throw Error("Incomplete expense can be saved");
  await page.getByLabel("Date", { exact: true }).fill("2026-12-01");
  const money = page.locator(".expense-money");
  const currency = money.getByRole("combobox", { name: "Currency" });
  if ((await currency.inputValue()) !== "HKD")
    throw Error("Unexpected default currency");
  await money.getByLabel("HKD amount").fill("120");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const codeBox = await currency.boundingBox();
    const amountBox = await money.getByLabel("HKD amount").boundingBox();
    const dateBox = await page
      .getByLabel("Date", { exact: true })
      .boundingBox();
    if (
      codeBox.y !== amountBox.y ||
      amountBox.x < codeBox.x + codeBox.width - 1 ||
      amountBox.x + amountBox.width > width ||
      dateBox.y <= amountBox.y
    )
      throw Error("Currency and amount must fit together above the date");
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await currency.selectOption("other");
  await money.getByLabel("Currency code").fill("NZD");
  await money.getByLabel("Original amount").fill("25.50");
  await currency.selectOption("USD");
  if ((await money.getByLabel("Original amount").inputValue()) !== "25.50")
    throw Error("Lost foreign amount");
  await page.locator(".fx-fields input").first().fill("7.8");
  await page
    .getByLabel(/Exchange-rate proof file/)
    .selectOption({ label: "base.png" });
  await page.getByLabel(/Rate note/).fill("Synthetic receipt");
  const description = page.locator(".expense-columns fieldset textarea");
  await description.fill("Taxi fare");
  const open = page.getByRole("button", { name: "Upload files", exact: true });
  const chooser = page.waitForEvent("filechooser");
  await open.click();
  await (
    await chooser
  ).setFiles({
    name: "not-saved.png",
    mimeType: "image/png",
    buffer: Buffer.from("test"),
  });
  await page
    .getByRole("alert")
    .filter({ hasText: "Draft save failed" })
    .waitFor();
  if (
    (await description.inputValue()) !== "Taxi fare" ||
    (await page.getByRole("dialog").count())
  )
    throw Error("Failed save lost edits or opened the uploader");
  failSave = false;
  const nextChooser = page.waitForEvent("filechooser");
  await open.click();
  const drawer = page.getByRole("region", { name: "Upload files" });
  await (
    await nextChooser
  ).setFiles(
    ["receipt.png", "ticket.png", "copy.png"].map((name) => ({
      name,
      mimeType: "image/png",
      buffer: Buffer.from("synthetic receipt"),
    })),
  );
  const files = page.getByRole("list", { name: "Supporting files" });
  await files.getByText("ticket.png", { exact: true }).waitFor();
  await drawer.waitFor({ state: "hidden" });
  const reused = files
    .getByRole("listitem")
    .filter({ has: page.getByText("receipt.png", { exact: true }) });
  if (await reused.getByRole("checkbox").isChecked())
    throw Error("Ticket-level upload unexpectedly linked a receipt");
  await reused.getByRole("button", { name: /^Remove/ }).click();
  await page
    .getByRole("dialog", { name: "Confirm action" })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  await reused.waitFor({ state: "hidden" });
  if (
    ticket.lines[0].currency !== "USD" ||
    ticket.lines[0].original_amount !== "25.50"
  )
    throw Error("Saved expense has the wrong currency or amount");
  const rows = page
    .getByRole("list", { name: "Supporting files" })
    .getByRole("listitem");
  if (
    (await rows.count()) !== 2 ||
    saves !== 2 ||
    ticket.lines[0].receipt_ids?.[0] !== 1 ||
    queuedLine !== undefined ||
    ticket.lines[0].description !== "Taxi fare"
  )
    throw Error("Upload did not use the newly saved expense");
  await page.reload();
  await add.waitFor();
  if (await add.isDisabled())
    throw Error("Reopened draft with two receipts cannot add an expense");
  const first = rows.filter({
    has: page.getByText("base.png", { exact: true }),
  });
  if (
    !(
      await first.getByRole("link", { name: /^Preview/ }).getAttribute("href")
    ).includes("view=1")
  )
    throw Error("Wrong preview link");
  if (
    !(
      await first.getByRole("link", { name: /^Download/ }).getAttribute("href")
    ).endsWith("/files/1")
  )
    throw Error("Wrong download link");
  await first.getByRole("button", { name: /^Remove/ }).click();
  await page
    .getByRole("dialog", { name: "Confirm action" })
    .getByRole("button", { name: "Cancel" })
    .click();
  await page.setViewportSize({ width: 390, height: 844 });
  if (
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    )
  )
    throw Error("Attachments overflow mobile viewport");
  const replacing = page.waitForEvent("filechooser");
  await first.getByRole("button", { name: /^Replace/ }).click();
  const picker = await replacing;
  if (picker.isMultiple()) throw Error("Replacement accepts multiple files");
  await picker.setFiles({
    name: "revised.png",
    mimeType: "image/png",
    buffer: Buffer.from("new fixture"),
  });
  await rows.getByText("revised.png", { exact: true }).waitFor();
  await drawer.waitFor({ state: "hidden" });
  await add.click();
  if (await page.getByRole("checkbox", { name: "revised.png" }).isChecked())
    throw Error("New expense inherited a receipt");
  await description.fill("Second expense");
  if ((await description.inputValue()) !== "Second expense")
    throw Error("Expense details are not editable");
  if (replacement !== 1) throw Error("Wrong replacement target");
};

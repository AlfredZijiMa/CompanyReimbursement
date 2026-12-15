const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page, attachScan = true) => {
  let rows = [1, 2, 3].map((id) => ({
    id,
    revision: 4,
    ticket_number: "demo-" + id,
    claimant: "Applicant",
    title: "Expense " + id,
    approved_amount: "100.00",
    status: "Awaiting payment",
  }));
  const writes = [];

  let historyFile = null;
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let json = { ok: true, token: "csrf" };
    if (path.endsWith("/auth/me"))
      json = {
        id: 9,
        username: "Test dispatcher",
        roles: ["EMPLOYEE"],
        permissions: ["PAYOUT_LOW"],
      };
    if (path.endsWith("/batches"))
      json = {
        batches: writes.length
          ? [
              {
                id: 7,
                week: "2026-11-30",
                operator: "Test dispatcher",
                reports: [
                  {
                    id: 9,
                    version: 1,
                    created_at: "2026-12-01 01:00:00",
                    archived: false,
                  },
                ],
              },
            ]
          : [],
        dispatch: rows,
      };
    if (path.endsWith("/reports/1/signed-file")) {
      const req = route.request();
      const form = await new Response(req.postDataBuffer(), {
        headers: { "Content-Type": req.headers()["content-type"] },
      }).formData();
      historyFile = { filename: form.get("signed_report").name, url: path };
    }
    if (path.endsWith("/reports/1") || path.endsWith("/reports/1/signed-file"))
      json = {
        batch: { week: "2026-11-30", operator: "Test dispatcher" },
        rows: [
          {
            id: 1,
            title: "Receipt",
            claimant: "Applicant",
            approved_amount: "100.00",
            status: "Paid",
          },
        ],
        version: 1,
        total: "100.00",
        created_at: "2026-12-01 01:00:00",
        can_attach_signed_report: !historyFile,
        signed_report: historyFile,
      };
    if (path.endsWith("/reports/1/archive"))
      throw Error("Unexpected manual archive");
    if (path.endsWith("/collections")) {
      const req = route.request();
      let data;
      if (attachScan) {
        const form = await new Response(req.postDataBuffer(), {
          headers: { "Content-Type": req.headers()["content-type"] },
        }).formData();
        if (form.get("signed_report")?.name !== "signed.pdf")
          throw Error("Scan missing from confirmed submission");
        data = JSON.parse(form.get("confirmation"));
      } else data = req.postDataJSON();
      writes.push(data);
      rows = rows.filter((row) => !data.tickets.some((t) => t.id === row.id));
      json = { paid: data.tickets.length };
    }
    return route.fulfill({ json });
  });
  await page.goto(testOrigin + "/reports");
  const all = page.getByRole("checkbox", { name: "Check all" }),
    submit = page.getByRole("button", { name: "Submit", exact: true });
  await submit.waitFor();
  await page
    .locator(".dispatch-heading")
    .getByRole("button", { name: "Print payment signature sheet" })
    .waitFor();
  const signedFile = page.getByLabel("Signed weekly report (optional)", {
    exact: true,
  });
  const zone = page.locator(".signed-report-zone");
  const uploadBox = await zone.boundingBox(),
    uploadTitle = await page
      .locator(".signed-report-picker > strong")
      .boundingBox();
  const panel = await page.locator(".signed-report-picker").boundingBox();
  if (
    uploadBox.height < 140 ||
    uploadBox.width < panel.width - 2 ||
    Math.abs(uploadTitle.x - panel.x) > 2 ||
    uploadTitle.y + uploadTitle.height > uploadBox.y
  )
    throw Error(
      "The signed report title must sit above a tall, full-width drop zone",
    );
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    zone.click(),
  ]);
  await chooser.setFiles({
    name: "signed.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-"),
  });
  const staged = page.locator(".signed-file-ready");
  await staged.waitFor();
  await page.locator(".signed-report-picker button").click();
  if ((await signedFile.inputValue()) || writes.length)
    throw Error("Removing an optional scan must only clear the picker");
  if (attachScan) {
    const transfer = await page.evaluateHandle(() => {
      const data = new DataTransfer();
      data.items.add(
        new File(["%PDF-"], "signed.pdf", { type: "application/pdf" }),
      );
      return data;
    });
    await zone.dispatchEvent("dragover", { dataTransfer: transfer });
    await zone.getByText("Release to attach signed report").waitFor();
    await zone.dispatchEvent("dragleave", { dataTransfer: transfer });
    await zone
      .getByText("Click to choose or drop a signed report here")
      .waitFor();
    await zone.dispatchEvent("dragover", { dataTransfer: transfer });
    await zone.dispatchEvent("drop", { dataTransfer: transfer });
    await staged.filter({ hasText: "signed.pdf" }).waitFor();
    await transfer.dispose();
  }
  const table = page.locator(".dispatch-report table"),
    badges = table.locator("tbody .workflow-status");
  if (
    !(await table
      .getByRole("columnheader")
      .last()
      .getByRole("checkbox")
      .count()) ||
    !(await table
      .locator("tbody tr")
      .first()
      .getByRole("cell")
      .last()
      .getByRole("checkbox")
      .count())
  )
    throw Error("Collection checkbox must be last");
  if (!(await submit.isDisabled())) throw Error("Empty submission enabled");
  await all.check();
  await all.uncheck();
  await all.check();
  await page.getByRole("checkbox", { name: "Collected for demo-2" }).uncheck();
  if (
    (await badges.allTextContents()).map((s) => s.trim()).join("|") !==
    "Collected (pending submission)|Awaiting payment|Collected (pending submission)"
  )
    throw Error("Incorrect collection labels");
  if (
    !(await all.evaluate((e) => e.indeterminate)) ||
    writes.length ||
    (await page.getByRole("dialog").count())
  )
    throw Error("Selection mismatch");
  await page.emulateMedia({ media: "print" });
  await page.getByRole("columnheader", { name: "Paper signature" }).waitFor();
  if (
    (await badges.first().isVisible()) ||
    (await table
      .getByRole("cell", { name: "Awaiting payment", exact: true })
      .count()) !== 3
  )
    throw Error("Print must show recorded payment statuses");
  if ((await submit.isVisible()) || (await all.isVisible()))
    throw Error("Printed editing controls");
  await page.emulateMedia({ media: "screen" });
  await submit.click();
  await page.getByRole("button", { name: "Cancel" }).click();
  if (writes.length || (await staged.isVisible()) !== attachScan)
    throw Error(
      "Cancelled submission must preserve the selected file and tickets",
    );
  await submit.click();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await page.getByText("2 tickets marked Paid.").waitFor();
  await page.getByRole("checkbox", { name: "Collected for demo-2" }).waitFor();
  if (
    writes.length !== 1 ||
    !writes[0].signed_and_collected ||
    writes[0].tickets.map((t) => t.id).join(",") !== "1,3" ||
    !(await submit.isDisabled())
  )
    throw Error("Wrong submitted selection");
  await page.getByRole("link", { name: "Report history", exact: true }).click();
  await page.getByLabel("Search", { exact: true }).fill("unmatched");
  await page.getByText("No matching reports.").waitFor();
  await page.getByLabel("Search", { exact: true }).fill("Test dispatcher");
  await page.getByLabel("Created through").fill("2026-11-30");
  await page.getByText("No matching reports.").waitFor();
  await page.getByLabel("Created through").fill("2026-12-01");
  await page.getByLabel("Created from").fill("2026-12-01");
  const history = page.locator(".report-history");
  if (
    (await page.locator(".dispatch-report").count()) ||
    (await page.getByRole("button", { name: "Archive report" }).count())
  )
    throw Error("History includes dispatch or archive actions");
  const rowToggle = page.getByRole("button", { name: "#9 · v1", exact: true });
  await rowToggle.click();
  await page.locator(".a4-report").getByText("HKD 100.00").waitFor();
  await history.getByLabel("Signed weekly report (optional)").setInputFiles({
    name: "historical.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-"),
  });
  await history.getByRole("button", { name: "Attach signed copy" }).click();
  await history
    .getByRole("link", { name: /Download signed report.*historical.pdf/ })
    .waitFor();
  const preview = history.getByRole("link", {
    name: /Preview signed report.*historical.pdf/,
  });
  const previewUrl = await preview.getAttribute("href");
  await page.context().route("**/signed-file?view=1&lang=*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "Signed report preview",
    }),
  );
  const [tab] = await Promise.all([
    page.waitForEvent("popup"),
    preview.click(),
  ]);
  await tab.getByText("Signed report preview").waitFor();
  if (
    new URL(tab.url()).pathname !== historyFile.url ||
    !previewUrl.includes("?view=1")
  )
    throw Error("Incorrect signed report preview");
  await tab.close();
  if (
    writes.length !== 1 ||
    (await history.locator("input[type=file]").count())
  )
    throw Error("History attachment must only fill the missing signed copy");
  await rowToggle.click();
  if (await page.locator(".a4-report").count())
    throw Error("Report did not collapse");
  await page.getByRole("button", { name: "Print preview" }).click();
  await page.locator(".a4-report .report-payment").getByText("☑").waitFor();
  if (!(await page.getByRole("button", { name: "Print A4" }).isVisible()))
    throw Error("Archived report cannot be printed");
  await page.emulateMedia({ media: "print" });
  if (
    !(await page.locator(".a4-report .report-payment").isVisible()) ||
    (await history.isVisible())
  )
    throw Error("Incorrect printed report");
};

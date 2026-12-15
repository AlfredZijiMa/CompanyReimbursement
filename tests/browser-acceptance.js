const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  const base = testOrigin,
    contexts = [],
    users = {},
    errors = [],
    checks = [];
  const check = (ok, msg) => {
    if (!ok) throw new Error(msg);
  };
  const open = async (name, path = "/dashboard") => {
    let p = users[name];
    if (!p) {
      const c = await page.context().browser().newContext();
      contexts.push(c);
      p = await c.newPage();
      users[name] = p;
      p.setDefaultTimeout(6000);
      p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(base);
      await p.getByLabel("Username", { exact: true }).fill(name);
      await p
        .getByLabel("Password", { exact: true })
        .fill(process.env.FACET_TEST_LOGIN);
      await p.getByRole("button", { name: "Sign in", exact: true }).click();
      await p.locator(".account-trigger").waitFor();
    }
    await p.goto(base + path);
    return p;
  };
  const ticket = async (name, id) => {
    const p = await open(name, "/dashboard?ticket=" + id);
    await p.locator(".ticket-detail").waitFor();
    return p;
  };
  const read = async (p, id) =>
    (await p.request.get(base + "/api/v1/tickets/" + id)).json();
  const save = async (p, path) => {
    const wait = p.waitForResponse(
      (r) => r.url().endsWith(path) && r.request().method() === "POST",
    );
    await p
      .locator(".action-form")
      .getByRole("button", { name: "Save", exact: true })
      .click();
    const r = await wait;
    check(r.ok(), await r.text());
    await p.locator(".action-form").waitFor({ state: "hidden" });
  };
  const post = async (p, path, data) => {
    const csrf = await (await p.request.get(base + "/api/v1/auth/csrf")).json();
    return p.request.post(base + "/api/v1" + path, {
      data,
      headers: { "X-CSRF-Token": csrf.token },
    });
  };
  const imageFile = async (p, name) =>
    p
      .locator(".ticket-detail input[type=file]")
      .evaluate(async (input, name) => {
        const canvas = document.createElement("canvas");
        canvas.width = 5;
        canvas.height = 5;
        canvas.getContext("2d").fillRect(0, 0, 5, 5);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve));
        const dt = new DataTransfer();
        dt.items.add(new File([blob], name, { type: "image/png" }));
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }, name);
  try {
    let p = await ticket("accountant", 1);
    for (const week of ["2026-11-12", "2026-11-19"]) {
      await p
        .getByRole("button", { name: "Allocate / roll over", exact: true })
        .click();
      await p
        .locator(".action-form")
        .getByLabel("Week", { exact: true })
        .fill(week);
      await p
        .locator(".action-form")
        .getByRole("combobox", { name: /^Payout operator/ })
        .selectOption("6");
      await save(p, "/batch");
    }
    let t = await read(p, 1),
      active = t.batches.find((b) => b.active),
      old = t.batches.find((b) => !b.active);
    check(
      active && old && active.batch_id !== old.batch_id,
      "Rollover membership",
    );
    const historic = await (
      await p.request.get(base + `/api/v1/batches/${old.batch_id}/reports/1`)
    ).json();
    check(
      historic.rows.length === 1 && historic.total === "500.00",
      "Historical report changed",
    );
    const duplicate = await post(p, "/tickets/1/batch", {
      revision: t.revision,
      week: "2026-11-19",
      operator_id: 6,
    });
    check(duplicate.status() === 409, "Duplicate batch accepted");
    await p
      .getByRole("button", { name: "Verify paper signature", exact: true })
      .click();
    await p
      .locator(".action-form")
      .getByLabel("Date", { exact: true })
      .fill("2026-11-12");
    await p
      .locator(".action-form")
      .getByLabel("Reference", { exact: true })
      .fill("synthetic signature");
    await save(p, "/signature");
    p = await ticket("payout", 1);
    await p
      .getByRole("button", { name: "Record payment attempt", exact: true })
      .click();
    const f = p.locator(".action-form");
    await f.getByLabel("Payment method").selectOption("Cash");
    await f.getByLabel("Date", { exact: true }).fill("2026-11-12");
    await f.getByLabel("Reference", { exact: true }).fill("synthetic cash");
    await f.getByLabel("Confirmed cash handover", { exact: true }).check();
    await f
      .getByLabel("Evidence / reference", { exact: true })
      .fill("synthetic receipt");
    await save(p, "/payment");
    t = await read(p, 1);
    check(t.status === "Paid" && t.payments.length === 1, "Cash not settled");
    checks.push("weekly allocation/rollover/history and confirmed cash");
    p = await open("accountant", "/reports?tab=history");
    const report = p
      .locator(".report-history-table tbody tr")
      .filter({ hasText: "2026-12-07" });
    await report.getByRole("button", { name: "Print preview" }).first().click();
    await p.locator(".a4-report tbody tr").nth(79).waitFor();
    check(
      (await p.locator(".a4-report tbody tr").count()) === 80,
      "Long report rows missing",
    );
    await p.pdf({
      path: "artifacts/weekly-report-80-rows.pdf",
      format: "A4",
      preferCSSPageSize: true,
      printBackground: true,
    });
    checks.push("80-row A4 report generated");
    p = await ticket("employee", 3);
    // Failed save retains edits; discard really discards; Save and close persists.
    const company = (p) => p.getByRole("combobox", { name: /Company/ });
    const previous = await company(p).inputValue();
    await company(p).selectOption(previous === "2" ? "1" : "2");
    await p.getByRole("button", { name: /My reimbursements/ }).click();
    await p.route("**/api/v1/tickets/3", async (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 503,
            json: { error: { message: "Synthetic save failure" } },
          })
        : route.continue(),
    );
    await p
      .getByRole("dialog")
      .getByRole("button", { name: "Save", exact: true })
      .click();
    await p.getByRole("dialog").getByRole("alert").waitFor();
    check(await p.getByRole("dialog").isVisible(), "Failed save closed dialog");
    await p.unroute("**/api/v1/tickets/3");
    await p
      .getByRole("dialog")
      .getByRole("button", { name: "Discard", exact: true })
      .click();
    p = await ticket("employee", 3);
    check(
      (await company(p).inputValue()) === previous,
      "Discard saved changes",
    );
    await company(p).selectOption(previous === "2" ? "1" : "2");
    await p.getByRole("button", { name: /My reimbursements/ }).click();
    await p
      .getByRole("dialog")
      .getByRole("button", { name: "Save", exact: true })
      .click();
    await p.locator(".ticket-detail").waitFor({ state: "hidden" });
    checks.push("Save/Discard failure and success");
    // Interrupt byte upload, then reload and resume the exact persisted job.
    p = await ticket("employee", 3);
    await p.route("**/uploads/*", (route) => route.abort("failed"));
    await p.getByRole("button", { name: /^Replace · / }).click();
    await imageFile(p, "resume-receipt.png");
    await p
      .locator(".inline-upload")
      .getByText("Failed", { exact: true })
      .waitFor();
    await p.unroute("**/uploads/*");
    p.once("dialog", (d) => d.accept());
    await p.reload();
    await p
      .getByRole("button", { name: /^Reselect file and retry · / })
      .click();
    await imageFile(p, "resume-receipt.png");
    await p
      .getByRole("list", { name: "Supporting files" })
      .getByText("resume-receipt.png", { exact: true })
      .waitFor();
    await p.locator(".inline-upload").waitFor({ state: "hidden" });
    t = await read(p, 3);
    check(
      t.uploads.length === 0 &&
        t.attachments.filter((a) => a.active).length === 1,
      "Upload reload recovery",
    );
    // Select a different active employee, not configured default HR.
    await p.getByRole("combobox", { name: /^Arranger/ }).fill("outsider");
    await p.getByRole("option", { name: /outsider/i }).click();
    await p.getByRole("button", { name: "Save draft", exact: true }).click();
    await p.getByRole("button", { name: "Submit", exact: true }).click();
    await p
      .locator('.status[data-status="Pending approval"]')
      .first()
      .waitFor();
    p = await open("outsider");
    await p.getByRole("button", { name: /^Notifications/ }).click();
    await p.getByRole("button", { name: /Action required.*Arranger/ }).click();
    await p
      .getByRole("button", { name: "Approve \u00b7 Arranger", exact: true })
      .waitFor();
    check(
      (await read(p, 3)).tasks.find((x) => x.node === "Arranger")
        .assignees[0] === 7,
      "Selected Arranger not assigned",
    );
    checks.push("upload reload recovery, Arranger and notification deep link");
    // Commit a create but deliberately lose the response; reload retries same key.
    p = await open("employee");
    let created;
    await p.route("**/api/v1/tickets", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      created = await response.json();
      await route.abort("failed");
    });
    await p.getByRole("button", { name: "+ New ticket", exact: true }).click();
    await p.getByRole("alert").waitFor();
    await p.unroute("**/api/v1/tickets");
    await p.reload();
    await p.getByRole("button", { name: "+ New ticket", exact: true }).click();
    await p
      .locator("h1.ticket-name")
      .getByText("#" + created.draft_number, { exact: true })
      .or(
        p.getByRole("heading", {
          name: "#" + created.draft_number,
          exact: true,
        }),
      )
      .first()
      .waitFor();
    checks.push("lost-create response plus full reload");
    p = await open("executive", "/analytics");
    await p.getByText("Company-wide", { exact: true }).waitFor();
    await p.getByRole("button", { name: "Apply", exact: true }).click();
    await p.getByText("Company-wide", { exact: true }).waitFor();
    p = await open("accountant", "/analytics");
    await p.getByText("Authorized departments", { exact: true }).waitFor();
    await p.setViewportSize({ width: 375, height: 812 });
    check(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "Analytics mobile overflow",
    );
    checks.push("analytics roles and mobile");
    check(!errors.length, errors.join(";"));
    return { passed: true, checks, pageErrors: errors };
  } finally {
    for (const c of contexts) await c.close();
  }
};

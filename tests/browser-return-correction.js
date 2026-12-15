const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  const base = testOrigin,
    contexts = [],
    users = {},
    errors = [],
    results = [];
  const check = (ok, message) => {
    if (!ok) throw new Error(message);
  };
  const open = async (name, id) => {
    let p = users[name];
    if (!p) {
      const c = await page.context().browser().newContext();
      contexts.push(c);
      p = await c.newPage();
      p.setDefaultTimeout(5000);
      users[name] = p;
      p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(base);
      await p.getByLabel("Username", { exact: true }).fill(name);
      await p
        .getByLabel("Password", { exact: true })
        .fill(process.env.FACET_TEST_LOGIN);
      await p.getByRole("button", { name: "Sign in", exact: true }).click();
      await p.locator("#main-navigation").waitFor();
    }
    await p.goto(base + "/dashboard?ticket=" + id);
    await p.locator(".ticket-detail").waitFor();
    return p;
  };
  const read = async (p, id) =>
    (await p.request.get(base + "/api/v1/tickets/" + id)).json();
  const click = async (p, name, path, form = false) => {
    const pending = p.waitForResponse(
      (r) => r.url().endsWith(path) && r.request().method() === "POST",
    );
    await (form ? p.locator(".action-form") : p)
      .getByRole("button", { name, exact: true })
      .click();
    if (path === "/decision" && !form)
      await p
        .getByRole("dialog")
        .getByRole("button", { name: /^Confirm/ })
        .click();
    const r = await pending;
    const t = await r.json();
    check(r.ok(), name + ": " + JSON.stringify(t));
    return t;
  };
  const current = (t, node) =>
    t.tasks.find(
      (x) => x.workflow_revision === t.workflow_revision && x.node === node,
    );
  const approve = async (actor, id, node) =>
    click(
      await open(actor, id),
      node === "Final Accounting"
        ? "Confirm ready for payment \u00b7 " + node
        : "Approve \u00b7 " + node,
      "/decision",
    );
  const sendBack = async (actor, id, field, reason) => {
    const p = await open(actor, id);
    await p.getByRole("button", { name: "Return", exact: true }).click();
    const f = p.locator(".action-form");
    check(
      await p
        .getByText(
          "Approval restarts from the first step when the applicant resubmits.",
          { exact: true },
        )
        .isVisible(),
      "Missing restart notice",
    );
    check(
      (await f.getByText("Affected review nodes").count()) === 0,
      "Review selection still offered",
    );
    await f.getByLabel("Return reason", { exact: true }).selectOption("other");
    await f.getByLabel("Explain the reason", { exact: true }).fill(reason);
    if (!["lines", "attachments"].includes(field))
      await f.getByLabel(field, { exact: true }).check();
    return click(p, "Confirm return for changes", "/decision", true);
  };
  const post = async (p, id, path, data) => {
    const csrf = await (await p.request.get(base + "/api/v1/auth/csrf")).json();
    return p.request.post(base + "/api/v1/tickets/" + id + path, {
      data,
      headers: { "X-CSRF-Token": csrf.token },
    });
  };
  const preserved = (before, after) => {
    for (const event of before.events)
      check(
        JSON.stringify(after.events.find((e) => e.id === event.id)) ===
          JSON.stringify(event),
        "Historical event changed",
      );
    for (const task of before.tasks)
      check(
        JSON.stringify(after.tasks.find((t) => t.id === task.id)) ===
          JSON.stringify(task),
        "Historical task changed",
      );
  };
  try {
    for (const [id, kind, node, actor] of [
      [1, "Others", "Department Head", "head"],
      [2, "Trip / Car", "HR", "hr"],
      [3, "Commuting", "Arranger", "hr"],
    ]) {
      let p = await open("employee", id);
      let t = await click(p, "Submit", "/submit");
      t = await approve(actor, id, node);
      const returned = await sendBack(
        "accountant",
        id,
        "lines",
        "Correct stationery amount",
      );
      check(
        returned.status === "Returned" &&
          returned.return_scope.fields.includes("attachments") &&
          !returned.return_scope.line_ids.length,
        "Missing correction scope",
      );
      p = await open("employee", id);
      check(
        await p
          .locator(".notice")
          .getByText("Correct stationery amount", { exact: true })
          .isVisible(),
        "Return reason missing",
      );
      check(
        (await p
          .getByRole("textbox", { name: "Title", exact: true })
          .count()) === 0 &&
          (await p.getByRole("combobox", { name: /^Type/ }).isDisabled()),
        "Scope controls editable",
      );
      check(
        await p
          .getByRole("button", { name: "+ Add expense", exact: true })
          .isEnabled(),
        "Returned applicant cannot add an expense",
      );
      let r = await post(p, id, "", {
        revision: returned.revision,
        title: "Forbidden title",
        claim_type: kind,
        lines: returned.lines,
      });
      check(r.status() === 403, "Out-of-scope title accepted");
      r = await post(p, id, "/delete", { revision: returned.revision });
      check(r.status() === 409, "Returned ticket deletable");
      check(
        (await read(p, id)).revision === returned.revision,
        "Rejected operation changed revision",
      );
      await p.getByLabel("HKD amount", { exact: true }).fill("975.00");
      check(
        await p
          .getByRole("button", { name: "Resubmit", exact: true })
          .isDisabled(),
        "Dirty correction can submit",
      );
      await click(p, "Save draft", "/tickets/" + id);
      t = await click(p, "Resubmit", "/submit");
      check(
        t.id === id &&
          t.workflow_revision === 2 &&
          t.claimed_amount === "975.00" &&
          !t.return_scope,
        "Resubmission identity/amount/scope incorrect",
      );
      check(
        current(t, node).status === "Pending",
        "Earlier approval did not reopen",
      );
      check(
        current(t, "Accounting").status === "Waiting" &&
          current(t, "Executive").status === "Waiting" &&
          current(t, "Final Accounting").status === "Waiting",
        "Dependent stages not reset",
      );
      preserved(returned, t);
      check(
        t.events.some(
          (e) => e.kind === "RESUBMITTED" && e.payload.workflow_revision === 2,
        ),
        "Resubmission audit missing",
      );
      await approve(actor, id, node);
      await approve("accountant", id, "Accounting");
      await approve("executive", id, "Executive");
      if (id === 1) {
        const back = await sendBack(
          "accountant",
          id,
          "Company",
          "Correct the company",
        );
        check(
          back.return_scope.all_reviews,
          "Company return must reopen all reviews",
        );
        p = await open("employee", id);
        check(
          await p.getByLabel("HKD amount", { exact: true }).isEnabled(),
          "Expense correction unavailable",
        );
        await p
          .getByRole("combobox", { name: /Company/ })
          .selectOption({ label: "FACET Atelier" });
        await click(p, "Save draft", "/tickets/" + id);
        t = await click(p, "Resubmit", "/submit");
        preserved(back, t);
        check(
          t.workflow_revision === 3 &&
            current(t, node).status === "Pending" &&
            current(t, "Accounting").status === "Waiting",
          "Full review restart failed",
        );
        check(
          t.tasks
            .filter((x) => x.workflow_revision === 3)
            .every(
              (x) => !x.carried_from && !x.decision_actor && !x.decided_at,
            ),
          "Full restart carries old decisions",
        );
        await approve(actor, id, node);
        await approve("accountant", id, "Accounting");
        await approve("executive", id, "Executive");
      }
      if (id === 2) {
        const back = await sendBack(
          "accountant",
          id,
          "attachments",
          "Replace the receipt image",
        );
        const originalFile = back.attachments.find((a) => a.active);
        p = await open("employee", id);
        await p.getByRole("button", { name: /^Replace · / }).click();
        const uploaded = p.waitForResponse(
          (r) =>
            /\/uploads\/[^/]+$/.test(r.url()) &&
            r.request().method() === "POST",
        );
        await p
          .locator(".ticket-detail input[type=file]")
          .evaluate(async (input) => {
            const canvas = document.createElement("canvas");
            canvas.width = 4;
            canvas.height = 4;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "blue";
            ctx.fillRect(0, 0, 4, 4);
            const blob = await new Promise((resolve) =>
              canvas.toBlob(resolve, "image/png"),
            );
            const dt = new DataTransfer();
            dt.items.add(
              new File([blob], "corrected-receipt.png", { type: "image/png" }),
            );
            input.files = dt.files;
            input.dispatchEvent(new Event("change", { bubbles: true }));
          });
        check((await uploaded).ok(), "Replacement upload failed");
        await p
          .getByRole("list", { name: "Supporting files" })
          .getByText("corrected-receipt.png", { exact: true })
          .waitFor();
        await p.locator(".inline-upload").waitFor({ state: "hidden" });
        t = await click(p, "Resubmit", "/submit");
        preserved(back, t);
        const replacement = t.attachments.find(
          (a) => a.replaces_id === originalFile.id && a.active,
        );
        check(
          replacement &&
            !t.attachments.find((a) => a.id === originalFile.id).active,
          "Receipt lineage lost",
        );
        await p.getByText(/^Retained original/).waitFor();
        check(
          (
            await p.request.get(
              base + "/api/v1/tickets/" + id + "/files/" + originalFile.id,
            )
          ).ok(),
          "Submitted original no longer accessible",
        );
        check(
          current(t, "Final Accounting").status === "Waiting",
          "Final accounting bypassed earlier reviews",
        );
        await approve(actor, id, node);
        await approve("accountant", id, "Accounting");
        await approve("executive", id, "Executive");
      }
      t = await approve("accountant", id, "Final Accounting");
      check(t.status === "Awaiting payment", "Corrected flow cannot finish");
      results.push({
        kind,
        id,
        workflowRevision: t.workflow_revision,
        status: t.status,
        fullRestart: true,
      });
    }
    check(errors.length === 0, errors.join(";"));
    return { passed: true, results, pageErrors: errors };
  } finally {
    for (const c of contexts) await c.close();
  }
};

const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  const browser = page.context().browser(),
    contexts = [],
    users = {},
    errors = [],
    results = [];
  const base = testOrigin;
  const check = (ok, message) => {
    if (!ok) throw new Error(message);
  };
  const login = async (name) => {
    const context = await browser.newContext();
    contexts.push(context);
    const p = await context.newPage();
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(base);
    await p.getByLabel("Username", { exact: true }).fill(name);
    await p
      .getByLabel("Password", { exact: true })
      .fill(process.env.FACET_TEST_LOGIN);
    await p.getByRole("button", { name: "Sign in", exact: true }).click();
    await p.locator("#main-navigation").waitFor();
    users[name] = p;
    return p;
  };
  const open = async (name, id) => {
    const p = users[name] || (await login(name));
    await p.goto(base + "/dashboard?ticket=" + id);
    await p.locator(".ticket-detail").waitFor();
    return p;
  };
  const read = async (p, id) =>
    (await p.request.get(base + "/api/v1/tickets/" + id)).json();
  const act = async (p, name, path) => {
    const [r] = await Promise.all([
      p.waitForResponse(
        (r) => r.url().endsWith(path) && r.request().method() === "POST",
      ),
      (async () => {
        await p
          .getByRole("button", { name, exact: true })
          .click({ timeout: 5000 });
        if (path === "/decision")
          await p
            .getByRole("dialog")
            .getByRole("button", { name: /^Confirm/ })
            .click();
      })(),
    ]);
    const data = await r.json();
    check(r.ok(), name + ": " + JSON.stringify(data));
    return data;
  };
  const save = async (p, path) => {
    const response = p.waitForResponse(
      (r) => r.url().endsWith(path) && r.request().method() === "POST",
    );
    await p
      .locator(".action-form")
      .getByRole("button", { name: "Save", exact: true })
      .click();
    const r = await response;
    check(r.ok(), "Save: " + (await r.text()));
    await p.locator(".action-form").waitFor({ state: "hidden" });
  };
  try {
    for (const [id, kind, node, reviewer, amount, operator, wrong] of [
      [
        1,
        "Others",
        "Department Head",
        "head",
        "1000.00",
        "payout",
        "highpayout",
      ],
      [2, "Trip / Car", "HR", "hr", "1000.01", "highpayout", "payout"],
      [3, "Commuting", "Arranger", "hr", "500.00", "payout", "highpayout"],
    ]) {
      let p = await open("employee", id);
      if ((await read(p, id)).status === "Draft")
        await act(p, "Submit", "/submit");
      p = await open("executive", id);
      check(
        (await p
          .getByRole("button", {
            name: "Approve \u00b7 Executive",
            exact: true,
          })
          .count()) === 0,
        "Executive bypass exposed",
      );
      const order = [
        [reviewer, node],
        ["accountant", "Accounting"],
      ];
      for (let i = 0; i < order.length; i++) {
        const [actor, stage] = order[i];
        p = await open(actor, id);
        if (stage === "Accounting")
          await p
            .locator(".toolbar")
            .getByText("Awaiting Accounting review", { exact: true })
            .waitFor();
        const t = await act(p, "Approve \u00b7 " + stage, "/decision");
        check(
          t.tasks.find((x) => x.node === "Executive").status ===
            (i === 0 ? "Waiting" : "Pending"),
          "Executive gate incorrect",
        );
      }
      p = await open("executive", id);
      await act(p, "Approve \u00b7 Executive", "/decision");
      p = await open("accountant", id);
      await p
        .locator(".toolbar")
        .getByText("Awaiting pre-payment confirmation", { exact: true })
        .waitFor();
      const ready = await act(
        p,
        "Confirm ready for payment \u00b7 Final Accounting",
        "/decision",
      );
      check(ready.status === "Awaiting payment", "Not ready");
      p = await open(wrong, id);
      check(
        (await p
          .getByRole("button", { name: "Record payment attempt", exact: true })
          .count()) === 0,
        "Wrong threshold operator exposed",
      );
      p = await open(operator, id);
      await p
        .getByRole("button", { name: "Record payment attempt", exact: true })
        .click();
      await p
        .locator(".action-form")
        .getByLabel("Payment method")
        .selectOption("Bank transfer");
      await p
        .locator(".action-form")
        .getByLabel("Date", { exact: true })
        .fill("2026-11-12");
      await p
        .locator(".action-form")
        .getByLabel("Reference", { exact: true })
        .fill("synthetic-attempt");
      const denied = p.waitForResponse(
        (r) => r.url().endsWith("/payment") && r.request().method() === "POST",
      );
      await p
        .locator(".action-form")
        .getByRole("button", { name: "Save", exact: true })
        .click();
      check(!(await denied).ok(), "Payment accepted without signature");
      check(
        (await read(p, id)).payments.length === 0,
        "Denied payment persisted",
      );
      p = await open("accountant", id);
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
        .fill("synthetic-paper");
      await save(p, "/signature");
      for (const outcome of id === 1
        ? ["Failed", "Succeeded"]
        : ["Succeeded"]) {
        p = await open(operator, id);
        await p
          .getByRole("button", { name: "Record payment attempt", exact: true })
          .click();
        await p
          .locator(".action-form")
          .getByLabel("Approved HKD", { exact: true })
          .fill(amount);
        await p
          .locator(".action-form")
          .getByLabel("Payment method")
          .selectOption("Bank transfer");
        await p
          .locator(".action-form")
          .getByLabel("Date", { exact: true })
          .fill("2026-11-12");
        await p
          .locator(".action-form")
          .getByLabel("Reference", { exact: true })
          .fill("synthetic-" + outcome);
        await save(p, "/payment");
        check(
          (await read(p, id)).status === "Payment in progress",
          "Attempt not locked",
        );
        await p
          .getByRole("button", { name: "Record settlement", exact: true })
          .click();
        await p
          .locator(".action-form")
          .getByLabel("Status")
          .selectOption(outcome);
        await p
          .locator(".action-form")
          .getByLabel("Evidence / reference", { exact: true })
          .fill("synthetic-" + outcome);
        await save(p, "/settlement");
        check(
          (await read(p, id)).status ===
            (outcome === "Failed" ? "Awaiting payment" : "Paid"),
          "Settlement state incorrect",
        );
      }
      const paid = await read(p, id);
      check(
        paid.payments.filter((x) => x.status === "Succeeded").length === 1,
        "Duplicate success",
      );
      check(
        (await p
          .getByRole("button", { name: "Record payment attempt", exact: true })
          .count()) === 0,
        "Paid can pay again",
      );
      results.push({
        id,
        kind,
        status: paid.status,
        attempts: paid.payments.length,
      });
    }
    check(errors.length === 0, errors.join(";"));
    return { passed: true, results, pageErrors: errors };
  } catch (e) {
    throw new Error(
      e.message +
        "; page errors: " +
        errors.join(";") +
        "; screens: " +
        JSON.stringify(
          await Promise.all(
            Object.entries(users).map(async ([name, p]) => ({
              name,
              text: (await p.locator("body").innerText()).slice(-1400),
            })),
          ),
        ),
    );
  } finally {
    for (const context of contexts) await context.close();
  }
};

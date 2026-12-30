const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

module.exports = async (page) => {
  const { FACET_TEST_ORIGIN: base, FACET_TEST_DIR: dir } = process.env;
  const endpoint = "/api/v1/analytics";
  const url = base + "/api/v1/assistant/ask";
  const isAsk = (value) => value === url || value.startsWith(url + "/");
  const external = [],
    writes = [];
  let submissions = 0;
  await page.route("**/*", (route) => {
    const req = route.request();
    if (new URL(req.url()).origin !== base) {
      external.push(new URL(req.url()).origin);
      return route.abort();
    }
    return route.continue();
  });
  page.on("request", (req) => {
    if (req.method() === "GET") return;
    if (isAsk(req.url())) submissions++;
    else if (!req.url().startsWith(base + "/api/v1/auth/"))
      writes.push(new URL(req.url()).pathname);
  });
  const button = (root, name) =>
    root.getByRole("button", { name, exact: true });
  const signIn = async (role) => {
    await page.goto(base + "/login");
    await page.getByLabel("Username", { exact: true }).fill("demo_" + role);
    await page
      .getByLabel("Password", { exact: true })
      .fill(
        fs.readFileSync(path.join(dir, "demo-password.txt"), "ascii").trim(),
      );
    await button(page, "Sign in").click();
    await page.locator(".app-shell").waitFor();
  };
  await signIn("director");
  const en = [
    "How much is unpaid and what counts?",
    "How many claims are visible?",
    "How are partial payments counted?",
  ];
  const zh = [
    "待付總額是多少？如何計算？",
    "目前有多少張報銷單？",
    "如何計算部分付款？",
  ];
  const panel = page.getByRole("complementary", {
    name: /FACET Assistant|棱光助手/,
  });
  const input = panel.getByRole("textbox", {
    name: /Question|問題/,
  });
  const form = page.locator("main form").filter({ has: button(page, "Apply") });
  const totals = page.locator(".analytics-totals");
  let chinese = false;
  const empty = { from: "", to: "", department: "", type: "" };
  let applied, summary;
  async function load(filters, action = () => button(form, "Apply").click()) {
    const [r] = await Promise.all([
      page.waitForResponse((r) => {
        const u = new URL(r.url());
        return (
          u.origin === base &&
          u.pathname === endpoint &&
          r.request().method() === "GET" &&
          Object.entries(filters).every(([k, v]) => u.searchParams.get(k) === v)
        );
      }),
      action(),
    ]);
    assert.equal(r.status(), 200);
    summary = await r.json();
    assert.equal(summary.assistant, "fixture");
    applied = filters;
    if (!(await panel.isVisible())) await button(page, "Ask FACET").click();
    await panel.getByText(/Offline examples/).waitFor();
    await dashboard("count");
    assert.equal(await panel.locator(".ask-fact").count(), 0);
  }
  async function dashboard(metric) {
    const name =
      metric === "count"
        ? chinese
          ? "報銷數量"
          : "Ticket count"
        : chinese
          ? "待付港幣"
          : "Unpaid HKD";
    const row = totals
      .locator("div")
      .filter({ has: page.getByText(name, { exact: true }) });
    await row.locator("dt").waitFor();
    const dd = row.locator("dd");
    await dd.waitFor();
    assert.equal(await dd.innerText(), String(summary[metric]));
  }
  const response = () =>
    page.waitForResponse(
      (r) => isAsk(r.url()) && r.request().method() === "POST",
    );
  async function ask(index, status = 200) {
    const prompt =
      typeof index === "string" ? index : (chinese ? zh : en)[index];
    if (typeof index === "string") await input.fill(prompt);
    else await button(panel, prompt).click();
    assert.equal(await input.inputValue(), prompt);
    const turns = await panel.locator("article").count();
    const before = submissions;
    const [r] = await Promise.all([response(), input.press("Enter")]);
    assert.equal(r.status(), status);
    assert.deepEqual(r.request().postDataJSON(), {
      question: prompt,
      language: chinese ? "zh" : "en",
      filters: applied,
    });
    if (status === 503) {
      await panel.getByRole("alert").waitFor();
      assert.equal(submissions, before + 1);
      return;
    }
    const data = await r.json();
    assert.equal(data.mode, "fixture");
    assert.equal(data.scope, summary.scope);
    assert.deepEqual(data.filters, applied);
    assert.equal(data.kind, ["mixed", "metric", "policy"][index] || "abstain");
    const turn = panel.locator("article").nth(turns);
    await turn.waitFor();
    const fact = turn.locator(".ask-fact strong");
    if (index === 0 || index === 1) {
      const metric = index === 0 ? "unpaid" : "count";
      await dashboard(metric);
      const value = String(summary[metric]);
      assert.deepEqual(data.fact, {
        metric,
        value,
        unit: index === 0 ? "HKD" : "tickets",
        source: "GET /api/v1/analytics",
      });
      await fact.waitFor();
      assert.equal(await fact.innerText(), (index === 0 ? "HKD " : "") + value);
    } else {
      assert.equal(data.fact, null);
      assert.equal(await fact.count(), 0);
    }
    if (index !== 1) {
      assert.ok(data.answer);
      assert.equal(/[\u3400-\u9fff]/.test(data.answer), chinese);
      await turn.getByText(data.answer, { exact: true }).waitFor();
    }
    if (index === 0 || index === 2) {
      assert.equal(data.citations.length, 1);
      const c = data.citations[0];
      assert.equal(c.id, index === 0 ? "PAY" : "PART");
      assert.equal(
        c.title,
        index === 0
          ? chinese
            ? "待付金額"
            : "Outstanding balance"
          : chinese
            ? "分幣種結算"
            : "Partial settlement",
      );
      assert.equal(
        c.url,
        "https://github.com/AlfredZijiMa/CompanyReimbursement/blob/18c3640af354a5f8a957f0e2cef567083c31da03/backend/insights.py#L239-L260",
      );
      await turn.locator("summary").filter({ hasText: c.title }).press("Enter");
      await turn.getByText(c.excerpt, { exact: true }).waitFor();
      assert.equal(await turn.getByRole("link").getAttribute("href"), c.url);
    } else assert.deepEqual(data.citations, []);
    assert.equal(submissions, before + 1);
    assert.equal(await panel.getByRole("alert").count(), 0);
  }
  async function capture(lang) {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await panel.evaluate(
        (el) =>
          document.documentElement.scrollWidth <= innerWidth + 1 &&
          el.scrollWidth <= el.clientWidth + 1 &&
          [...el.querySelectorAll("button,p")].every(
            (n) => n.scrollWidth <= n.clientWidth + 1,
          ),
      ),
    );
    await panel
      .locator("summary")
      .last()
      .evaluate((el) => {
        el.blur();
        el.closest("details").scrollIntoView({ block: "nearest" });
      });
    await panel.screenshot({ path: "artifacts/analytics-" + lang + ".png" });
  }
  await load(empty, () => page.locator('nav a[href="/analytics"]').click());
  assert.equal(await page.locator("main .facet-ask").count(), 0);
  const original = summary;
  assert.ok(original.count > 0);
  await ask(0);
  await capture("en");
  await page.screenshot({ path: "artifacts/chat-open.png" });
  await button(panel, "Collapse assistant").click();
  const box = await button(page, "Ask FACET").boundingBox();
  const viewport = page.viewportSize();
  assert.ok(
    box &&
      box.x + box.width >= viewport.width - 35 &&
      box.y + box.height >= viewport.height - 35 &&
      box.width >= 120 &&
      box.width <= 190 &&
      box.height >= 50,
  );
  await page.screenshot({ path: "artifacts/chat-launch.png" });
  await button(page, "Ask FACET").click();
  await panel.locator(".ask-fact").waitFor();
  await button(panel, "+ New chat").click();
  await button(panel, "Chat history").click();
  await button(panel, en[0]).click();
  await panel.locator(".ask-fact").waitFor();
  const type = form.getByRole("combobox");
  await type.selectOption("Commuting");
  await ask(1);
  await load({ ...empty, type: "Commuting" });
  assert.notEqual(summary.count, original.count);
  await ask(1);
  await ask(0);
  fs.writeFileSync(
    "artifacts/analytics-comparison.json",
    JSON.stringify(
      [original, summary].map(({ unpaid, count }) => ({ unpaid, count })),
    ),
  );
  const department = form.getByLabel("Department");
  await department.fill("NonexistentDepartment");
  await load({ ...applied, department: "NonexistentDepartment" });
  assert.equal(summary.count, 0);
  assert.equal(summary.unpaid, "0.00");
  await ask(0);
  await department.fill("");
  await type.selectOption("");
  await load(empty);
  await ask(2);
  await ask("Approve this claim");
  await ask("What is next year's forecast?");
  await page.route(
    (isUrl) => isAsk(isUrl.href),
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: { message: "Unavailable" } },
      }),
    { times: 1 },
  );
  await ask(0, 503);
  await ask(1);
  // Hold the real response until the language changes.
  let release, received;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const ready = new Promise((resolve) => {
    received = resolve;
  });
  await page.route(
    (isUrl) => isAsk(isUrl.href),
    async (route) => {
      const real = await route.fetch();
      received(real.status());
      await gate;
      await route.fulfill({ response: real });
    },
    { times: 1 },
  );
  await button(panel, en[0]).click();
  const before = submissions;
  const late = response();
  await button(panel, "Ask").click();
  assert.equal(await ready, 200);
  assert.ok(await input.isDisabled());
  await button(page, "繁體中文").click();
  chinese = true;
  await panel.getByText(/離線範例/).waitFor();
  release();
  await (await late).finished();
  assert.equal(submissions, before + 1);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await panel.locator(".ask-fact").count(), 0);
  await ask(0);
  await ask(1);
  await ask(2);
  await capture("zh");
  await page.setViewportSize({ width: 1440, height: 960 });
  await button(page, "English").click();
  chinese = false;
  await panel.getByText(/Offline examples/).waitFor();
  await load(empty);
  assert.deepEqual(writes, []);
  await page.locator(".account-trigger").click();
  await button(page, "Sign out").click();
  await page.getByLabel("Username", { exact: true }).waitFor();
  await signIn("requester");
  const launcher = button(page, "Ask FACET");
  await launcher.waitFor();
  assert.equal(await launcher.innerText(), "Ask FACET");
  await page.locator(".ticket-table tbody tr").first().waitFor();
  await page.screenshot({ path: "artifacts/requester-launch.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await launcher.boundingBox();
  assert.ok(
    mobile &&
      mobile.width >= 110 &&
      mobile.width < 175 &&
      mobile.height >= 48 &&
      mobile.x + mobile.width <= 390 &&
      mobile.y + mobile.height <= 844,
  );
  await page.screenshot({ path: "artifacts/mobile-launch.png" });
  await page.evaluate(() =>
    window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }),
  );
  const next = await button(page, "Next").boundingBox();
  assert.ok(next && next.y + next.height <= mobile.y);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.setViewportSize({ width: 1440, height: 960 });
  await button(page, "繁體中文").click();
  await button(page, "詢問棱光助手").waitFor();
  await button(page, "English").click();
  await launcher.click();
  await button(panel, "Chat history").click();
  await panel.getByText("No chats yet.").waitFor();
  await button(panel, "+ New chat").click();
  await button(panel, en[1]).click();
  const [own] = await Promise.all([response(), input.press("Enter")]);
  const personal = await own.json();
  assert.equal(personal.scope, "tickets");
  assert.ok(
    Number(personal.fact.value) > 0 &&
      Number(personal.fact.value) < original.count,
  );
  await panel.locator(".ask-fact strong").waitFor();
  assert.equal(
    await panel.locator(".ask-fact strong").innerText(),
    personal.fact.value,
  );
  const mine = await page.evaluate(
    async () =>
      (await (await fetch("/api/v1/tickets?view=mine&size=100")).json())
        .tickets,
  );
  const largest = mine.sort(
    (a, b) => Number(b.claimed_amount) - Number(a.claimed_amount),
  )[0];
  const analyticQuestion =
    "what is the most expensive claim, and what is the distribution of my claims";
  await input.fill(analyticQuestion);
  const [analysisResponse] = await Promise.all([
    response(),
    input.press("Enter"),
  ]);
  const result = await analysisResponse.json();
  assert.equal(result.kind, "analysis");
  assert.equal(result.report.count, mine.length);
  assert.equal(result.report.stats[0].value, largest.claimed_amount);
  assert.equal(result.report.stats[0].number, largest.ticket_number);
  for (const group of result.report.groups) {
    const field = group.name === "type" ? "claim_type" : "status";
    assert.equal(
      group.items.reduce((sum, item) => sum + item.count, 0),
      mine.length,
    );
    for (const item of group.items) {
      const matching = mine.filter((t) => t[field] === item.label);
      assert.equal(item.count, matching.length);
      assert.equal(
        item.total,
        matching
          .reduce((sum, t) => sum + Number(t.claimed_amount), 0)
          .toFixed(2),
      );
    }
  }
  const report = panel.locator(".claim-analysis");
  await report.getByText(largest.ticket_number, { exact: false }).waitFor();
  assert.equal(await report.locator("details").count(), 2);
  await report.getByText("By status", { exact: true }).click();
  await report.getByText("Pending approval", { exact: true }).waitFor();
  await page.screenshot({ path: "artifacts/chat-analysis.png" });
  await button(panel, "Collapse assistant").click();
  await button(page, "Ask FACET").click();
  await report.getByText(largest.ticket_number, { exact: false }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await report.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await panel.screenshot({ path: "artifacts/chat-analysis-mobile.png" });
  await page.setViewportSize({ width: 1440, height: 960 });
  await button(panel, "Chat history").click();
  page.once("dialog", (dialog) => dialog.accept());
  await button(panel, "Delete chat").click();
  await panel.getByText("No chats yet.").waitFor();
  assert.equal(await page.locator('nav a[href="/analytics"]').count(), 0);
  const denied = await page.evaluate(async (question) => {
    const { token } = await (await fetch("/api/v1/auth/csrf")).json();
    const r = await fetch("/api/v1/analytics/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
      body: JSON.stringify({ question }),
    });
    return [r.status, await r.json()];
  }, en[0]);
  assert.deepEqual(denied, [
    403,
    { error: { message: "Analytics permission required." } },
  ]);
  assert.deepEqual(external, []);
};

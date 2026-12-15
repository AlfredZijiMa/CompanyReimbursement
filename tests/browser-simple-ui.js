const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  await page.unrouteAll();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const user = {
    id: 1,
    username: "Demo Requester",
    department: "Operations",
    roles: ["EMPLOYEE"],
    permissions: ["ACCOUNTING", "BATCH", "SIGNATURE", "PAYOUT_LOW"],
  };
  const ticket = {
    id: 1,
    claimant_id: 1,
    title: "Office supplies",
    claimant: "Demo Requester",
    department: "Operations",
    claim_type: "Others",
    status: "Draft",
    revision: 1,
    workflow_revision: 1,
    claimed_amount: "480.00",
    approved_amount: null,
    current_step: "Draft",
    attachment_count: 0,
    updated_at: "2026-11-12T07:00:00Z",
    permissions: { edit: true, accounting: true },
    lines: [
      {
        id: "line1",
        date: "2026-11-12",
        description: "Printer paper and stationery",
        merchant: "Office supplier",
        currency: "HKD",
        amount: "480.00",
        original_amount: "480.00",
        rate: "1",
        rate_reference: "",
      },
    ],
    attachments: [],
    tasks: [],
    events: [],
    payments: [],
    signatures: [],
    uploads: [],
    batches: [],
  };
  const rows = [
    ticket,
    {
      ...ticket,
      id: 2,
      title: "Customer visit transport",
      claim_type: "Trip / Car",
      status: "Pending approval",
      current_step: "HR, Accounting",
      claimed_amount: "1250.00",
      permissions: { edit: false, accounting: true },
    },
  ];
  const report = {
    batch: { week: "2026-11-11", operator: "Demo Requester" },
    version: 1,
    rows: [
      { ...ticket, status: "Awaiting payment", approved_amount: "480.00" },
    ],
    total: "480.00",
    created_at: "2026-11-12T07:00:00Z",
  };
  await page.route("**/api/v1/**", (route) => {
    const url = route.request().url().split("?")[0];
    let json;
    if (url.endsWith("/me")) json = user;
    else if (url.endsWith("/notifications")) json = { items: [], unread: 0 };
    else if (url.endsWith("/csrf")) json = { token: "sample" };
    else if (url.endsWith("/uploads")) json = { id: "mock" };
    else if (url.endsWith("/uploads/mock"))
      return route.fulfill({
        status: 503,
        json: { error: { message: "Example retry" } },
      });
    else if (url.endsWith("/configuration"))
      json = {
        users: [{ ...user, active: 1 }],
        policies: [
          {
            id: 1,
            claim_type: "Others",
            department: "Operations",
            definition: {
              "Department Head": [1],
              Accounting: [1],
              Executive: [1],
              "Final Accounting": [1],
            },
          },
        ],
        grants: [
          { user_id: 1, permission: "ACCOUNTING", department: "Operations" },
        ],
        threshold: "1000.00",
      };
    else if (url.includes("/reports/")) json = report;
    else if (url.endsWith("/batches"))
      json = {
        batches: [
          {
            id: 1,
            week: "2026-11-11",
            operator: "Demo Requester",
            reports: [
              { id: 1, version: 1, created_at: "2026-11-12T07:00:00Z" },
            ],
          },
        ],
      };
    else if (/\/tickets\/\d+$/.test(url)) json = ticket;
    else
      json = {
        tickets: rows,
        total: 2,
        counts: { All: 2, Draft: 1, "Pending approval": 1 },
      };
    return route.fulfill({ json });
  });
  const capture = async (label) => {
    if (
      !(await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ))
    )
      throw new Error("Page overflow: " + label);
    await page.screenshot({
      path: "artifacts/ui-" + label + ".png",
      fullPage: true,
    });
  };
  for (const [width, height, size] of [
    [1440, 1000, "desktop"],
    [375, 812, "mobile"],
  ]) {
    await page.setViewportSize({ width, height });
    for (const [route, heading] of [
      ["dashboard", "My reimbursements"],
      ["all", "All reimbursements"],
      ["review", "Review & approval"],
      ["accounting", "Accounting"],
      ["admin", "Administration"],
      ["reports", "Accounting reports"],
      ["account", "My account"],
    ]) {
      user.roles =
        route === "admin" ? ["HR_ADMIN", "ACCOUNTING_ADMIN"] : ["EMPLOYEE"];
      await page.goto(
        testOrigin + "/" + route + (route === "reports" ? "?tab=history" : ""),
      );
      await page
        .getByRole("heading", { level: 1, name: heading, exact: true })
        .waitFor();
      if (route === "admin") {
        await page
          .getByRole("tab", { name: "Accounts", exact: true })
          .waitFor();
        await capture("admin-default-" + size);
        if (await page.getByRole("tab", { name: "Approval routes" }).count())
          throw Error("Duplicate workflow tab");
      }
      if (route === "reports") {
        await page.getByRole("button", { name: "Print preview" }).click();
        await page.locator(".a4-report").waitFor();
      }
      await capture(route + "-" + size);
      if (route === "account" && size === "mobile") {
        await page.getByRole("button", { name: "Toggle navigation" }).click();
        await page
          .getByRole("navigation")
          .getByRole("link", { name: "My reimbursements", exact: true })
          .click();
        if (await page.getByRole("navigation").isVisible())
          throw new Error("Mobile navigation did not close");
      }
    }
    await page.goto(testOrigin + "/dashboard?ticket=1");
    await page.locator(".ticket-detail h1").waitFor();
    await capture("detail-" + size);
    if (
      await page
        .getByRole("textbox", { name: "Discussion", exact: true })
        .count()
    )
      throw Error("Unexpected discussion editor");
    const chooser = page.waitForEvent("filechooser");
    await page
      .getByRole("button", { name: "Upload files", exact: true })
      .click();
    await (
      await chooser
    ).setFiles({
      name: "receipt.png",
      mimeType: "image/png",
      buffer: Buffer.from("fixture"),
    });
    await page
      .getByRole("region", { name: "Upload files", exact: true })
      .waitFor();
    await capture("upload-" + size);
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(testOrigin + "/reports?tab=history");
  await page.getByRole("button", { name: "Print preview" }).click();
  await page.locator(".a4-report").waitFor();
  await page.emulateMedia({ media: "print" });
  if (await page.locator(".sidebar").isVisible())
    throw new Error("Navigation leaks into print");
  await capture("report-print");
  await page.emulateMedia({ media: "screen" });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("button", { name: "繁體中文", exact: true }).click();
  for (const route of [
    "dashboard",
    "all",
    "review",
    "accounting",
    "admin",
    "reports",
    "account",
  ]) {
    user.roles =
      route === "admin" ? ["HR_ADMIN", "ACCOUNTING_ADMIN"] : ["EMPLOYEE"];
    await page.goto(testOrigin + "/" + route);
    await page.locator("main h1").waitFor();
    await capture(route + "-chinese");
  }
  await page.getByRole("button", { name: "English", exact: true }).click();
  if (errors.length) throw new Error(errors.join(";"));
  return {
    passed: true,
    routes: 7,
    viewports: 2,
    detail: true,
    upload: true,
    print: true,
    pageErrors: errors,
  };
};

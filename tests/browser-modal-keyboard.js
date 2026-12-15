const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  await page.unrouteAll();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const ticket = {
    id: 1,
    company_id: 1,
    company_name: "FACET",
    companies: [{ id: 1, name: "FACET" }],
    claimant_id: 1,
    title: "Keyboard draft",
    claimant: "Synthetic",
    department: "D",
    claim_type: "Others",
    status: "Draft",
    revision: 1,
    workflow_revision: 0,
    claimed_amount: "0.00",
    permissions: { edit: true },
    lines: [],
    attachments: [],
    tasks: [],
    events: [],
    payments: [],
    signatures: [],
    uploads: [],
    batches: [],
  };
  let mutations = 0;
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/me"))
      return route.fulfill({
        json: {
          id: 1,
          username: "Synthetic",
          department: "D",
          roles: ["EMPLOYEE"],
          permissions: [],
        },
      });
    if (path.endsWith("/notifications"))
      return route.fulfill({ json: { items: [], unread: 0 } });
    if (path.endsWith("/csrf"))
      return route.fulfill({ json: { token: "fixture" } });
    if (path.endsWith("/uploads"))
      return route.fulfill({ json: { id: "fixture-job" } });
    if (path.endsWith("/uploads/fixture-job")) {
      ticket.attachments = [
        { id: 2, active: true, line_ids: [], filename: "receipt.png", size: 7 },
      ];
      return route.fulfill({ json: { attachment_id: 2 } });
    }
    if (route.request().method() !== "GET") mutations++;
    await route.fulfill({
      json: route.request().url().split("?")[0].endsWith("/1")
        ? ticket
        : { tickets: [ticket], total: 1, counts: { Draft: 1 } },
    });
  });
  await page.goto(testOrigin);
  await page.getByRole("button", { name: /Keyboard draft/ }).click();
  const opener = page.getByRole("button", {
    name: "Upload files",
    exact: true,
  });
  await opener.focus();
  const chooser = page.waitForEvent("filechooser");
  await opener.press("Enter");
  await (
    await chooser
  ).setFiles({
    name: "receipt.png",
    mimeType: "image/png",
    buffer: Buffer.from("fixture"),
  });
  const trapped = async (dialog) => {
    for (const key of ["Tab", "Shift+Tab"]) {
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press(key);
        if (
          !(await dialog.evaluate((el) => el.contains(document.activeElement)))
        )
          throw new Error("Focus escaped modal on " + key);
      }
    }
  };
  const upload = page.getByRole("region", {
    name: "Upload files",
    exact: true,
  });
  await page
    .locator(".file-list")
    .getByText("receipt.png", { exact: true })
    .waitFor();
  await upload.waitFor({ state: "hidden" });
  if (!(await opener.evaluate((el) => el === document.activeElement)))
    throw new Error("Upload did not restore original opener focus");
  await page.getByLabel("Type", { exact: true }).selectOption("Trip / Car");
  const back = page.getByRole("button", { name: /My reimbursements/ });
  await back.focus();
  await page.keyboard.press("Enter");
  const unsaved = page.getByRole("dialog", {
    name: "Unsaved changes",
    exact: true,
  });
  await unsaved.waitFor();
  if (
    !(await unsaved
      .getByRole("button", { name: "Keep editing", exact: true })
      .evaluate((el) => el === document.activeElement))
  )
    throw new Error("Unsaved dialog must focus safe Keep editing action");
  await trapped(unsaved);
  await page.keyboard.press("Escape");
  await unsaved.waitFor({ state: "hidden" });
  if (
    (await page.getByLabel("Type", { exact: true }).inputValue()) !==
    "Trip / Car"
  )
    throw new Error("Escape discarded edits");
  if (!(await back.evaluate((el) => el === document.activeElement)))
    throw new Error("Unsaved dialog did not restore focus");
  if (mutations || errors.length)
    throw new Error(JSON.stringify({ mutations, errors }));
  return { passed: true, dialogs: 3, mutations, errors };
};

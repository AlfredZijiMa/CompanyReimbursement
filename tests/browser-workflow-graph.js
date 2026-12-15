const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  const first = "Department Head";
  const parents = {
    [first]: [],
    Accounting: [],
    "Evidence review": [first],
    Executive: ["Evidence review", "Accounting"],
    "Final Accounting": ["Executive"],
  };
  const definition = Object.fromEntries(
    Object.keys(parents).map((node) => [node, [1]]),
  );
  const state = {
    claim_type: "Others",
    department: "*",
    revision: 3,
    draft: null,
    published: { parents, definition, version: 3 },
  };
  const users = ["first", "second"].map((username, i) => ({
    username,
    id: i + 1,
    department: "D",
    active: 1,
  }));
  const writes = [];
  await page.route("**/api/v1/**", (route) => {
    const url = route.request().url();
    let json = { ok: true, token: "csrf" };
    if (url.endsWith("/auth/me"))
      json = {
        id: 8,
        username: "admin",
        department: "Admin",
        roles: ["ACCOUNTING_ADMIN"],
        permissions: [],
      };
    if (url.endsWith("/configuration"))
      json = {
        users,
        policies: [
          {
            claim_type: "Others",
            department: "*",
            definition: state.published.definition,
          },
        ],
        workflow_graphs: [state],
        grants: [],
        threshold: "1000",
      };
    if (
      route.request().method() === "POST" &&
      url.endsWith("/workflow-graph")
    ) {
      const data = route.request().postDataJSON();
      writes.push(data);
      state.published = { ...data.graph, version: ++state.revision };
    }
    return route.fulfill({ json });
  });
  await page.goto(testOrigin + "/admin");
  await page
    .getByRole("link", { name: "Reimbursement workflow management" })
    .click();
  const open = page.getByRole("button", {
    name: "Edit workflow: Others",
    exact: true,
  });
  await open.click();
  if (await page.getByRole("button", { name: /publish|save draft/i }).count())
    throw Error("Unexpected publication action");
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: "Evidence review", exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Assign second", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Save assignments" }).click();
  await dialog.waitFor({ state: "hidden" });
  if (
    writes.length !== 1 ||
    writes[0].action !== "save" ||
    writes[0].expected_revision !== 3 ||
    JSON.stringify(writes[0].graph.parents) !== JSON.stringify(parents)
  )
    throw Error("Expected one versioned save preserving the route");
  await open.click();
  await dialog
    .locator('article[aria-label="Evidence review"]')
    .getByText("second", { exact: true })
    .waitFor();
};

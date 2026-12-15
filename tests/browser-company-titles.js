const testOrigin = process.env.FACET_TEST_ORIGIN;
module.exports = async (page) => {
  const companies = [
    { id: 1, name: "FACET" },
    { id: 2, name: "FACET Atelier" },
  ];
  await page.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    let json = {};
    if (path.endsWith("/auth/me"))
      json = {
        id: 8,
        username: "test",
        roles: ["ACCOUNTING_ADMIN"],
        permissions: [],
      };
    if (path.endsWith("/auth/csrf")) json = { token: "synthetic" };
    if (path.endsWith("/configuration"))
      json = {
        companies,
        users: [],
        policies: [],
        grants: [],
        threshold: "1000",
      };
    if (path.endsWith("/admin/companies/2")) {
      const data = route.request().postDataJSON();
      if (data.expected_name !== companies[1].name)
        throw Error("Missing original title");
      companies[1].name = data.name;
    }
    return route.fulfill({ json });
  });
  await page.goto(testOrigin + "/admin");
  await page.getByRole("tab", { name: "Companies" }).click();
  const form = page
    .locator("form")
    .filter({ has: page.locator('input[value="FACET Atelier"]') });
  await form.getByRole("textbox").fill("Updated company");
  await form.getByRole("button").click();
  await page.getByText("Saved", { exact: true }).waitFor();
  if (companies[1].name !== "Updated company")
    throw Error("Company rename was lost");
};

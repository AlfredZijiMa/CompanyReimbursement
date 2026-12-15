module.exports = async (page, origin, saved, outstanding) => {
  await page.goto(origin + "/reports?tab=weekly");
  const dispatch = page.locator(".dispatch-report tbody td").first();
  await dispatch.waitFor();
  if ((await dispatch.locator("a").first().innerText()) !== outstanding)
    throw Error("Dispatch title mismatch");
  for (const mode of ["Outstanding", "History"]) {
    if (mode !== "Outstanding") {
      await page
        .getByRole("link", { name: "Report history", exact: true })
        .click();
      await page.locator(".report-open").first().click();
    }
    const area = mode === "Outstanding" ? dispatch : page.locator(".a4-report");
    const preview = area.getByRole("link", {
      name: /^Preview .*receipt\.png$/,
    });
    const popup = page.waitForEvent("popup");
    await preview.click();
    const viewer = await popup;
    await viewer.locator("img").waitFor();
    await viewer.close();
    const download = page.waitForEvent("download");
    await area.getByRole("link", { name: /^Download .*receipt\.png$/ }).click();
    if ((await download).suggestedFilename() !== "receipt.png")
      throw Error("Filename mismatch");
    if (mode === "Outstanding") {
      await page.emulateMedia({ media: "print" });
      if ((await dispatch.innerText()).trim() !== outstanding)
        throw Error("Dispatch evidence leaked into print");
      await page.emulateMedia({ media: "screen" });
    }
  }
  await page
    .getByRole("button", { name: "Print preview", exact: true })
    .click();
  await page.emulateMedia({ media: "print" });
  const cell = page.locator(".a4-report tbody td").first();
  await cell.waitFor();
  if (
    (await cell.innerText()).trim() !== saved ||
    (await page.locator(".report-evidence").isVisible())
  )
    throw Error("Incorrect printed row");
};

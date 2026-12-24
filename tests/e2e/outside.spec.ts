import { expect, test, type Page } from "@playwright/test";
import { installDesktopDouble, recorded } from "./desktop-double";

// Files changed by other programs while the project is open.
const builds = async (page: Page) => (await recorded(page)).builds;
const outside = (page: Page, change: { text?: string; files?: string[] }) =>
  page.evaluate((c) => (window as any).testIPC.outside(c), change);
const finish = (page: Page) => page.evaluate(() => (window as any).testIPC.finish(true));
const changed = "\\documentclass{article}\n\\begin{document}From elsewhere\\end{document}";

test.beforeEach(async ({ page }) => {
  await installDesktopDouble(page);
  await page.goto("/");
  await page.getByRole("button", { name: /^Auto test/ }).click();
  await expect(page.locator(".build-status")).toContainText("PDF is up to date");
});

test("a file saved by another program is shown and compiled", async ({ page }) => {
  await outside(page, { text: changed });
  await expect(page.locator(".cm-content")).toContainText("From elsewhere");
  await expect.poll(async () => (await builds(page)).length).toBe(1);
  expect((await builds(page))[0]).toMatchObject({ text: changed, force: false });
  await finish(page);
  // The same text saved again changes nothing.
  await outside(page, { text: changed });
  await page.waitForTimeout(2000);
  expect(await builds(page)).toHaveLength(1);
  await expect(page.locator(".build-status")).toContainText("PDF is up to date");
});

test("a replaced figure compiles, also when it arrives during a compile", async ({ page }) => {
  await outside(page, { files: ["figures/plot.png"] });
  await expect.poll(async () => (await builds(page)).length).toBe(1);
  await outside(page, { files: ["figures/plot.png"] });
  await page.waitForTimeout(1800);
  expect(await builds(page)).toHaveLength(1);
  await expect(page.locator(".toast")).toHaveCount(0);
  await finish(page);
  await expect.poll(async () => (await builds(page)).length).toBe(2);
});

test("with auto compile off, the PDF is only marked as out of date", async ({ page }) => {
  await page.getByRole("button", { name: "Auto compile" }).click();
  await outside(page, { text: changed });
  await expect(page.locator(".cm-content")).toContainText("From elsewhere");
  await expect(page.locator(".build-status")).toContainText("Changes since last build");
  await page.waitForTimeout(1500);
  expect(await builds(page)).toHaveLength(0);
});

test("a main file that is being replaced doesn't switch auto compile off", async ({ page }) => {
  await page.evaluate(() => {
    const t = (window as any).testIPC;
    t.outside({ files: ["other.png"] });
    t.remove("main.tex");
  });
  await page.waitForTimeout(2000);
  expect(await builds(page)).toHaveLength(0);
  await expect(page.getByRole("button", { name: "Auto compile" })).toHaveAttribute("aria-pressed", "true");
  await outside(page, { text: changed });
  await expect.poll(async () => (await builds(page)).length).toBe(1);
});

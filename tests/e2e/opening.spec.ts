import { expect, test, type Page } from "@playwright/test";
import { installDesktopDouble, recorded } from "./desktop-double";

// A project is compiled when it opens, so its PDF is there without a click.
const builds = async (page: Page) => (await recorded(page)).builds;
const openFromHome = (page: Page) => page.getByRole("button", { name: /^Auto test/ }).click();
const goHome = async (page: Page) => {
  await page.getByRole("button", { name: "localTEX home" }).click();
  await expect(page.getByRole("heading", { name: "All projects" })).toBeVisible();
};

test("a project is compiled each time it opens", async ({ page }) => {
  await installDesktopDouble(page, { openingBuild: true });
  await page.goto("/");
  await openFromHome(page);
  await expect.poll(async () => (await builds(page)).length).toBe(1);
  // Without edits, latexmk may find that everything is up to date.
  expect((await builds(page))[0]).toMatchObject({ document: "main.tex", force: false });
  await page.evaluate(() => (window as any).testIPC.finish(true));
  await expect(page.locator(".build-status")).toContainText("PDF is up to date");
  await goHome(page);
  await openFromHome(page);
  await expect.poll(async () => (await builds(page)).length).toBe(2);
  expect((await builds(page))[1].force).toBe(false);
});

test("with auto compile off, opening a project compiles nothing", async ({ page }) => {
  await installDesktopDouble(page, { openingBuild: true });
  await page.addInitScript(() => localStorage.setItem("localtex.autoCompileOnEdit", "false"));
  await page.goto("/");
  await openFromHome(page);
  await expect(page.locator(".cm-content")).toBeVisible();
  await page.waitForTimeout(500);
  expect(await builds(page)).toHaveLength(0);
});

test("leaving stops the compile that opening started", async ({ page }) => {
  await installDesktopDouble(page, { openingBuild: true });
  await page.goto("/");
  await openFromHome(page);
  await expect.poll(async () => (await builds(page)).length).toBe(1);
  await goHome(page);
  expect((await recorded(page)).calls).toContain("cancel_build");
  await openFromHome(page);
  await expect.poll(async () => (await builds(page)).length).toBe(2);
  // The stopped build's log doesn't greet the user the next time.
  await expect(page.getByRole("region", { name: "Build output" })).toHaveCount(0);
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("without a working LaTeX, opening a project leaves auto compile on", async ({ page }) => {
  await installDesktopDouble(page, { openingBuild: true, setupComplete: false });
  await page.goto("/");
  await expect.poll(async () => (await recorded(page)).setups.length).toBe(1);
  await page.evaluate(() =>
    (window as any).testIPC.setup({
      kind: "finished",
      success: false,
      failure: { step: "tools", problem: "missing-tex", text: "LaTeX isn't installed." },
    }),
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await openFromHome(page);
  await expect(page.locator(".cm-content")).toBeVisible();
  await page.waitForTimeout(500);
  expect(await builds(page)).toHaveLength(0);
  await expect(page.getByRole("button", { name: "Auto compile" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

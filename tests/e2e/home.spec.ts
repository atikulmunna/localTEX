import { expect, test, type Page } from "@playwright/test";
import { installDesktopDouble } from "./desktop-double";

// The home screen and ZIP files as the Windows app has them; mac.spec.ts covers the Mac's.
const ipc = (page: Page, name: string) =>
  page.evaluate((n) => (window as any).testIPC[n], name);
const papers = "\\\\?\\C:\\Papers";

test("the home screen lists projects under their ordinary Windows paths", async ({ page }) => {
  await installDesktopDouble(page, {
    recent: [`${papers}\\Beta`, `${papers}\\Alpha`, "\\\\?\\UNC\\server\\share\\Thesis"],
    modified: { [`${papers}\\Beta`]: Date.now(), [`${papers}\\Alpha`]: Date.now() },
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "All projects" })).toBeVisible();
  const beta = page.getByRole("row", { name: /Beta/ });
  await expect(beta.locator("small")).toHaveText("C:\\Papers");
  await expect(beta.getByRole("button", { name: /^Beta/ })).toHaveAttribute(
    "title",
    "C:\\Papers\\Beta",
  );
  await expect(page.getByRole("button", { name: /^Thesis/ })).toHaveAttribute(
    "title",
    "\\\\server\\share\\Thesis",
  );
  await expect(beta.getByRole("button", { name: "Show Beta in Explorer" })).toBeAttached();
  // The part that people don't see isn't searched either.
  await page.getByRole("textbox", { name: "Search projects" }).fill("?");
  await expect(page.locator(".home-none")).toBeVisible();
});

test("the first launch offers a new project and Import ZIP", async ({ page }) => {
  await installDesktopDouble(page, { recent: [] });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Big ideas. Your own space." })).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: "Import ZIP" })).toHaveCount(2);
  await page.getByRole("main").getByRole("button", { name: "New project" }).last().click();
  await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
});

test("a ZIP file is unpacked next to itself, also at the top of a drive", async ({ page }) => {
  await installDesktopDouble(page, { recent: [], zip: "D:\\My Paper.zip" });
  await page.goto("/");
  await page.getByRole("button", { name: "Import ZIP" }).first().click();
  await expect(page.locator(".cm-content")).toBeVisible();
  // "D:" alone would be whatever folder is current on that drive.
  expect(await ipc(page, "fileOps")).toEqual([
    { command: "import_zip", zip: "D:\\My Paper.zip", parent: "D:\\" },
  ]);
  await page.getByRole("button", { name: "localTEX home" }).click();
  await expect(page.getByRole("row", { name: /Auto test/ })).toContainText("just now");
});

test("a ZIP file dropped on the home screen becomes a project", async ({ page }) => {
  await installDesktopDouble(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "All projects" })).toBeVisible();
  const paths = ["C:\\Downloads\\My Paper.zip"];
  const drag = (type: string) =>
    page.evaluate(
      ([type, paths]) =>
        (window as any).testIPC.emit(`tauri://${type}`, { paths, position: { x: 9, y: 9 } }),
      [type, paths] as const,
    );
  await drag("drag-enter");
  await expect(page.locator(".drop-overlay")).toContainText("Drop a ZIP file");
  await drag("drag-drop");
  await expect(page.locator(".cm-content")).toBeVisible();
  expect((await ipc(page, "fileOps"))[0].parent).toBe("C:\\Downloads\\");
});

test("Save as ZIP packs the latest edits where the user chooses", async ({ page }) => {
  await installDesktopDouble(page);
  await page.goto("/");
  await page.getByRole("button", { name: /^Auto test/ }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.type("% latest");
  await page.getByRole("button", { name: "Save as ZIP" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved C:/Exports/paper.zip" })).toBeVisible();
  const [dialog] = await ipc(page, "dialogs");
  expect(dialog.defaultPath).toBe("D:/Auto test.zip");
  const [saved] = await ipc(page, "fileOps");
  expect(saved).toMatchObject({
    command: "save_zip",
    projectId: "test",
    destination: "C:/Exports/paper.zip",
    zone: -60 * new Date().getTimezoneOffset(),
  });
  expect(saved.text).toContain("% latest");
});

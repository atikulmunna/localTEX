import { expect, test, type Page } from "@playwright/test";
import { installDesktopDouble } from "./desktop-double";

// The Mac app's side of the page. The toolbar and menus themselves are AppKit's; here a test
// sends the events they send, and reads what the page tells them to show.
const act = (page: Page, action: string) =>
  page.evaluate((a) => (window as any).testIPC.emit("chrome-action", a), action);
const chrome = (page: Page) => page.evaluate(() => (window as any).testIPC.chrome);
const ipc = (page: Page, name: string) =>
  page.evaluate((n) => (window as any).testIPC[n], name);

async function open(page: Page, options = {}) {
  await installDesktopDouble(page, { mac: true, ...options });
  await page.goto("/");
  await page.getByRole("button", { name: /^Auto test/ }).click();
  await expect(page.locator(".cm-content")).toBeVisible();
}

test("the native toolbar replaces the page's own and follows its state", async ({ page }) => {
  await open(page);
  await expect(page.locator(".topbar")).toHaveCount(0);
  await expect
    .poll(() => chrome(page))
    .toMatchObject({ project: "Auto test", file: "main.tex", sidebar: true, edited: false });
  await act(page, "sidebar");
  await expect(page.locator(".sidebar")).toHaveCount(0);
  await expect.poll(async () => (await chrome(page)).sidebar).toBe(false);
  await act(page, "write");
  await expect(page.locator(".editing-area.write")).toBeVisible();
  await expect.poll(async () => (await chrome(page)).write).toBe(true);
  await act(page, "compile");
  await expect.poll(async () => (await chrome(page)).building).toBe(true);
  expect(await ipc(page, "builds")).toHaveLength(1);
});

test("menu commands reach the editor, and undo follows the focus", async ({ page }) => {
  await open(page);
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" extra");
  await expect.poll(async () => (await chrome(page)).edited).toBe(true);
  await act(page, "undo");
  await expect(page.locator(".cm-content")).not.toContainText("extra");
  await act(page, "redo");
  await expect(page.locator(".cm-content")).toContainText("extra");
  await act(page, "find");
  await expect(page.locator(".cm-search")).toBeVisible();
});

test("sharing saves first, so the ZIP has the latest edits", async ({ page }) => {
  await open(page);
  await act(page, "auto");
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("% latest");
  await act(page, "share");
  await expect.poll(async () => (await ipc(page, "fileOps")).length).toBe(1);
  const [shared] = await ipc(page, "fileOps");
  expect(shared).toMatchObject({ command: "share_project", projectId: "test" });
  expect(shared.text).toContain("% latest");
  expect(await ipc(page, "builds")).toHaveLength(0);
});

test("sharing stops when a file changed on disk", async ({ page }) => {
  await open(page);
  await act(page, "auto");
  await page.evaluate(() => ((window as any).testIPC.conflict = true));
  await page.locator(".cm-content").click();
  await page.keyboard.type("x");
  await act(page, "share");
  await expect(page.locator(".toast")).toBeVisible();
  expect(await ipc(page, "fileOps")).toHaveLength(0);
});

test("Control stays with text editing; Command runs the app's shortcuts", async ({ page }) => {
  await open(page);
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("Meta+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("⌘S");
});

test("the appearance follows the Mac until one is chosen", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await open(page);
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  expect(await theme()).toBe("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(theme).toBe("light");
  await act(page, "settings");
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await expect.poll(theme).toBe("dark");
  await expect.poll(async () => (await chrome(page)).theme).toBe("dark");
});

test("a writable TeX Live installs a missing package before compiling again", async ({ page }) => {
  await installDesktopDouble(page, { mac: true });
  await page.addInitScript(() => {
    Object.assign((window as any).testIPC.setupStatus, {
      distribution: "TeX Live 2026",
      miktex: false,
      installs: true,
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /^Auto test/ }).click();
  await expect(page.locator(".cm-content")).toBeVisible();
  await act(page, "compile");
  await expect.poll(async () => (await ipc(page, "builds")).length).toBe(1);
  await page.evaluate(() => {
    const t = (window as any).testIPC;
    t.output("! LaTeX Error: File `algorithm2e.sty' not found.\n");
    t.finish();
  });
  await page.getByRole("button", { name: "Install and compile" }).click();
  await expect.poll(async () => (await ipc(page, "builds")).length).toBe(2);
  const fetches = await ipc(page, "fetches");
  expect(fetches.at(-1).files).toEqual(["algorithm2e.sty"]);
});

const day = 86400_000;
const history = () => {
  const now = Date.now();
  return {
    recent: ["/Papers/Beta", "/Papers/Alpha", "/Old drive/Gone"],
    opened: { "/Papers/Beta": now - 3600_000, "/Papers/Alpha": now - 2 * day },
    modified: { "/Papers/Beta": now - 9 * day, "/Papers/Alpha": now - 3 * day },
  };
};
const titles = (page: Page) => page.locator(".home td.title strong").allTextContents();

test("the home screen lists every project, sorts, and finds one", async ({ page }) => {
  await installDesktopDouble(page, { mac: true, ...history() });
  await page.goto("/");
  await expect(page.getByRole("row", { name: /Beta/ })).toContainText("1 hour ago");
  await expect(page.getByRole("row", { name: /Beta/ })).toContainText("9 days ago");
  // The one opened last is at the top.
  expect(await titles(page)).toEqual(["Beta", "Alpha", "Gone"]);
  await page.getByRole("button", { name: "Last modified" }).click();
  expect(await titles(page)).toEqual(["Alpha", "Beta", "Gone"]);
  await page.getByRole("button", { name: "Title" }).click();
  expect(await titles(page)).toEqual(["Alpha", "Beta", "Gone"]);
  await page.getByRole("button", { name: "Title" }).click();
  expect(await titles(page)).toEqual(["Gone", "Beta", "Alpha"]);
  await page.getByRole("textbox", { name: "Search projects" }).fill("alp");
  expect(await titles(page)).toEqual(["Alpha"]);
});

test("a project whose folder is gone can only be removed from the list", async ({ page }) => {
  await installDesktopDouble(page, { mac: true, ...history() });
  await page.goto("/");
  const gone = page.getByRole("row", { name: /Gone/ });
  await expect(gone).toContainText("moved or deleted");
  await expect(gone.getByRole("button", { name: /^Gone/ })).toBeDisabled();
  await gone.getByRole("button", { name: "Remove Gone from this list" }).click();
  await expect(gone).toHaveCount(0);
  const saved = await ipc(page, "settings");
  expect(saved.recent).toEqual(["/Papers/Beta", "/Papers/Alpha"]);
  expect(await ipc(page, "fileOps")).toEqual([]);
});

test("opening a project puts it at the top, and Home comes back to the list", async ({ page }) => {
  await installDesktopDouble(page, {
    mac: true,
    recent: ["/Papers/Beta", "D:/Auto test"],
    modified: { "/Papers/Beta": Date.now(), "D:/Auto test": Date.now() },
  });
  await page.goto("/");
  await expect.poll(async () => (await chrome(page)).project).toBe(null);
  await page.getByRole("row", { name: /Auto test/ }).click();
  await page.locator(".cm-content").click();
  await page.keyboard.type("% note");
  // Home saves what auto compile was about to save, and asks nothing.
  await act(page, "home");
  await expect(page.getByRole("heading", { name: "All projects" })).toBeVisible();
  expect(await titles(page)).toEqual(["Auto test", "Beta"]);
  await expect(page.getByRole("row", { name: /Auto test/ })).toContainText("just now");
  expect(await ipc(page, "calls")).toContain("save_file");
});

test("Home stops a build that is still running", async ({ page }) => {
  await open(page);
  await act(page, "compile");
  await expect.poll(async () => (await chrome(page)).building).toBe(true);
  await page.evaluate(() => {
    const t = (window as any).testIPC;
    const invoke = (window as any).__TAURI_INTERNALS__.invoke;
    (window as any).__TAURI_INTERNALS__.invoke = async (command: string, args: any) => {
      const result = await invoke(command, args);
      if (command === "cancel_build") setTimeout(() => t.finish(), 100);
      return result;
    };
  });
  await act(page, "home");
  await expect(page.getByRole("heading", { name: "All projects" })).toBeVisible();
  expect(await ipc(page, "calls")).toContain("cancel_build");
});

test("a ZIP file becomes a project next to it, after one question", async ({ page }) => {
  await installDesktopDouble(page, { mac: true, ...history() });
  await page.goto("/");
  await page.getByRole("button", { name: "Import ZIP" }).click();
  await expect(page.locator(".cm-content")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "folder is D:/Auto test" })).toBeVisible();
  expect(await ipc(page, "fileOps")).toEqual([
    { command: "import_zip", zip: "C:/Downloads/My Paper.zip", parent: "C:/Downloads/" },
  ]);
  expect(await ipc(page, "dialogs")).toHaveLength(1);
  expect((await ipc(page, "settings")).recent[0]).toBe("D:/Auto test");
});

test("a ZIP file whose folder is read-only asks where the project goes", async ({ page }) => {
  await installDesktopDouble(page, { mac: true, lockedZip: true, ...history() });
  await page.goto("/");
  await page.getByRole("button", { name: "Import ZIP" }).click();
  await expect(page.locator(".cm-content")).toBeVisible();
  expect((await ipc(page, "fileOps")).map((op: any) => op.parent)).toEqual([
    "C:/Downloads/",
    "D:/Papers",
  ]);
  const [, folder] = await ipc(page, "dialogs");
  expect(folder.title).toContain("Choose a folder");
  expect(folder.defaultPath).toBe("/Papers");
});

test("the first launch offers ways to begin", async ({ page }) => {
  await installDesktopDouble(page, { mac: true, recent: [] });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Big ideas. Your own space." })).toBeVisible();
  await page.getByRole("main").getByRole("button", { name: "New project" }).last().click();
  await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
});

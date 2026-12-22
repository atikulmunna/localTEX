import { test, expect, type Page } from "@playwright/test";
import { installDesktopDouble, recorded } from "./desktop-double";

const page030 = "https://github.com/atikulmunna/localTEX/releases/tag/v0.3.0";

test("a new version is announced once and stays in view", async ({ page }) => {
  await installDesktopDouble(page, {
    mac: true,
    versions: { mac: "0.3.0", windows: "0.4.0" },
  });
  await page.goto("/");
  const notice = page.getByRole("status").filter({ hasText: "0.3.0 is out" });
  await expect(notice).toBeVisible();
  await page.getByRole("button", { name: "localTEX 0.3.0 is out" }).click();
  await page.getByRole("button", { name: "See what’s new" }).click();
  expect((await recorded(page)).fileOps).toEqual([
    { command: "plugin:opener|open_url", url: page030 },
  ]);
  await page.getByRole("button", { name: "Later" }).click();
  // The next launch shows what it knows without asking or announcing it again.
  let asked = 0;
  await page.route("https://raw.githubusercontent.com/**", (route) => {
    asked++;
    return route.abort();
  });
  await page.reload();
  await expect(page.getByRole("button", { name: "localTEX 0.3.0 is out" })).toBeVisible();
  await expect(notice).toHaveCount(0);
  await page.getByRole("button").filter({ hasText: "Auto test" }).first().click();
  await expect(page.locator(".statusbar")).toContainText("localTEX 0.3.0 is out");
  expect(asked).toBe(0);
  // Turned off, nothing is shown.
  await page.evaluate(() => (window as any).testIPC.emit("chrome-action", "settings"));
  await page.getByRole("checkbox", { name: /Tell me about new versions/ }).uncheck();
  await page.keyboard.press("Escape");
  await expect(page.locator(".statusbar")).not.toContainText("is out");
});

test("checking by hand says when this is the newest version, or that it can't tell", async ({
  page,
}) => {
  await installDesktopDouble(page, { mac: true });
  await page.goto("/");
  const check = () =>
    page.evaluate(() => (window as any).testIPC.emit("chrome-action", "updates"));
  await expect(page.locator(".home")).toBeVisible();
  await check();
  await expect(page.getByRole("status").filter({ hasText: "newest" })).toHaveText(
    /localTEX 0\.2\.1 is the newest version\./,
  );
  await page.route("https://raw.githubusercontent.com/**", (route) => route.fulfill({ status: 403 }));
  await check();
  await expect(page.getByRole("status").filter({ hasText: "Couldn" })).toContainText(
    "Couldn’t look for a new version",
  );
});

const ops = async (page: Page) =>
  (await recorded(page)).fileOps.filter((op) => !op.command.startsWith("plugin:"));
const ipc = (page: Page, run: string, ...args: unknown[]) =>
  page.evaluate(([run, args]) => (window as any).testIPC[run](...args), [run, args] as const);

test("the Mac app saves, installs the update, and comes back to the project", async ({ page }) => {
  await installDesktopDouble(page, { mac: true, versions: { mac: "0.3.0", windows: "0.1.1" } });
  await page.goto("/");
  await page.getByRole("button").filter({ hasText: "Auto test" }).first().click();
  await page.evaluate(() => (window as any).testIPC.emit("chrome-action", "auto"));
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("% not saved yet");
  await page.evaluate(() => (window as any).testIPC.emit("chrome-action", "updates"));
  const dialog = page.getByRole("dialog", { name: "localTEX 0.3.0 is out" });
  await expect(dialog).toContainText("You have 0.2.1.");
  await dialog.getByRole("button", { name: "Install" }).click();
  await ipc(page, "emit", "update-progress", { done: 2_050_000, total: 8_200_000 });
  await expect(dialog.getByRole("status")).toHaveText("Downloading, 2.0 of 8.2 MB");
  await expect(dialog.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
  await ipc(page, "emit", "update-progress", { done: 8_200_000, total: 8_200_000 });
  await expect(dialog.getByRole("status")).toHaveText("Checking and installing…");
  // Too late to change one's mind: the apps are about to change places.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await ipc(page, "finishUpdate");
  await expect.poll(async () => (await ops(page)).map((op) => op.command)).toEqual([
    "install_update",
    "reopen_updated",
  ]);
  const [install, reopen] = await ops(page);
  expect(install.version).toBe("0.3.0");
  expect(reopen.text).toContain("% not saved yet");
  // The new version opens what was open, once.
  await page.reload();
  await expect(page.locator(".cm-content")).toBeVisible();
  await page.reload();
  await expect(page.locator(".home")).toBeVisible();
});

test("an update that fails says why, and closing the dialog stops it", async ({ page }) => {
  await installDesktopDouble(page, { mac: true, versions: { mac: "0.3.0", windows: "0.1.1" } });
  await page.goto("/");
  await page.getByRole("button", { name: "localTEX 0.3.0 is out" }).click();
  const dialog = page.getByRole("dialog", { name: "localTEX 0.3.0 is out" });
  await dialog.getByRole("button", { name: "Install" }).click();
  await expect.poll(async () => (await ops(page)).length).toBe(1);
  await ipc(page, "finishUpdate", "The download stopped.");
  await expect(dialog.getByRole("alert")).toHaveText("The download stopped.");
  await dialog.getByRole("button", { name: "Open the download page" }).click();
  expect((await recorded(page)).fileOps.at(-1)).toEqual({
    command: "plugin:opener|open_url",
    url: page030,
  });
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Starting the download…");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await ipc(page, "finishUpdate");
  await page.waitForTimeout(200);
  expect((await ops(page)).map((op) => op.command)).toEqual([
    "install_update",
    "install_update",
    "cancel_update",
  ]);
});

test("elsewhere the notice opens the new version's page", async ({ page }) => {
  await installDesktopDouble(page, { versions: { mac: "0.1.0", windows: "0.3.0" } });
  await page.goto("/");
  await expect(page.getByRole("status").filter({ hasText: "0.3.0 is out" })).toBeVisible();
  await page.getByRole("button").filter({ hasText: "Auto test" }).first().click();
  await page.getByRole("button", { name: "localTEX 0.3.0 is out" }).click();
  expect((await recorded(page)).fileOps.at(-1)).toEqual({
    command: "plugin:opener|open_url",
    url: page030,
  });
});

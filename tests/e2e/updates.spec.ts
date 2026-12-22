import { test, expect } from "@playwright/test";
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
  expect((await recorded(page)).fileOps).toEqual([
    { command: "plugin:opener|open_url", url: page030 },
  ]);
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

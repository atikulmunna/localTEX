import { test, expect, type Page } from "@playwright/test";
import { installDesktopDouble, recorded } from "./desktop-double";

// Packages a document loads are downloaded before it is compiled.
async function open(page: Page, text: string, hold = false) {
  await installDesktopDouble(page, { text });
  if (hold)
    await page.addInitScript(() => {
      (window as any).testIPC.holdFetch = true;
    });
  await page.goto("/");
  await page.getByRole("button").filter({ hasText: "Auto test" }).click();
  await page.getByRole("button", { name: "Auto compile" }).click();
}

test("a package the document loads is downloaded when the project opens", async ({
  page,
}) => {
  await open(
    page,
    String.raw`\documentclass{article}
\usepackage[ruled]{algorithm2e}
\begin{document}Hi\end{document}`,
  );
  await expect(page.getByRole("status").filter({ hasText: "Downloaded" })).toHaveText(
    "Downloaded algorithm2e for this project.",
  );
  const [fetch] = (await recorded(page)).fetches;
  expect(fetch.engine).toBe("pdflatex");
  expect(fetch.files).toEqual(["algorithm2e.sty", "article.cls"]);
});

test("a compile waits for a download in progress, then runs", async ({ page }) => {
  await open(
    page,
    String.raw`\documentclass{article}
\usepackage{algorithm2e}
\begin{document}Hi\end{document}`,
    true,
  );
  const status = page.locator(".statusbar");
  await expect(status).toContainText("Getting packages");
  await page.evaluate(() =>
    (window as any).testIPC.emit("package-progress", {
      later: false,
      done: 3_100_000,
      total: 12_400_000,
    }),
  );
  await expect(status).toContainText("3 of 12 MB");
  await page.getByRole("button", { name: /^Compile/ }).click();
  await page.waitForTimeout(500);
  expect((await recorded(page)).builds.length).toBe(0);
  await page.evaluate(() => (window as any).testIPC.releaseFetch());
  await expect.poll(async () => (await recorded(page)).builds.length).toBe(1);
  expect((await recorded(page)).builds[0].install).toBe(true);
  await expect(page.locator(".statusbar")).not.toContainText("Getting packages");
});

test("a newly added package is fetched on save; a misspelled one is reported once", async ({
  page,
}) => {
  await open(page, String.raw`\documentclass{article}
\begin{document}Hi\end{document}`);
  await expect.poll(async () => (await recorded(page)).fetches.length).toBe(1);
  const editor = page.getByRole("textbox", { name: "LaTeX source editor" });
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("\n\\usepackage{nosuchpkg}");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByRole("status").filter({ hasText: "Couldn" })).toContainText(
    "Couldn’t download nosuchpkg",
  );
  // Already checked files are not looked up again.
  expect((await recorded(page)).fetches.at(-1)!.files).toEqual(["nosuchpkg.sty"]);
  await page.keyboard.insertText(" ");
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForTimeout(500);
  expect((await recorded(page)).fetches.length).toBe(2);

  // With the setting off, nothing is downloaded.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("checkbox", { name: /Download missing packages/ }).uncheck();
  await page.keyboard.press("Escape");
  await editor.click();
  await page.keyboard.insertText("\n\\usepackage{tikzcd}");
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForTimeout(500);
  expect((await recorded(page)).fetches.length).toBe(2);
});

/** Opens a project while the packages that follow setup are still on their way. */
async function openEarly(page: Page, text: string, openingBuild = false) {
  await installDesktopDouble(page, { text, openingBuild });
  await page.addInitScript(() => {
    const t = (window as any).testIPC;
    t.holdLater = true;
    t.setupStatus.miktex = false;
    t.setupStatus.later = ["biber", "cm-super"];
  });
  await page.goto("/");
  await page.getByRole("button").filter({ hasText: "Auto test" }).click();
  await page.getByRole("button", { name: "Auto compile" }).click();
}
const release = (page: Page, done: boolean) =>
  page.evaluate((done) => (window as any).testIPC.releaseLater(done), done);

test("large packages arrive in the background without holding up a compile", async ({
  page,
}) => {
  await openEarly(
    page,
    String.raw`\documentclass{article}
\begin{document}Hi\end{document}`,
  );
  const status = page.locator(".statusbar");
  await expect(status).toContainText("Getting the bibliography tool in the background");
  await page.evaluate(() =>
    (window as any).testIPC.emit("package-progress", {
      later: true,
      done: 34_000_000,
      total: 68_000_000,
    }),
  );
  await expect(status).toContainText("34 of 68 MB");
  await page.getByRole("button", { name: /^Compile/ }).click();
  await expect.poll(async () => (await recorded(page)).builds.length).toBe(1);
  // One after the other, then the status bar is quiet again.
  expect((await recorded(page)).later).toEqual(["biber"]);
  await release(page, true);
  await expect(status).toContainText("Getting the extra fonts in the background");
  await expect(status).not.toContainText("MB");
  await release(page, true);
  await expect(status).not.toContainText("Getting");
  expect((await recorded(page)).later).toEqual(["biber", "cm-super"]);
});

test("a document with a biblatex bibliography waits for its tool", async ({ page }) => {
  await openEarly(
    page,
    String.raw`\documentclass{article}
\usepackage[style=authoryear]{biblatex}
\begin{document}Hi\end{document}`,
    true,
  );
  await expect(page.locator(".statusbar")).toContainText("Getting the bibliography tool");
  // The compile that starts as the project opens says what it waits for.
  await expect(page.getByRole("status").filter({ hasText: "still downloading" })).toBeVisible();
  await page.waitForTimeout(300);
  expect((await recorded(page)).builds.length).toBe(0);
  // Offline, it compiles without the references and says so. The next compile tries again.
  await release(page, false);
  await expect.poll(async () => (await recorded(page)).builds.length).toBe(1);
  await expect(
    page.getByRole("status").filter({ hasText: "references will be missing" }),
  ).toBeVisible();
  await page.evaluate(() => (window as any).testIPC.finish(true));
  await release(page, true);
  await page.getByRole("button", { name: /^Compile/ }).click();
  await expect.poll(async () => (await recorded(page)).later).toEqual(["biber", "cm-super", "biber"]);
  expect((await recorded(page)).builds.length).toBe(1);
  await release(page, true);
  await expect.poll(async () => (await recorded(page)).builds.length).toBe(2);
});

test("compiling after an edit runs only what changed; compiling again runs everything", async ({
  page,
}) => {
  await open(
    page,
    String.raw`\documentclass{article}
\begin{document}Hi\end{document}`,
  );
  const compile = async () => {
    const before = (await recorded(page)).builds.length;
    await page.getByRole("button", { name: /^Compile/ }).click();
    await expect.poll(async () => (await recorded(page)).builds.length).toBe(before + 1);
    await page.evaluate(() => (window as any).testIPC.finish(true));
    await expect(page.locator(".build-status")).toContainText("PDF is up to date");
    return (await recorded(page)).builds.at(-1)!.force;
  };
  expect(await compile()).toBe(true);
  await page.getByRole("textbox", { name: "LaTeX source editor" }).click();
  await page.keyboard.insertText("More ");
  expect(await compile()).toBe(false);
  expect(await compile()).toBe(true);
});

import { test, expect, type Page } from "@playwright/test";
import { installDesktopDouble, recorded } from "./desktop-double";

const intro = String.raw`\documentclass{article}
\usepackage{booktabs}
\begin{document}
\section{Method}
We measured the yield of twelve plots over three seasons.
Every plot received the same amount of water.
\section{Results}
`;
const versions = {
  now: `${intro}The covered plots did better in every season, by 14 percent on average.\n\\end{document}\n`,
  draft: `${intro}The covered plots did better in most seasons.\n\\end{document}\n`,
  first: `${intro}\\end{document}\n`,
};

/** Opens a project with three versions: just now, earlier today, and before that. */
async function openHistory(page: Page, options: { mac?: boolean } = {}) {
  // Noon, so that "earlier today" is today wherever the test runs.
  await page.clock.install({ time: new Date(2026, 4, 12, 12, 0) });
  await installDesktopDouble(page, { text: versions.now, ...options });
  await page.addInitScript((versions) => {
    const t = (window as any).testIPC;
    const at = (day: number, hour: number, minute: number) =>
      new Date(2026, 4, day, hour, minute).getTime();
    const [now, draft, first] = [at(12, 11, 58), at(12, 9, 5), at(11, 17, 40)];
    t.versions = [
      { time: now, name: null, restored: null, changes: { "main.tex": "edited" } },
      {
        time: draft,
        name: "Sent to supervisor",
        restored: null,
        changes: { "main.tex": "edited", "refs.bib": "added" },
      },
      { time: first, name: null, restored: null, changes: { "main.tex": "added" } },
    ].map((v) => ({ ...v, files: ["main.tex", "refs.bib"].slice(0, v.time === first ? 1 : 2) }));
    t.texts = {
      [now]: { "main.tex": versions.now, "refs.bib": "@book{a}\n" },
      [draft]: { "main.tex": versions.draft, "refs.bib": "@book{a}\n" },
      [first]: { "main.tex": versions.first },
    };
  }, versions);
  await page.goto("/");
  await page.getByRole("button").filter({ hasText: "Auto test" }).first().click();
  await expect(page.locator(".statusbar")).toBeVisible();
}
const view = (page: Page) => page.getByRole("region", { name: "Version history" });

test("opening and saving a project keep versions", async ({ page }) => {
  await installDesktopDouble(page);
  await page.goto("/");
  await page.getByRole("button").filter({ hasText: "Auto test" }).click();
  await expect.poll(async () => (await recorded(page)).recorded.length).toBe(1);
  expect((await recorded(page)).recorded[0].opened).toBe(true);
  await page.getByRole("textbox", { name: "LaTeX source editor" }).click();
  await page.keyboard.insertText("New ");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(async () => (await recorded(page)).recorded.length).toBe(2);
  const saved = (await recorded(page)).recorded[1];
  expect(saved.opened).toBe(false);
  expect(saved.text).toContain("New ");
});

test("the history shows what changed, word by word, and since then", async ({ page }) => {
  await openHistory(page);
  await page.locator("button.status-saved").click();
  const history = view(page);
  await expect(history.locator("h3")).toHaveText(["Today", "Yesterday"]);
  await expect(history.locator(".history-version")).toHaveCount(3);
  await expect(history.locator(".diff-row.removed mark")).toHaveText(["most seasons"]);
  await expect(history.locator(".diff-row.added")).toContainText("by 14 percent on average");
  await expect(history.locator(".diff-gap")).toHaveText("4 unchanged lines");
  // The newest version is the project as it is, so there is nothing to restore.
  await expect(history.getByRole("button", { name: /Restore/ })).toHaveCount(0);

  // The list has the keyboard from the start.
  await expect(history.locator(".history-version").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(history.getByRole("textbox", { name: "Version name" })).toHaveValue(
    "Sent to supervisor",
  );
  await expect(history.locator(".diff-row.removed")).toHaveCount(0);
  await history.getByRole("button", { name: "Since then" }).click();
  await expect(history.locator(".diff-row.added")).toContainText("by 14 percent on average");
  await history.getByRole("button", { name: "In this version" }).click();
  await history.getByRole("button", { name: "refs.bib", exact: true }).click();
  await expect(history.locator(".diff-row.added")).toHaveText([/@book\{a\}/, /^2\+$/]);
  await expect(history.locator(".diff-row.removed")).toHaveCount(0);
  // Nothing came before the first version, so nothing in it is marked as new.
  await history.locator(".history-version").nth(2).click();
  await expect(history.locator(".diff-row.same")).toHaveCount(9);
  await expect(history.locator(".diff-row:is(.added, .removed)")).toHaveCount(0);
  // In the editor's colours.
  await expect(history.locator(".diff-row .tex-command").first()).toHaveText("\\documentclass");
  await expect(history).toContainText("The first version of this project");
});

test("a version can be named and restored", async ({ page }) => {
  await openHistory(page);
  await page.locator("button.status-saved").click();
  const history = view(page);
  await history.locator(".history-version").nth(2).click();
  const name = history.getByRole("textbox", { name: "Version name" });
  await name.fill("Outline");
  await name.press("Enter");
  await expect(history.locator(".history-version").nth(2)).toContainText("Outline");
  await history.getByRole("button", { name: "Restore main.tex" }).click();
  await expect(history).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Restored main.tex" })).toHaveText(
    "Restored main.tex from “Outline”.",
  );
  await expect(page.locator(".cm-content")).not.toContainText("covered plots");
  const ops = (await recorded(page)).fileOps;
  expect(ops.map((op) => op.command)).toEqual(["name_version", "restore_version"]);
  expect(ops[1]).toMatchObject({ path: "main.tex" });
});

test("the Mac menu opens the history, even before there is one", async ({ page }) => {
  await openHistory(page, { mac: true });
  await page.evaluate(() => {
    const t = (window as any).testIPC;
    t.versions = [];
    t.emit("chrome-action", "history");
  });
  await expect(view(page)).toBeVisible();
  await expect(view(page).locator(".history-version")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(view(page)).toBeHidden();
});

test("the history takes the editor's place and gives it back", async ({ page }) => {
  await openHistory(page, { mac: true });
  const act = (action: string) =>
    page.evaluate((a) => (window as any).testIPC.emit("chrome-action", a), action);
  const chrome = () => page.evaluate(() => (window as any).testIPC.chrome);
  const text = page.locator(".cm-content");
  await text.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("% typed");
  await act("sidebar");
  await expect.poll(async () => (await chrome()).sidebar).toBe(false);

  // The versions need the sidebar, and the toolbar says where you are.
  await act("history");
  await expect(view(page).locator(".history-version")).toHaveCount(3);
  await expect(text).toBeHidden();
  await expect.poll(chrome).toMatchObject({ sidebar: true, file: "Version history" });
  // Undo must not change a document that can't be seen.
  await act("undo");

  // Escape leaves the name field first, then the page.
  await view(page).getByRole("textbox", { name: "Version name" }).fill("Draft");
  await page.keyboard.press("Escape");
  await expect(view(page).getByRole("textbox", { name: "Version name" })).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(view(page)).toHaveCount(0);
  await expect(text).toContainText("% typed");
  await expect.poll(chrome).toMatchObject({ sidebar: false, file: "main.tex" });

  // What needs the editor goes back to it.
  for (const leave of ["review", "find", "compile"]) {
    await act("history");
    await expect(view(page)).toBeVisible();
    await act(leave);
    await expect(view(page)).toHaveCount(0);
    await expect(text).toBeVisible();
  }
  await act("history");
  await view(page).getByRole("button", { name: "Back to editor" }).click();
  await expect(text).toBeVisible();
  // The toolbar's button works both ways.
  await act("history");
  await expect(view(page)).toBeVisible();
  await act("history");
  await expect(view(page)).toHaveCount(0);
});

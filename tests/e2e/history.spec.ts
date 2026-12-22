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
const dialog = (page: Page) => page.getByRole("dialog", { name: "Version history" });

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
  const history = dialog(page);
  await expect(history.locator("h3")).toHaveText(["Today", "Yesterday"]);
  await expect(history.locator(".history-version")).toHaveCount(3);
  await expect(history.locator(".diff-row.removed mark")).toHaveText(["most seasons"]);
  await expect(history.locator(".diff-row.added")).toContainText("by 14 percent on average");
  await expect(history.locator(".diff-gap")).toHaveText("4 unchanged lines");
  // The newest version is the project as it is, so there is nothing to restore.
  await expect(history.getByRole("button", { name: "Restore all files" })).toBeDisabled();

  await history.locator(".history-version").first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(history.getByRole("textbox", { name: "Version name" })).toHaveValue(
    "Sent to supervisor",
  );
  await expect(history.locator(".diff-row.removed")).toHaveCount(0);
  await history.getByRole("button", { name: "Since then" }).click();
  await expect(history.locator(".diff-row.added")).toContainText("by 14 percent on average");
  await history.getByRole("button", { name: "In this version" }).click();
  await history.getByRole("button", { name: "refs.bib", exact: true }).click();
  await expect(history.locator(".diff-row.added")).toContainText("@book{a}");
});

test("a version can be named and restored", async ({ page }) => {
  await openHistory(page);
  await page.locator("button.status-saved").click();
  const history = dialog(page);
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
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).locator(".history-version")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
});

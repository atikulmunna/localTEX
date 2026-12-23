import { test, expect, type Page } from "@playwright/test";
import { textPdf } from "../text-pdf";
import { installDesktopDouble, recorded } from "./desktop-double";

const text = [
  "\\documentclass{article}",
  "\\begin{document}",
  "The searchers start with the same map. The prior is correct, and prior mismatch is outside our claim.",
  "\\end{document}",
].join("\n");
const filler = (from: number) =>
  Array.from({ length: 40 }, (_, i) => ({ x: 126, y: from + 14 * i, text: `Line ${i + 1} of other text` }));
const pdf = textPdf([
  filler(120),
  [
    ...filler(200),
    { x: 126, y: 114, text: "The searchers start with the same map. The prior is" },
    { x: 126, y: 128, text: "correct, and prior mismatch is outside our claim." },
  ],
]);
// The lower line comes first, as it often does.
const view = [128, 114]
  .map((y) => `Output:main.pdf\nPage:2\nx:150\ny:${y}\nh:126\nv:${y + 2}\nW:359\nH:11\n`)
  .join("");
async function open(page: Page, options = {}) {
  await installDesktopDouble(page, {
    text,
    pdf: [...pdf],
    views: { 3: `SyncTeX result begin\n${view}SyncTeX result end\n` },
    edit: "SyncTeX result begin\nInput:main.tex\nLine:3\nColumn:-1\nSyncTeX result end\n",
    ...options,
  });
  await page.goto("/");
  await page.getByRole("button").filter({ hasText: "Auto test" }).first().click();
  await expect(page.locator(".cm-content")).toContainText("The searchers");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await recorded(page)).builds.length).toBe(1);
  await page.evaluate(() => (window as any).testIPC.finish(true));
  await expect(page.locator('.pdf-page[data-page="1"] .textLayer')).toContainText("Line 1 of");
}
/** Puts the cursor after a text in the editor. */
async function cursorAfter(page: Page, part: string) {
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+Home");
  const before = text.slice(0, text.indexOf(part) + part.length).split("\n");
  for (let i = 1; i < before.length; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Home");
  for (let i = 0; i < before.at(-1)!.length; i++) await page.keyboard.press("ArrowRight");
}
/** The lit part of the PDF, in points on its page. */
const lit = (page: Page, which: string) =>
  page.locator(which).first().evaluate((node) => {
    const [part, sheet] = [node, node.closest(".pdf-page")!].map((n) => n.getBoundingClientRect());
    const factor = sheet.width / 595;
    return {
      x: (part.x - sheet.x) / factor,
      y: (part.y - sheet.y) / factor,
      bottom: (part.bottom - sheet.y) / factor,
    };
  });

test("→ shows the cursor's word in the PDF, which lights up and goes dark", async ({ page }) => {
  await open(page);
  await cursorAfter(page, "is corr");
  await page.getByRole("button", { name: "Jump to PDF" }).click();
  const word = page.locator('.pdf-page[data-page="2"] .pdf-light-word');
  await expect(word).toBeVisible();
  await expect(word).toBeInViewport();
  const place = await lit(page, ".pdf-light-word");
  // "correct" starts the second line: its baseline is at 128, and the light is around it.
  expect(place.x).toBeGreaterThan(118);
  expect(place.x).toBeLessThan(130);
  expect(place.y).toBeGreaterThan(114);
  expect(place.y).toBeLessThan(121);
  expect(place.bottom).toBeGreaterThan(128);
  expect(place.bottom).toBeLessThan(134);
  // Typing can go on.
  await expect(page.locator(".cm-content")).toBeFocused();
  await expect(page.locator(".pdf-light")).toHaveCount(0);

  // The next build leaves the reader where they are now.
  const scroller = page.locator(".pdf-scroll");
  await scroller.evaluate((node) => (node.scrollTop = 0));
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await recorded(page)).builds.length).toBe(2);
  await page.evaluate(() => (window as any).testIPC.finish(true));
  await page.waitForTimeout(500);
  // The first page, below its margin; the word is on the second.
  expect(await scroller.evaluate((node) => node.scrollTop)).toBeLessThan(40);
});

test("a click lights up its line, and ← goes from there to the source", async ({ page }) => {
  await open(page);
  const sheet = page.locator('.pdf-page[data-page="1"]');
  const factor = (await sheet.boundingBox())!.width / 595;
  await sheet.click({ position: { x: 160 * factor, y: 145 * factor } });
  await expect(page.locator(".pdf-light")).toBeVisible();
  // The third line, whose baseline is at 148.
  const place = await lit(page, ".pdf-light span");
  expect(place.y).toBeLessThan(148);
  expect(place.bottom).toBeGreaterThan(148);
  expect(place.bottom - place.y).toBeLessThan(18);
  await expect(page.locator(".pdf-light")).toHaveCount(0);

  await page.getByRole("button", { name: "Jump to source" }).click();
  const line = page.locator(".cm-line.cm-lit");
  await expect(line).toContainText("The prior is correct");
  const asked = (await recorded(page)).fileOps.at(-1)!;
  expect([asked.command, asked.page]).toEqual(["synctex", 1]);
  expect(Math.hypot(asked.x - 160, asked.y - 145)).toBeLessThan(3);
  await expect(line).toHaveCount(0);
});

test("← without a click starts at what is being read, and a double-click still jumps", async ({ page }) => {
  await open(page);
  await page.locator(".pdf-scroll").evaluate((node) => (node.scrollTop = node.scrollHeight));
  await page.getByRole("button", { name: "Jump to source" }).click();
  await expect(page.locator(".cm-lit")).toBeVisible();
  const first = (await recorded(page)).fileOps.at(-1)!;
  expect(first.page).toBe(2);
  // On a line of text, not between two.
  await expect(page.locator('.pdf-page[data-page="2"] .pdf-light')).toBeVisible();
  await expect(page.locator(".cm-lit")).toHaveCount(0);
  const sheet = page.locator('.pdf-page[data-page="2"]');
  await sheet.dblclick({ position: { x: 200, y: 300 } });
  await expect(page.locator(".cm-lit")).toBeVisible();
  // The arrows belong to the line between the two sides.
  await page.keyboard.press("ControlOrMeta+j");
  await expect(page.getByRole("button", { name: "Jump to source" })).toBeHidden();
});

import { nonProse } from "./core.ts";
import type { SyncBox, SyncTarget } from "./types.ts";

/**
 * Finding one place in both the source and the PDF. SyncTeX knows which lines of the PDF a
 * source line became, but not where in them the cursor's word is; the words around it tell.
 */

/** A word printed in the PDF. Its parts are two when it is hyphenated at the end of a line. */
export interface PdfWord {
  text: string;
  page: number;
  parts: Rect[];
}
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Place {
  page: number;
  line: Rect;
  /** The cursor's own word, when it is printed as it is written. */
  word: Rect[];
}
/** What PDF.js reports about a page's text. */
export interface TextRun {
  str: string;
  transform: number[];
  width: number;
  fontName: string;
}

const wordPattern = /[\p{L}\p{M}\p{N}]+/gu;
const comparable = (text: string) => text.normalize("NFKC").toLowerCase();

/** Every box in the answer to `synctex view`, in PDF points from the page's top left corner. */
export function syncBoxes(output: string): SyncBox[] {
  const boxes: SyncBox[] = [];
  const seen = new Set<string>();
  for (const record of output.split(/^Page:/m).slice(1)) {
    const read = (key: string) =>
      Number(new RegExp(`^${key}:(.*)$`, "m").exec(record)?.[1] ?? 0);
    const page = parseInt(record, 10);
    // v is the bottom of the box and H its height.
    const box = {
      page,
      x: read("h"),
      y: read("v") - read("H"),
      width: read("W"),
      height: read("H"),
    };
    const key = Object.values(box).map((n) => n.toFixed(1)).join(" ");
    if (page > 0 && !seen.has(key)) boxes.push(box);
    seen.add(key);
  }
  const solid = boxes.filter((box) => box.width > 0 && box.height > 0);
  return solid.length ? solid : boxes;
}

/** The printed words around a place in the source, and which of them is there or nearest. */
export function wordsAt(text: string, offset: number) {
  const reach = 600;
  const skipped = nonProse(text);
  const words: { text: string; from: number; to: number }[] = [];
  const add = (from: number, to: number) => {
    for (const match of text.slice(from, to).matchAll(wordPattern)) {
      const start = from + match.index;
      if (start + match[0].length > offset - reach && start < offset + reach)
        words.push({ text: comparable(match[0]), from: start, to: start + match[0].length });
    }
  };
  let last = 0;
  for (const [from, to] of skipped) {
    add(last, from);
    last = to;
  }
  add(last, text.length);
  const distance = (w: { from: number; to: number }) => Math.max(w.from - offset, offset - w.to, 0);
  let at = 0;
  words.forEach((w, i) => {
    if (distance(w) < distance(words[at])) at = i;
  });
  return {
    words: words.map((w) => w.text),
    at,
    exact: words.length > 0 && distance(words[at]) === 0,
  };
}

/** The words of a page. `measure` gives a text's width in its font, in any unit. */
export function pdfWords(
  runs: TextRun[],
  page: number,
  /** The page's own transform at 100%, which puts the origin at the top left. */
  view: number[],
  measure: (text: string, font: string) => number = (text) => text.length,
): PdfWord[] {
  const words: PdfWord[] = [];
  const hyphenated = new Set<PdfWord>();
  // Where the last run ended, to join a word that changes font half-way.
  let end = { x: NaN, baseline: NaN, open: false };
  for (const { str, transform: t, width, fontName } of runs) {
    const size = Math.hypot(t[2], t[3]);
    // Text that isn't upright, such as an axis label, has no line to light up.
    if (!str || Math.abs(view[1] * t[0] + view[3] * t[1]) > 0.01 * size) continue;
    const x = view[0] * t[4] + view[2] * t[5] + view[4];
    const baseline = view[1] * t[4] + view[3] * t[5] + view[5];
    const scale = width / (measure(str, fontName) || 1);
    const at = (index: number) => x + measure(str.slice(0, index), fontName) * scale;
    const joins =
      end.open && Math.abs(baseline - end.baseline) < 1 && Math.abs(x - end.x) < 0.1 * size;
    for (const match of str.matchAll(wordPattern)) {
      const from = at(match.index);
      const rect = {
        x: from,
        y: baseline - 0.8 * size,
        width: at(match.index + match[0].length) - from,
        height: 1.05 * size,
      };
      const previous = words.at(-1);
      if (joins && match.index === 0 && previous) {
        previous.text += comparable(match[0]);
        previous.parts.at(-1)!.width = rect.x + rect.width - previous.parts.at(-1)!.x;
      } else words.push({ text: comparable(match[0]), page, parts: [rect] });
    }
    end = { x: x + width, baseline, open: /[\p{L}\p{M}\p{N}]$/u.test(str) };
    if (/\p{L}[-‐\u00ad]$/u.test(str) && words.length) hyphenated.add(words.at(-1)!);
  }
  return joinHyphenated(words, hyphenated);
}
/** Puts the halves of a word back together, past the line number that may stand between them. */
function joinHyphenated(words: PdfWord[], hyphenated: Set<PdfWord>) {
  const joined: PdfWord[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const below = (w?: PdfWord) => w && w.parts[0].y > word.parts[0].y + 0.5 * word.parts[0].height;
    const skip = /^\d+$/.test(words[i + 1]?.text ?? "") && small(words[i + 1], word) ? 2 : 1;
    const rest = words[i + skip];
    if (hyphenated.has(word) && below(rest)) {
      joined.push(...words.slice(i + 1, i + skip));
      joined.push({ ...word, text: word.text + rest.text, parts: [...word.parts, ...rest.parts] });
      i += skip;
    } else joined.push(word);
  }
  return joined;
}
/** Line numbers and footnote marks are set much smaller than the text beside them. */
const small = (word: PdfWord, beside: PdfWord) =>
  word.parts[0].height < 0.65 * beside.parts[0].height;

/** The line of text that `part` belongs to, without its line number or the next column. */
function lineOf(words: PdfWord[], page: number, part: Rect): Rect {
  const middle = part.y + part.height / 2;
  const beside = words
    .filter((w) => w.page === page)
    .flatMap((w) => w.parts)
    .filter(
      (p) =>
        p.height >= 0.65 * part.height &&
        Math.abs(p.y + p.height / 2 - middle) < 0.5 * part.height,
    )
    .sort((a, b) => a.x - b.x);
  let [left, right] = [part.x, part.x + part.width];
  const gap = 1.2 * part.height;
  for (const p of beside) if (p.x >= part.x && p.x - right < gap) right = Math.max(right, p.x + p.width);
  for (const p of beside.reverse())
    if (p.x <= part.x && left - (p.x + p.width) < gap) left = Math.min(left, p.x);
  return { x: left, y: part.y, width: right - left, height: part.height };
}

/** Where in the PDF the cursor's word is, or else the line that the nearest word is on. */
export function findInPdf(words: PdfWord[], target: SyncTarget): Place | null {
  const inside = (word: PdfWord) =>
    word.parts.some((p) => {
      const [x, y] = [p.x + p.width / 2, p.y + p.height / 2];
      return target.boxes.some(
        (b) =>
          b.page === word.page &&
          x > b.x - 2 && x < b.x + b.width + 2 &&
          y > b.y - 2 && y < b.y + b.height + 2,
      );
    });
  /** How well the words on both sides agree, with room for a line number, a citation or math. */
  const agreement = (source: number, printed: number) => {
    let score = 0;
    for (let k = 1; k <= 4; k++) {
      const [before, after] = [target.words[source - k], target.words[source + k]];
      for (let step = Math.max(1, k - 1); step <= k + 3; step++)
        if (before && words[printed - step]?.text === before) { score += 1 / k; break; }
      for (let step = Math.max(1, k - 1); step <= k + 3; step++)
        if (after && words[printed + step]?.text === after) { score += 1 / k; break; }
    }
    return score;
  };
  // The word itself first, then its neighbours, nearest first.
  for (let distance = 0; distance <= 8; distance++)
    for (const source of new Set([target.at - distance, target.at + distance])) {
      const own = distance === 0 && target.exact;
      let best = -1;
      // Captions and footnotes can be printed away from where SyncTeX puts them, so the word
      // itself may also be elsewhere on the page if nearly everything around it agrees.
      let bestScore = 1.9;
      words.forEach((word, i) => {
        if (word.text !== target.words[source]) return;
        const near = inside(word);
        if (!near && !own) return;
        const score = agreement(source, i) + (near ? 2 : -1);
        if (score > bestScore) [best, bestScore] = [i, score];
      });
      if (best < 0) continue;
      const { page, parts } = words[best];
      return { page, line: lineOf(words, page, parts[0]), word: own ? parts : [] };
    }
  return null;
}

/** The line of text at a point of a page, if one is there. */
export function lineAt(words: PdfWord[], page: number, x: number, y: number): Rect | null {
  let nearest: Rect | null = null;
  let least = 24;
  for (const word of words)
    for (const p of word.page === page ? word.parts : []) {
      const away = Math.hypot(
        Math.max(p.x - x, x - p.x - p.width, 0),
        // Between two lines the closer one counts; being beside a line costs less.
        3 * Math.max(p.y - y, y - p.y - p.height, 0),
      );
      if (away < least) [nearest, least] = [p, away];
    }
  return nearest && lineOf(words, page, nearest);
}

/** The line of text nearest to a height on the page, leaving out what is in its margins. */
export function lineNear(words: PdfWord[], y: number, height: number): Rect | null {
  const heights = words.map((w) => w.parts[0].height).sort((a, b) => a - b);
  const usual = heights[heights.length >> 1] ?? 0;
  let nearest: PdfWord | null = null;
  const away = (word: PdfWord) => Math.abs(word.parts[0].y + word.parts[0].height / 2 - y);
  for (const word of words) {
    const part = word.parts[0];
    if (part.height < 0.65 * usual || part.y < 0.07 * height || part.y > 0.92 * height) continue;
    if (!nearest || away(word) < away(nearest) - 1) nearest = word;
  }
  return nearest && lineOf(words, nearest.page, nearest.parts[0]);
}

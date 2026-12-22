export interface Part {
  text: string;
  changed: boolean;
}
export type DiffRow =
  | {
      kind: "same" | "added" | "removed";
      /** The line's number in the newer text, or in the older one if it was removed. */
      line: number;
      /** The line in pieces, so one changed word in a long paragraph stands out. */
      parts: Part[];
    }
  | { kind: "gap"; lines: number };

/** One step from the older list to the newer one; `from` and `to` are places in them. */
interface Step {
  kind: "same" | "added" | "removed";
  from: number;
  to: number;
}

/**
 * The shortest way to turn one list into the other (Myers' algorithm), or null when they
 * are further apart than `limit` additions and removals.
 */
function compare(a: string[], b: string[], limit: number): Step[] | null {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  const most = Math.min(limit, n + m);
  // For each number of changes, how far each diagonal gets.
  const history: Int32Array[] = [];
  let reach = new Int32Array(2 * most + 3);
  const middle = most + 1;
  let found = n + m === 0;
  for (let changes = 0; !found && changes <= most; changes++) {
    history.push(reach.slice());
    for (let k = -changes; k <= changes; k += 2) {
      let x =
        k === -changes || (k !== changes && reach[middle + k - 1] < reach[middle + k + 1])
          ? reach[middle + k + 1]
          : reach[middle + k - 1] + 1;
      while (x < n && x - k < m && a[start + x] === b[start + x - k]) x++;
      reach[middle + k] = x;
      if (x >= n && x - k >= m) {
        found = true;
        break;
      }
    }
  }
  if (!found) return null;
  const middlePart: Step[] = [];
  let x = n;
  let y = m;
  for (let changes = history.length - 1; changes >= 0; changes--) {
    const before = history[changes];
    const k = x - y;
    const down =
      k === -changes || (k !== changes && before[middle + k - 1] < before[middle + k + 1]);
    const fromK = down ? k + 1 : k - 1;
    const fromX = changes ? before[middle + fromK] : 0;
    const fromY = changes ? fromX - fromK : 0;
    while (x > fromX && y > fromY && x > 0 && y > 0) {
      if (changes && x === (down ? fromX : fromX + 1) && y === (down ? fromY + 1 : fromY))
        break;
      x--;
      y--;
      middlePart.push({ kind: "same", from: start + x, to: start + y });
    }
    if (!changes) break;
    middlePart.push({
      kind: down ? "added" : "removed",
      from: start + fromX,
      to: start + fromY,
    });
    x = fromX;
    y = fromY;
  }
  const steps: Step[] = [];
  for (let i = 0; i < start; i++) steps.push({ kind: "same", from: i, to: i });
  steps.push(...middlePart.reverse());
  for (let i = 0; endA + i < a.length; i++)
    steps.push({ kind: "same", from: endA + i, to: endB + i });
  return steps;
}

const words = (line: string) => line.match(/\s+|[\p{L}\p{M}\p{N}]+|[^]/gu) ?? [];

/** Marks the words that differ between two versions of a line, if they are alike at all. */
function compareLine(before: string, after: string): [Part[], Part[]] | null {
  const a = words(before);
  const b = words(after);
  const steps = compare(a, b, 400);
  if (!steps) return null;
  const old: Part[] = [];
  const now: Part[] = [];
  const add = (parts: Part[], text: string, changed: boolean) => {
    const last = parts.at(-1);
    if (last?.changed === changed) last.text += text;
    else parts.push({ text, changed });
  };
  let shared = 0;
  for (const { kind, from, to } of steps) {
    if (kind !== "added") add(old, a[from], kind === "removed");
    if (kind !== "removed") add(now, b[to], kind === "added");
    if (kind === "same") shared += a[from].trim().length;
  }
  const longer = Math.max(before.trim().length, after.trim().length);
  return shared >= longer * 0.3 ? [joinWords(old), joinWords(now)] : null;
}
/** Marks changed words next to each other as one change, with the space between them. */
function joinWords(parts: Part[]): Part[] {
  const joined: Part[] = [];
  parts.forEach((part, i) => {
    const space =
      !part.changed && !part.text.trim() && parts[i - 1]?.changed && parts[i + 1]?.changed;
    const last = joined.at(-1);
    const changed = part.changed || Boolean(space);
    if (last && last.changed === changed) last.text += part.text;
    else joined.push({ text: part.text, changed });
  });
  return joined;
}

/** A text as it is, with nothing marked. */
export const plainText = (text: string): DiffRow[] =>
  text.split("\n").map((line, i) => ({
    kind: "same",
    line: i + 1,
    parts: [{ text: line, changed: false }],
  }));
/**
 * What changed from one text to another, with `context` unchanged lines around it. A file
 * that isn't there is null, which is not the same as an empty one.
 */
export function diffText(
  before: string | null,
  after: string | null,
  context = 3,
): DiffRow[] {
  const a = before?.split("\n") ?? [];
  const b = after?.split("\n") ?? [];
  // Texts with almost nothing in common are shown as one replaced by the other.
  const steps: Step[] = compare(a, b, 2000) ?? [
    ...a.map((_, from): Step => ({ kind: "removed", from, to: 0 })),
    ...b.map((_, to): Step => ({ kind: "added", from: a.length, to })),
  ];
  const whole = (text: string): Part[] => [{ text, changed: false }];
  const rows: DiffRow[] = [];
  let same: DiffRow[] = [];
  const flush = (last: boolean) => {
    const head = rows.length ? context : 0;
    const tail = last ? 0 : context;
    const hidden = same.length - head - tail;
    // A gap takes a line itself, so it has to save more than that.
    if (hidden > 1)
      same.splice(head, hidden, { kind: "gap", lines: hidden });
    rows.push(...same);
    same = [];
  };
  for (let i = 0; i < steps.length; ) {
    if (steps[i].kind === "same") {
      same.push({ kind: "same", line: steps[i].to + 1, parts: whole(b[steps[i].to]) });
      i++;
      continue;
    }
    flush(false);
    const removed: number[] = [];
    const added: number[] = [];
    for (; i < steps.length && steps[i].kind !== "same"; i++) {
      if (steps[i].kind === "removed") removed.push(steps[i].from);
      else added.push(steps[i].to);
    }
    const pairs = removed.map((from, at) =>
      at < added.length ? compareLine(a[from], b[added[at]]) : null,
    );
    removed.forEach((from, at) =>
      rows.push({ kind: "removed", line: from + 1, parts: pairs[at]?.[0] ?? whole(a[from]) }),
    );
    added.forEach((to, at) =>
      rows.push({ kind: "added", line: to + 1, parts: pairs[at]?.[1] ?? whole(b[to]) }),
    );
  }
  if (!rows.length) return [];
  flush(true);
  return rows;
}

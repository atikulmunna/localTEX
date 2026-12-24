import type { DocumentFile, ProjectFile } from "./types";

/**
 * The files that differ between two looks at a project: changed, new or gone. `known` has
 * the revisions of the text files as they were, so the same text saved again is no change.
 */
export function changedFiles(
  before: ProjectFile[],
  after: ProjectFile[],
  known: Map<string, string>,
  documents: DocumentFile[],
): ProjectFile[] {
  const old = new Map(before.map((file) => [file.path, file]));
  const revisions = new Map(documents.map((d) => [d.path, d.revision]));
  const changed = after.filter((file) => {
    const was = old.get(file.path);
    if (!was) return true;
    old.delete(file.path);
    const [earlier, now] = [known.get(file.path), revisions.get(file.path)];
    if (earlier && now) return earlier !== now;
    return was.size !== file.size || was.modified !== file.modified;
  });
  return [...changed, ...old.values()];
}

/** When a compile ran, in milliseconds since 1970; `ended` is Infinity while it does. */
export interface BuildSpan {
  started: number;
  ended: number;
}
/**
 * Tells the files that LaTeX's tools write into the project (a plot, a table) from those that
 * people change. Compiling after the former would never end. Either may change during a
 * compile, but only LaTeX's own change in one after the other and never in between.
 */
export class OwnFiles {
  private seen = new Map<string, { build: number; times: number }>();

  /** Whether the change to `file` calls for a compile. `build` is the latest one. */
  matters(file: ProjectFile, build: BuildSpan): boolean {
    const at = file.modified ?? 0;
    if (at < build.started || at > build.ended) {
      this.seen.delete(file.path);
      return true;
    }
    const last = this.seen.get(file.path);
    if (last?.build === build.started) return last.times <= 3;
    const times = (last?.times ?? 0) + 1;
    this.seen.set(file.path, { build: build.started, times });
    return times <= 3;
  }
}

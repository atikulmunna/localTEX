export type Engine = "pdflatex" | "xelatex" | "lualatex";
export interface ProjectConfig {
  version: number;
  root: string | null;
  engine: Engine | null;
  shellEscape: boolean;
  latexmkrc: boolean;
}
export interface ProjectFile {
  path: string;
  size: number;
  /** When it last changed, in milliseconds since 1970. */
  modified?: number;
  editable: boolean;
}
export interface Project {
  id: string;
  name: string;
  directory: string;
  files: ProjectFile[];
  /** Every non-hidden folder, so empty ones still appear in the tree. */
  folders: string[];
  roots: string[];
  config: ProjectConfig;
}
export interface DocumentFile {
  path: string;
  text: string;
  revision: string;
  /** "UTF-8" or "Windows-1252"; saving keeps the file's own encoding. */
  encoding?: string;
}
export interface BufferFile extends DocumentFile {
  savedText: string;
  conflict?: DocumentFile;
  missing?: boolean;
}
export interface Draft extends DocumentFile {
  project: string;
}
export interface Settings {
  recent: string[];
  /** When each recent project was last opened, in milliseconds since 1970. */
  opened?: Record<string, number>;
  toolDirectory: string | null;
}
export interface ToolStatus {
  name: string;
  available: boolean;
  detail: string;
}
export type SetupStep = "tools" | "packages" | "verify";
export type SetupProblem =
  | "missing-tex"
  | "missing-latexmk"
  | "missing-perl"
  | "package-manager"
  | "download"
  | "sample"
  | "cancelled";
export interface SetupOutcome {
  distribution: string;
  miktex: boolean;
  /** Whether localTEX can install packages into this distribution. */
  installs: boolean;
  installed: string[];
  /** Large packages that arrive in the background once setup is done. */
  later?: string[];
}
export interface SetupFailure {
  step: SetupStep;
  problem: SetupProblem;
  text: string;
}
export type SetupEvent = { runId: string } & (
  | {
      kind: "step";
      step: SetupStep;
      state: "running" | "done" | "skipped";
      text: string;
    }
  | {
      kind: "progress";
      step: SetupStep;
      done: number;
      total: number;
      /** Whether `done` and `total` count bytes. */
      bytes?: boolean;
      text: string;
    }
  | { kind: "line"; text: string }
  | { kind: "finished"; success: true; outcome: SetupOutcome }
  | { kind: "finished"; success: false; failure: SetupFailure }
);
export interface SetupStatus {
  complete: boolean;
  running: boolean;
  distribution: string | null;
  miktex: boolean | null;
  installs: boolean | null;
  later?: string[];
}
/** The project's text files as they were at some time. */
export interface Version {
  time: number;
  name: string | null;
  /** The time of the version it was restored from. */
  restored: number | null;
  /** What is different from the version before it. */
  changes: Record<string, "added" | "edited" | "removed">;
  files: string[];
}
/** How far a package download is, in bytes. */
export interface PackageProgress {
  /** Whether this is the background download that follows setup. */
  later: boolean;
  done: number;
  total: number;
}
export interface BuildEvent {
  projectId: string;
  buildId: string;
  kind: "started" | "output" | "finished";
  text: string;
  success: boolean;
}
export interface Diagnostic {
  severity: "error" | "warning";
  message: string;
  path?: string;
  line?: number;
  /** Raised while reading the bibliography LaTeX generates from the project's .bib file. */
  bibliography?: boolean;
}
export interface OutlineItem {
  title: string;
  line: number;
  level: number;
  path: string;
}
export interface SearchResult {
  path: string;
  line: number;
  text: string;
}
/** A place in the PDF, in points from the page's top left corner. */
export interface SyncPoint {
  page: number;
  x: number;
  y: number;
}
export interface SyncBox extends SyncPoint {
  width: number;
  height: number;
}
/** What to show in the PDF: the boxes a source line became, and the words around the cursor. */
export interface SyncTarget {
  boxes: SyncBox[];
  words: string[];
  /** Which of the words the cursor is at, or nearest to. */
  at: number;
  exact: boolean;
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open, save, confirm } from "@tauri-apps/plugin-dialog";
import { openUrl as openUrlInBrowser, revealItemInDir } from "@tauri-apps/plugin-opener";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { EditorView } from "@codemirror/view";
import { redo, toggleComment, undo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Command,
  FilePlus2,
  FolderPlus,
  FileArchive,
  FileText,
  Files,
  FolderOpen,
  Hash,
  ImageOff,
  ListTree,
  ArrowUpCircle,
  History as HistoryIcon,
  Loader2,
  Maximize2,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
  Terminal,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import { api, desktop } from "./api";
import { Editor, clearEditorStates, forgetEditorState, lightLine } from "./Editor";
import { PdfPreview, type PdfHandle } from "./PdfPreview";
import { Modal } from "./Modal";
import { HistoryView } from "./History";
import { PackageStatus } from "./PackageStatus";
import { syncBoxes, wordsAt } from "./jump";
import { projectToReopen, reopenAfterUpdate, useUpdates, type Update } from "./updates";
import { UpdateDialog } from "./UpdateDialog";
import { SetupDialog } from "./Setup";
import { Home } from "./Home";
import { FileGlyph, FileTree, previewable } from "./FileTree";
import { FilePreview } from "./FilePreview";
import { EditorToolbar } from "./EditorToolbar";
import {
  applySetupEvent,
  beginSetup,
  firstLine,
  idleSetup,
  setupProgress,
  type SetupView,
} from "./setupState";
import {
  countWords,
  diagnostics,
  draftFigures,
  needsBiber,
  requiredFiles,
  missingFiles,
  outline,
  relativeSource,
  resolveBuild,
  searchProject,
  syncFields,
} from "./core";
import { demoDocuments, demoProject } from "./demo";
import { SerialQueue } from "./serial";
import { toggleWrap } from "./formatting";
import { changedFiles, OwnFiles, type BuildSpan } from "./outside";
import { fileManager, keys, latexDownload, mac, plainPath, trash } from "./platform";
import type {
  BufferFile,
  BuildEvent,
  DocumentFile,
  Draft,
  Engine,
  Project,
  ProjectConfig,
  Settings,
  SetupEvent,
  SyncPoint,
  SyncTarget,
  ToolStatus,
} from "./types";

const readPreference = <T,>(key: string, fallback: T): T => {
  try {
    return (
      JSON.parse(localStorage.getItem(`localtex.${key}`) ?? "null") ?? fallback
    );
  } catch {
    return fallback;
  }
};
const persist = (key: string, value: unknown) =>
  localStorage.setItem(`localtex.${key}`, JSON.stringify(value));
const darkMode = window.matchMedia("(prefers-color-scheme: dark)");
const filename = (path: string) =>
  path.replaceAll("\\", "/").split("/").at(-1) ?? path;
/** "bn-BD" becomes "Bangla (Bangladesh)", in the reader's own language. */
const languageName = (tag: string) => {
  try {
    return (
      new Intl.DisplayNames([navigator.language], { type: "language" }).of(tag) ??
      tag
    );
  } catch {
    return tag;
  }
};
const engineNames: Record<Engine, string> = {
  pdflatex: "pdfLaTeX",
  xelatex: "XeLaTeX",
  lualatex: "LuaLaTeX",
};

/** What the Mac app's toolbar and menus can do without leaving the version history. */
const staysInHistory = new Set([
  "sidebar",
  "auto",
  "save",
  "share",
  "stop",
  "updates",
  "history",
  "close-tab",
  "undo",
  "redo",
]);
export default function App() {
  const [project, setProject] = useState<Project | null>(null),
    projectRef = useRef<Project | null>(null);
  const buffers = useRef(new Map<string, BufferFile>());
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState("");
  const activeRef = useRef("");
  const [bufferVersion, setBufferVersion] = useState(0);
  const [, setDirtyVersion] = useState(0);
  const editor = useRef<EditorView | null>(null);
  const [documents, setDocuments] = useState<DocumentFile[]>([]);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  // On a Mac the appearance follows the system until one is chosen.
  const [theme, setTheme] = useState<"system" | "light" | "dark">(() =>
    readPreference("theme", mac ? "system" : "light"),
  );
  const [systemDark, setSystemDark] = useState(() => darkMode.matches);
  const dark = theme === "system" ? systemDark : theme === "dark";
  const [mode, setMode] = useState<"write" | "review">(() =>
    readPreference("mode", "review"),
  );
  const [sidebar, setSidebar] = useState(true);
  const [sideTab, setSideTab] = useState<"files" | "outline" | "search">(
    "files",
  );
  const [query, setQuery] = useState("");
  const [split, setSplit] = useState(() => readPreference("split", 52));
  const [settings, setSettings] = useState<Settings>({
    recent: [],
    toolDirectory: null,
  });
  const [modal, setModal] = useState<
    | "settings"
    | "new"
    | "file"
    | "rename"
    | "commands"
    | "help"
    | "setup"
    | "folder"
    | "main"
    | "history"
    | "update"
    | null
  >(null);
  const modalRef = useRef(modal);
  modalRef.current = modal;
  const [mainChoice, setMainChoice] = useState("");
  // Errors in the last build, so a PDF with the same errors doesn't reopen Problems.
  const buildErrors = useRef(0);
  // The draft-figures note was closed for this project, for people who want draft mode.
  const [draftDismissed, setDraftDismissed] = useState(false);
  // Told when the running build finishes, with whether it produced a PDF (used by Export).
  const buildDone = useRef<((pdf: boolean) => void) | null>(null);
  const [newName, setNewName] = useState("Untitled research");
  const [template, setTemplate] = useState<"article" | "thesis">("article");
  const [fileName, setFileName] = useState("");
  // The folder new files, folders and added files go into ("" is the project root).
  const [folder, setFolder] = useState("");
  const [renaming, setRenaming] = useState("");
  const [dropping, setDropping] = useState(false);
  const [tools, setTools] = useState<ToolStatus[]>([]);
  const [checking, setChecking] = useState(false);
  const [toolMessage, setToolMessage] = useState("");
  const [toolDir, setToolDir] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [autoCompile, setAutoCompile] = useState(() =>
    readPreference("autoCompileOnEdit", true),
  );
  const [downloadPackages, setDownloadPackages] = useState(() =>
    readPreference("downloadPackages", true),
  );
  const [updateNotices, setUpdateNotices] = useState(() =>
    readPreference("updateNotices", true),
  );
  const downloadRef = useRef(downloadPackages);
  downloadRef.current = downloadPackages;
  // Package and class files already checked this session, and the download in progress.
  const checkedFiles = useRef(new Set<string>());
  const packageFetch = useRef<Promise<void> | null>(null);
  const [fetchingPackages, setFetchingPackages] = useState(false);
  // Large packages that setup left for later: the one arriving now, and what waits for each.
  const [laterPackage, setLaterPackage] = useState<string | null>(null);
  const laterRuns = useRef(new Map<string, Promise<boolean>>());
  const laterQueue = useRef<Promise<unknown>>(Promise.resolve());
  // Whether the build that is starting waits for a download, not yet for LaTeX.
  const waitingForPackages = useRef(false);
  // Whether the next manual build runs every tool again, whatever changed.
  const runAll = useRef(false);
  const [spellcheck, setSpellcheck] = useState(() =>
    readPreference("spellcheck", true),
  );
  const [spellLanguage, setSpellLanguage] = useState(() =>
    readPreference("spellLanguage", ""),
  );
  // Dictionaries installed on this computer, such as en-US or bn-BD.
  const [spellLanguages, setSpellLanguages] = useState<string[]>([]);
  const language = spellLanguages.includes(spellLanguage)
    ? spellLanguage
    : (spellLanguages.find(
        (l) => l.toLowerCase() === navigator.language.toLowerCase(),
      ) ??
      spellLanguages.find((l) => l.startsWith("en")) ??
      spellLanguages[0] ??
      "");
  const spelling = useMemo(
    () =>
      desktop && language
        ? {
            check: (text: string) => api.checkSpelling(language, text),
            suggest: (word: string) => api.spellingSuggestions(language, word),
            add: (word: string) => api.addToDictionary(language, word),
          }
        : null,
    [language],
  );
  const [setup, setSetupView] = useState<SetupView>(idleSetup);
  const setupRef = useRef(setup);
  // Setup streams many lines; apply them in batches instead of one render per line.
  const setupQueue = useRef<SetupEvent[]>([]);
  const setupFlush = useRef<ReturnType<typeof setTimeout> | null>(null);
  const buildAfterSetup = useRef(false);
  /** Counts the projects opened, each of which is compiled once it is on screen. */
  const [openings, setOpenings] = useState(0);
  /** The project is being closed, so its build is stopped without showing its log. */
  const leaving = useRef(false);
  const [buildStatus, setBuildStatus] = useState<
    "idle" | "running" | "success" | "failed" | "cancelled"
  >("idle");
  const buildId = useRef<string | null>(null);
  const buildSpan = useRef<BuildSpan>({ started: 0, ended: 0 });
  const ownFiles = useRef(new OwnFiles());
  const queued = useRef(false);
  const buildRoot = useRef<string | null>(null);
  const [log, setLog] = useState("");
  const logRef = useRef("");
  const [showOutput, setShowOutput] = useState(false);
  const [outputTab, setOutputTab] = useState<"issues" | "log">("issues");
  const [pdf, setPdf] = useState<Uint8Array | null>(null);
  const [pdfStale, setPdfStale] = useState(false);
  const [sync, setSync] = useState<SyncTarget | null>(null);
  const preview = useRef<PdfHandle>(null);
  const [recovery, setRecovery] = useState<Draft[]>([]);
  const [commandQuery, setCommandQuery] = useState("");
  const [savedAt, setSavedAt] = useState("All changes saved");
  const editSerial = useRef(0),
    buildSerial = useRef(0);
  const saves = useRef(new SerialQueue());
  const recoveryWrites = useRef(new SerialQueue());
  const startingBuild = useRef(false);
  const indexTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actions = useRef({
    build: async (_automatic = false, _install = false, _final = false) => false,
    setup: (_e: SetupEvent) => {},
    drop: async (_paths: string[]) => {},
    packages: async () => {},
    external: async () => {},
    event: async (_e: BuildEvent) => {},
    save: async () => {},
    open: async () => {},
    safeLeave: async () => true,
    sync: async () => {},
    chrome: (_action: string) => {},
  });
  const buffer = buffers.current.get(active);
  const dirty = Array.from(buffers.current.values()).some(
    (b) => b.text !== b.savedText,
  );
  const issues = useMemo(() => diagnostics(log), [log]);
  const errorCount = issues.filter((i) => i.severity === "error").length;
  const missing = useMemo(() => missingFiles(log), [log]);
  const sections = useMemo(() => outline(documents), [documents]);
  const results = useMemo(
    () => searchProject(documents, query),
    [documents, query],
  );
  const buildOptions = project
    ? resolveBuild(project, buffer, currentDocs())
    : { root: null, engine: "pdflatex" as Engine };
  // What "Auto" would choose, shown beside the engine setting.
  const autoEngine = project
    ? resolveBuild(
        { ...project, config: { ...project.config, engine: null } },
        buffer,
        currentDocs(),
      ).engine
    : "pdflatex";
  // Likewise the document "Auto" compiles, if it can tell.
  const autoRoot = project
    ? resolveBuild(
        { ...project, config: { ...project.config, root: null } },
        buffer,
        currentDocs(),
      ).root
    : null;
  // The cursor's line, so the toolbar can show whether it is a heading.
  const currentLine = (() => {
    const doc = buffer ? editor.current?.state.doc : undefined;
    return doc ? doc.line(Math.min(cursor.line, doc.lines)).text : "";
  })();
  const rcFile = project?.files.find(
    (f) => f.path === "latexmkrc" || f.path === ".latexmkrc",
  )?.path;
  // The index refreshes shortly after typing pauses, so counting follows it.
  const words = useMemo(
    () => countWords(buildOptions.root, currentDocs()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [documents, buildOptions.root],
  );
  // A draft option makes LaTeX draw figures as empty boxes; the PDF pane says so.
  const draft = useMemo(
    () => draftFigures(buildOptions.root, currentDocs()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [documents, buildOptions.root],
  );
  const notify = useCallback(
    (message: unknown) => setNotice(String(message)),
    [],
  );
  const updates = useUpdates(desktop && updateNotices, (update) =>
    notify(
      `localTEX ${update.version} is out. ${mac ? "You can install it from Settings." : "Settings has a link to it."}`,
    ),
  );
  /** The Mac app installs a new version itself; elsewhere its page has the download. */
  const offerUpdate = (update: Update) => {
    if (!mac) return openUrl(update.url);
    setNotice("");
    setModal("update");
  };
  /** The new version is in place: saves everything, and opens it. */
  async function reopenUpdated() {
    if (autoTimer.current) clearTimeout(autoTimer.current);
    queued.current = false;
    await saveAll(false);
    if (projectRef.current) reopenAfterUpdate(projectRef.current.directory);
    await api.reopenUpdated();
  }
  async function checkForUpdate() {
    try {
      const update = await updates.check();
      if (update) offerUpdate(update);
      else notify(`localTEX ${updates.current} is the newest version.`);
    } catch {
      notify("Couldn’t look for a new version. Check your connection and try again.");
    }
  }
  function updateProject(p: Project | null) {
    projectRef.current = p;
    setProject(p);
  }
  function selectActive(path: string) {
    activeRef.current = path;
    setActive(path);
    setCursor({ line: 1, column: 1 });
  }
  function currentDocs() {
    return documents.map((d) => buffers.current.get(d.path) ?? d);
  }
  function refreshIndex() {
    setDocuments(
      currentDocs().map((d) => ({
        path: d.path,
        text: d.text,
        revision: d.revision,
      })),
    );
  }
  async function ask(message: string) {
    return desktop
      ? confirm(message, { title: "localTEX", kind: "warning" })
      : window.confirm(message);
  }
  async function discardDraft(path: string) {
    const id = projectRef.current?.id;
    await recoveryWrites.current.run(async () => {
      if (desktop && id) await api.removeDraft(id, path);
      else localStorage.removeItem(`localtex.draft.${path}`);
    });
  }
  async function persistDrafts() {
    const p = projectRef.current;
    if (!p) return;
    for (const b of buffers.current.values()) {
      if (b.text !== b.savedText) {
        if (desktop)
          await recoveryWrites.current.run(() =>
            api.draft({
              project: p.id,
              path: b.path,
              text: b.text,
              revision: b.revision,
            }),
          );
        else persist(`draft.${b.path}`, b.text);
      }
    }
  }
  async function saveAll(scheduleBuild = true) {
    return saves.current.run(() => saveBuffers(scheduleBuild));
  }
  async function saveBuffers(scheduleBuild: boolean) {
    const p = projectRef.current;
    if (!p) return;
    const saved: DocumentFile[] = [];
    for (const b of buffers.current.values()) {
      if (b.text === b.savedText) continue;
      saved.push({ path: b.path, text: b.text, revision: b.revision });
      if (b.conflict || b.missing)
        throw new Error(
          `Resolve the external change in ${b.path} before saving.`,
        );
      const text = b.text;
      const revision = desktop
        ? await api.save(p.id, { path: b.path, text, revision: b.revision })
        : "demo";
      b.revision = revision;
      b.savedText = text;
      if (b.text === text) await discardDraft(b.path);
      if (!desktop) persist(`demo.${b.path}`, text);
    }
    setDirtyVersion((v) => v + 1);
    setSavedAt("All changes saved");
    refreshIndex();
    // Version history. Opening it reports a problem; saving works without it.
    if (desktop && saved.length) void api.recordVersion(p.id, null, false).catch(() => {});
    void ensurePackages(saved);
    if (scheduleBuild) scheduleAutoCompile();
  }
  function scheduleAutoCompile() {
    if (autoTimer.current) clearTimeout(autoTimer.current);
    if (!autoCompile || !desktop) return;
    const id = projectRef.current?.id;
    autoTimer.current = setTimeout(() => {
      autoTimer.current = null;
      if (id === projectRef.current?.id) void actions.current.build(true);
    }, 1200);
  }
  function updateSetup(next: SetupView) {
    setupRef.current = next;
    setSetupView(next);
  }
  async function runSetup(directory = settings.toolDirectory) {
    if (!desktop || setupRef.current.status === "running") return;
    const runId = crypto.randomUUID();
    updateSetup(beginSetup(setupRef.current, runId));
    try {
      await api.startSetup(runId, directory);
    } catch (e) {
      updateSetup({
        ...setupRef.current,
        status: "failed",
        failure: { step: "tools", problem: "sample", text: String(e) },
      });
    }
  }
  function receiveSetup(event: SetupEvent) {
    // A reloaded window adopts the run that is still going in the background.
    if (setupRef.current.status === "running" && !setupRef.current.runId)
      updateSetup({ ...setupRef.current, runId: event.runId });
    setupQueue.current.push(event);
    if (event.kind === "finished") flushSetup();
    else setupFlush.current ??= setTimeout(flushSetup, 120);
  }
  function flushSetup() {
    if (setupFlush.current) clearTimeout(setupFlush.current);
    setupFlush.current = null;
    const events = setupQueue.current.splice(0);
    const next = events.reduce(applySetupEvent, setupRef.current);
    updateSetup(next);
    if (!events.some((e) => e.kind === "finished" && e.runId === next.runId))
      return;
    if (modalRef.current !== "setup") {
      if (next.status === "ready")
        notify("LaTeX is ready. Compiling now starts right away.");
      else if (next.failure?.problem !== "cancelled")
        notify("LaTeX setup needs attention. Open it from the top bar.");
    }
    if (next.status === "ready") {
      void actions.current.packages();
      next.later.forEach((name) => void finishPackage(name));
    }
    if (buildAfterSetup.current) {
      buildAfterSetup.current = false;
      void actions.current.build();
    }
  }
  /**
   * Downloads a large package that setup left for later, one at a time. Resolves to
   * whether it is there; if not, the next launch or a document that needs it tries again.
   */
  function finishPackage(name: string): Promise<boolean> {
    const running = laterRuns.current.get(name);
    if (running) return running;
    const run = laterQueue.current.then(async () => {
      setLaterPackage(name);
      const done = await api.finishPackage(name).catch(() => false);
      laterRuns.current.delete(name);
      setLaterPackage(null);
      if (done)
        updateSetup({
          ...setupRef.current,
          later: setupRef.current.later.filter((other) => other !== name),
        });
      return done;
    });
    laterRuns.current.set(name, run);
    laterQueue.current = run;
    return run;
  }
  /**
   * Downloads the packages and classes the documents load and LaTeX lacks, before they
   * are compiled. Each file is checked once per session.
   */
  async function ensurePackages(docs: DocumentFile[]) {
    const p = projectRef.current;
    if (!desktop || !p || !downloadRef.current) return;
    if (setupRef.current.status === "running" || setupRef.current.installs === false)
      return;
    const files = requiredFiles(
      docs,
      p.files.map((f) => f.path),
    ).filter((file) => !checkedFiles.current.has(file));
    if (!files.length) return;
    files.forEach((file) => checkedFiles.current.add(file));
    const { engine } = resolveBuild(p, buffers.current.get(activeRef.current), docs);
    const names = (list: string[]) =>
      list.map((file) => file.replace(/\.(?:sty|cls)$/, "")).join(", ");
    const run = (packageFetch.current ?? Promise.resolve()).then(async () => {
      setFetchingPackages(true);
      try {
        const result = await api.fetchPackages(settings.toolDirectory, engine, files);
        if (!result.supported) return;
        if (result.installed.length)
          notify(`Downloaded ${names(result.installed)} for this project.`);
        // Not retried this session: a typo or a file the project should contain.
        if (result.failed.length)
          notify(
            `Couldn’t download ${names(result.failed)}. If it’s your own file, add it to the project; otherwise check the name and your connection.`,
          );
      } catch {
        files.forEach((file) => checkedFiles.current.delete(file));
      } finally {
        if (packageFetch.current === run) {
          packageFetch.current = null;
          setFetchingPackages(false);
        }
      }
    });
    packageFetch.current = run;
    await run;
  }
  async function stopSetup() {
    try {
      await api.cancelSetup();
    } catch (e) {
      notify(e);
    }
  }
  async function safeLeave() {
    if (autoTimer.current) clearTimeout(autoTimer.current);
    if (draftTimer.current) clearTimeout(draftTimer.current);
    if (indexTimer.current) clearTimeout(indexTimer.current);
    if (buildDone.current) {
      notify("Wait for the PDF export to finish before leaving this project.");
      return false;
    }
    return (await settleEdits()) && (await stopBuild());
  }
  /** Stops the build that is running: a preview has no use once its project is closed. */
  async function stopBuild() {
    const busy = () =>
      buildId.current || (startingBuild.current && !waitingForPackages.current);
    leaving.current = true;
    for (let wait = 0; busy() && wait < 100; wait++) {
      // Asked again now and then, because a build that is only starting can't be stopped yet.
      if (buildId.current && wait % 10 === 0) await cancelBuild();
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    leaving.current = false;
    if (!busy()) return true;
    notify("The compile that is running couldn’t be stopped. Try again in a moment.");
    return false;
  }
  /** Asks what to do with unsaved edits, and says whether the project may be left. */
  async function settleEdits() {
    if (
      !Array.from(buffers.current.values()).some((b) => b.text !== b.savedText)
    )
      return true;
    if (await ask("Save your changes before continuing?")) {
      try {
        await saveAll(false);
        return true;
      } catch (e) {
        notify(e);
        return false;
      }
    }
    if (await ask("Discard unsaved changes and continue?")) {
      for (const b of buffers.current.values()) await discardDraft(b.path);
      return true;
    }
    return false;
  }
  /** `light` lights up the line for a moment. */
  async function openFile(path: string, line?: number, light = false) {
    const p = projectRef.current;
    if (!p) return;
    try {
      // Images and PDFs open as a preview; they have no text buffer.
      const preview =
        previewable(path) && !p.files.find((f) => f.path === path)?.editable;
      if (!preview && !buffers.current.has(path)) {
        const doc = desktop
          ? await api.read(p.id, path)
          : documents.find((d) => d.path === path);
        if (!doc) throw new Error("This file is unavailable.");
        buffers.current.set(path, { ...doc, savedText: doc.text });
      }
      setTabs((old) => (old.includes(path) ? old : [...old, path]));
      selectActive(path);
      // New files go next to the one being worked on, as in Overleaf.
      setFolder(path.split("/").slice(0, -1).join("/"));
      if (line)
        requestAnimationFrame(() =>
          requestAnimationFrame(() => jumpToLine(line, light)),
        );
    } catch (e) {
      notify(e);
    }
  }
  /** Replaces the draft option with final through the editor (so Ctrl+Z undoes it), then compiles. */
  async function showFigures() {
    const target = draft;
    if (!target) return;
    if (activeRef.current !== target.path) {
      await openFile(target.path);
      // The editor switches documents on the next frames, as for jumping to a line.
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
    }
    const view = editor.current;
    if (
      !view ||
      activeRef.current !== target.path ||
      view.state.sliceDoc(target.from, target.to) !== target.option
    ) {
      notify(
        `Change ${target.option} to final in ${filename(target.path)}, line ${target.line}, then compile.`,
      );
      return;
    }
    view.dispatch({
      changes: { from: target.from, to: target.to, insert: "final" },
      selection: { anchor: target.from, head: target.from + "final".length },
      scrollIntoView: true,
    });
    void build();
  }
  function jumpToLine(line: number, light = false) {
    const view = editor.current;
    if (!view) return;
    const target = view.state.doc.line(
      Math.max(1, Math.min(line, view.state.doc.lines)),
    );
    view.dispatch({
      selection: { anchor: target.from },
      effects: EditorView.scrollIntoView(target.from, { y: "center" }),
    });
    view.focus();
    if (light) lightLine(view, target.from);
  }
  /** Opens a project, and says whether that worked. */
  async function loadProject(directory: string): Promise<boolean> {
    if (!(await safeLeave())) return false;
    leaveHistory();
    setBusy(true);
    let opened = false;
    try {
      const p = await api.open(directory);
      // The files as they are now, before anything is edited.
      void api.recordVersion(p.id, null, true).catch(() => {});
      clearEditorStates();
      buffers.current.clear();
      setTabs([]);
      selectActive("");
      updateProject(p);
      ownFiles.current = new OwnFiles();
      setPdf(null);
      setPdfStale(false);
      setLog("");
      logRef.current = "";
      setBuildStatus("idle");
      buildRoot.current = null;
      buildErrors.current = 0;
      setDraftDismissed(false);
      setRecovery([]);
      const next = {
        ...settings,
        recent: [
          p.directory,
          ...settings.recent.filter((r) => r !== p.directory),
        ].slice(0, 1000),
        opened: { ...settings.opened, [p.directory]: Date.now() },
      };
      setSettings(next);
      await api.saveSettings(next);
      const docs = await api.index(p.id);
      setDocuments(docs);
      void ensurePackages(docs);
      setRecovery(await api.drafts(p.id));
      const first =
        resolveBuild(p).root ??
        p.files.find((f) => f.path.endsWith(".tex"))?.path;
      if (first) {
        const doc = await api.read(p.id, first);
        buffers.current.set(first, { ...doc, savedText: doc.text });
        setTabs([first]);
        selectActive(first);
      }
      opened = true;
      setOpenings((n) => n + 1);
    } catch (e) {
      notify(e);
    } finally {
      setBusy(false);
    }
    return opened;
  }
  async function openFolder() {
    if (!desktop) {
      notify(
        "Open the desktop app to work with folders on your computer. You can explore the editor with the sample project.",
      );
      return;
    }
    const path = await open({
      directory: true,
      multiple: false,
      title: "Open a LaTeX project",
    });
    if (typeof path === "string") await loadProject(path);
  }
  /** Unpacks a ZIP file next to itself, or in a folder of the user's choice if that can't be. */
  async function unpackZip(zip: string) {
    try {
      return await api.importZip(zip, zip.replace(/[^\\/]+$/, ""));
    } catch (e) {
      // On a disk image, for example, or in a folder that localTEX may not write to.
      if (!String(e).includes("Couldn't create the project folder")) throw e;
    }
    const parent = await open({
      directory: true,
      multiple: false,
      title: "localTEX can't unpack the project next to its ZIP file. Choose a folder for it.",
      defaultPath:
        plainPath(settings.recent[0] ?? "").replace(/[\\/][^\\/]+[\\/]?$/, "") || undefined,
    });
    return typeof parent === "string" ? api.importZip(zip, parent) : null;
  }
  /** Makes a project from a ZIP file, such as Overleaf's Download → Source. */
  async function importZip(zip?: string) {
    try {
      const file =
        zip ??
        (await open({
          multiple: false,
          title: "Import a ZIP file",
          filters: [{ name: "ZIP file", extensions: ["zip"] }],
        }));
      if (typeof file !== "string") return;
      setBusy(true);
      const directory = await unpackZip(file);
      if (!directory) return;
      if (await loadProject(directory))
        notify(`Imported. The project's folder is ${plainPath(directory)}`);
    } catch (e) {
      notify(e);
    } finally {
      setBusy(false);
    }
  }
  /** Drops a project from the history. Its files stay where they are. */
  async function forgetProject(path: string) {
    const { [path]: _, ...opened } = settings.opened ?? {};
    const next = {
      ...settings,
      recent: settings.recent.filter((r) => r !== path),
      opened,
    };
    setSettings(next);
    await api.saveSettings(next).catch(notify);
  }
  async function createProject() {
    if (!desktop) {
      loadDemo();
      setModal(null);
      return;
    }
    setBusy(true);
    try {
      const parent = await open({
        directory: true,
        multiple: false,
        title: "Choose where to create your project",
      });
      if (typeof parent === "string") {
        const path = await api.create(parent, newName, template);
        setModal(null);
        await loadProject(path);
      }
    } catch (e) {
      notify(e);
    } finally {
      setBusy(false);
    }
  }
  function loadDemo() {
    const docs = demoDocuments.map((d) => ({
      ...d,
      text: readPreference(`demo.${d.path}`, d.text),
    }));
    clearEditorStates();
    buffers.current.clear();
    docs.forEach((d) =>
      buffers.current.set(d.path, { ...d, savedText: d.text }),
    );
    updateProject(demoProject);
    setDocuments(docs);
    setTabs(["main.tex"]);
    selectActive("main.tex");
    const drafts = docs.flatMap((d) => {
      const text = readPreference<string | null>(`draft.${d.path}`, null);
      return text && text !== d.text
        ? [{ ...d, text, project: "preview" }]
        : [];
    });
    setRecovery(drafts);
  }
  async function closeTab(path: string) {
    const b = buffers.current.get(path);
    if (b && b.text !== b.savedText) {
      if (
        !(await ask(
          `Discard unsaved edits in ${filename(path)}? Save with ${mac ? "⌘S" : "Ctrl+S"} to keep them.`,
        ))
      )
        return;
      await discardDraft(path);
    }
    buffers.current.delete(path);
    if (b)
      setDocuments((docs) =>
        docs.map((d) =>
          d.path === path
            ? { path: b.path, text: b.savedText, revision: b.revision }
            : d,
        ),
      );
    forgetEditorState(`${project?.id}:${path}:${bufferVersion}`);
    setTabs((old) => {
      const next = old.filter((p) => p !== path);
      if (active === path) selectActive(next.at(-1) ?? "");
      return next;
    });
  }
  function changed(text: string) {
    const b = buffers.current.get(activeRef.current);
    if (!b) return;
    const wasDirty = b.text !== b.savedText;
    b.text = text;
    editSerial.current++;
    scheduleAutoCompile();
    if (!wasDirty || text === b.savedText) setDirtyVersion((v) => v + 1);
    setPdfStale(true);
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(
      () => void persistDrafts().catch(notify),
      650,
    );
    if (indexTimer.current) clearTimeout(indexTimer.current);
    indexTimer.current = setTimeout(() => {
      refreshIndex();
      setSavedAt(
        text === b.savedText
          ? "All changes saved"
          : "Unsaved changes · recovery enabled",
      );
    }, 400);
  }
  /** Starts a build; resolves to whether it started. Previews compress the PDF lightly. */
  async function build(
    automatic = false,
    install = false,
    finalQuality = false,
  ): Promise<boolean> {
    const p = projectRef.current;
    if (!p) return false;
    if (!desktop) {
      notify(
        "Compilation runs locally in the desktop app. This browser preview lets you explore the editor.",
      );
      return false;
    }
    if (buildId.current || startingBuild.current) {
      queued.current = true;
      if (!automatic) notify("Your next build is queued.");
      return false;
    }
    startingBuild.current = true;
    queued.current = false;
    try {
      if (autoTimer.current) clearTimeout(autoTimer.current);
      const options = resolveBuild(
        p,
        buffers.current.get(activeRef.current),
        currentDocs(),
      );
      if (!options.root) {
        // Ask which file to compile; typing with auto compile on never opens a dialog.
        if (!automatic) {
          const choices = mainChoices(p);
          setMainChoice(
            choices.includes(activeRef.current)
              ? activeRef.current
              : (choices[0] ?? ""),
          );
          setModal("main");
        }
        return false;
      }
      // Another program may be replacing it; when it is back, that starts a compile.
      if (automatic && !p.files.some((f) => f.path === options.root)) return false;
      if (setupRef.current.status === "running") {
        // Compiling now would race the package installs; run once setup finishes.
        buildAfterSetup.current = true;
        if (!automatic)
          notify(
            "LaTeX setup is still running. Your build starts as soon as it finishes.",
          );
        return false;
      }
      waitingForPackages.current = true;
      if (packageFetch.current) await packageFetch.current;
      if (setupRef.current.later.includes("biber") && needsBiber(currentDocs())) {
        // Without a PDF on screen, an automatic build should explain the wait as well.
        if (!automatic || !pdf)
          notify(
            "This document needs the bibliography tool, which is still downloading. Your build starts as soon as it’s here.",
          );
        if (!(await finishPackage("biber")))
          notify(
            "Couldn’t download the bibliography tool, so references will be missing. Check your connection, then compile again.",
          );
      }
      waitingForPackages.current = false;
      if (projectRef.current?.id !== p.id) return false;
      // MiKTeX fetches missing files during the build; TeX Live needs them installed first.
      if (install && setupRef.current.miktex === false) {
        setFetchingPackages(true);
        await api
          .fetchPackages(
            settings.toolDirectory,
            options.engine,
            missingFiles(logRef.current),
          )
          .finally(() => setFetchingPackages(false));
      }
      // Capture before asynchronous saving so edits made during the save mark the PDF stale.
      const serial = editSerial.current;
      // After an edit latexmk sees for itself what has to run. Compiling again without one
      // means "run everything", as it does after a failed build or a settings change.
      const edited =
        buildStatus === "success" && serial !== buildSerial.current && !runAll.current;
      runAll.current = false;
      await saveAll(false);
      const id = crypto.randomUUID();
      buildId.current = id;
      buildRoot.current = options.root;
      buildSerial.current = serial;
      buildSpan.current = { started: Date.now(), ended: Infinity };
      setBuildStatus("running");
      setPdfStale(true);
      logRef.current = "";
      setLog("");
      await api.build(
        p.id,
        id,
        options.root,
        options.engine,
        settings.toolDirectory,
        (!automatic && !edited) ||
          install ||
          buildStatus === "failed" ||
          buildStatus === "cancelled",
        install || downloadPackages,
        finalQuality,
      );
      return true;
    } catch (e) {
      buildId.current = null;
      buildSpan.current.ended = Date.now();
      setBuildStatus("failed");
      queued.current = false;
      if (automatic) setAutoCompile(false);
      notify(automatic ? `Auto compile paused: ${e}` : e);
      return false;
    } finally {
      startingBuild.current = false;
      waitingForPackages.current = false;
      // Another project was opened while this build waited; its own build comes next.
      if (projectRef.current?.id !== p.id && queued.current) {
        queued.current = false;
        void actions.current.build(true);
      }
    }
  }
  async function buildEvent(event: BuildEvent) {
    if (
      event.projectId !== projectRef.current?.id ||
      event.buildId !== buildId.current
    )
      return;
    if (event.kind === "output") {
      logRef.current = (logRef.current + event.text + "\n").slice(-250000);
      return;
    }
    if (event.kind === "finished") {
      buildSpan.current.ended = Date.now();
      setLog(logRef.current);
      const errors = diagnostics(logRef.current).filter(
        (d) => d.severity === "error",
      ).length;
      if (event.success) {
        // A PDF can come with errors LaTeX recovered from. Show them once, not after
        // every automatic build while they're being fixed.
        if (errors && !buildErrors.current) {
          setShowOutput(true);
          setOutputTab("issues");
        }
        try {
          setPdf(await api.pdf(event.projectId));
          setPdfStale(editSerial.current !== buildSerial.current);
        } catch (e) {
          notify(e);
        }
      } else {
        setPdfStale(true);
        if (!leaving.current) {
          setShowOutput(true);
          if (!diagnostics(logRef.current).length) setOutputTab("log");
        }
      }
      // Only now, once a large PDF has loaded, so the status doesn't flash "Changes since
      // last build" in between. A compile requested meanwhile was queued and starts below.
      buildId.current = null;
      setBuildStatus(
        event.success
          ? "success"
          : event.text.includes("cancelled")
            ? "cancelled"
            : "failed",
      );
      buildErrors.current = errors;
      const done = buildDone.current;
      buildDone.current = null;
      done?.(event.success);
      if (queued.current) {
        queued.current = false;
        void actions.current.build();
      }
    }
  }
  async function cancelBuild() {
    if (!project) return;
    queued.current = false;
    if (autoTimer.current) clearTimeout(autoTimer.current);
    try {
      await api.cancel(project.id);
    } catch (e) {
      notify(e);
    }
  }
  /** Takes over what changed in the project's folder, and compiles again if that matters. */
  async function externalChanges() {
    const p = projectRef.current;
    if (!p) return;
    try {
      const refreshed = await api.refresh(p.id);
      if (projectRef.current?.id !== p.id) return;
      updateProject(refreshed);
      const known = new Map(currentDocs().map((d) => [d.path, d.revision]));
      for (const b of buffers.current.values()) known.set(b.path, b.revision);
      for (const b of buffers.current.values()) {
        if (!refreshed.files.some((f) => f.path === b.path)) {
          b.missing = true;
          editSerial.current++;
          setPdfStale(true);
          continue;
        }
        const disk = await api.read(p.id, b.path);
        if (disk.revision === b.revision) {
          b.missing = false;
          continue;
        }
        editSerial.current++;
        if (b.text !== b.savedText) {
          b.conflict = disk;
        } else {
          Object.assign(b, { ...disk, savedText: disk.text, missing: false });
          if (b.path === activeRef.current) setBufferVersion((v) => v + 1);
        }
        setPdfStale(true);
      }
      setDirtyVersion((v) => v + 1);
      const docs = await api.index(p.id);
      if (projectRef.current?.id !== p.id) return;
      setDocuments(docs.map((d) => buffers.current.get(d.path) ?? d));
      const changed = changedFiles(p.files, refreshed.files, known, docs).filter((file) =>
        ownFiles.current.matters(file, buildSpan.current),
      );
      if (!changed.length) return;
      editSerial.current++;
      setPdfStale(true);
      // Compiling saves first, and that has to wait for the user's choice between versions.
      const undecided = Array.from(buffers.current.values()).some(
        (b) => b.text !== b.savedText && (b.conflict || b.missing),
      );
      if (!undecided) scheduleAutoCompile();
    } catch (e) {
      notify(e);
    }
  }
  async function resolveConflict(keep: boolean) {
    const b = buffers.current.get(active);
    if (!b?.conflict) return;
    if (
      keep &&
      !(await ask(
        "Replace the external version with your edits on the next save?",
      ))
    )
      return;
    if (!keep) {
      b.text = b.conflict.text;
      b.savedText = b.text;
      setBufferVersion((v) => v + 1);
      await discardDraft(b.path);
      scheduleAutoCompile();
    } else b.savedText = b.conflict.text;
    b.revision = b.conflict.revision;
    b.conflict = undefined;
    setDirtyVersion((v) => v + 1);
    refreshIndex();
  }
  /** Files offered when localTEX can't tell which document to compile. */
  function mainChoices(p: Project) {
    return p.roots.length
      ? p.roots
      : p.files.filter((f) => f.path.endsWith(".tex")).map((f) => f.path);
  }
  async function compileMain() {
    if (!mainChoice) return;
    setModal(null);
    await saveConfig({ root: mainChoice });
    void build();
  }
  async function saveConfig(change: Partial<ProjectConfig>) {
    if (!project) return;
    try {
      const config = { ...project.config, ...change };
      runAll.current = true;
      if (desktop) await api.config(project.id, config);
      updateProject({ ...project, config });
      editSerial.current++;
      setPdfStale(true);
    } catch (e) {
      notify(e);
    }
  }
  async function syncForward() {
    const state = editor.current?.state;
    if (!project || !pdf || !buildRoot.current || !state) return;
    if (pdfStale) {
      notify("Compile your latest changes before synchronizing with the PDF.");
      return;
    }
    try {
      const offset = state.selection.main.head;
      const boxes = syncBoxes(
        await api.sync({
          projectId: project.id,
          directory: settings.toolDirectory,
          document: buildRoot.current,
          source: active,
          line: state.doc.lineAt(offset).number,
        }),
      );
      if (!boxes.length)
        throw new Error(
          "No PDF position found for this line. Try a line of document text.",
        );
      setMode("review");
      setSync({ boxes, ...wordsAt(state.doc.toString(), offset) });
    } catch (e) {
      notify(e);
    }
  }
  async function syncInverse(point: SyncPoint) {
    if (!project || !buildRoot.current) return;
    if (pdfStale) {
      notify("Compile your latest changes before jumping to the source.");
      return;
    }
    try {
      const fields = syncFields(
        await api.sync({
          projectId: project.id,
          directory: settings.toolDirectory,
          document: buildRoot.current,
          ...point,
        }),
      );
      const path = relativeSource(project.directory, fields.Input ?? "");
      if (!path)
        throw new Error("This PDF position points outside the project.");
      await openFile(path, Number(fields.Line) || 1, true);
    } catch (e) {
      notify(e);
    }
  }
  /** Offers the project as a ZIP file in the Mac's share menu, with the latest edits in it. */
  async function shareProject() {
    if (!project) return;
    try {
      await saveAll(false);
      await api.share(project.id);
    } catch (error) {
      notify(error);
    }
  }
  /** The same ZIP file without a share menu: saved next to the project, or anywhere else. */
  async function saveZip() {
    if (!project || !desktop) return;
    try {
      const destination = await save({
        title: "Save the project as a ZIP file",
        defaultPath: `${plainPath(project.directory)}.zip`,
        filters: [{ name: "ZIP file", extensions: ["zip"] }],
      });
      if (!destination) return;
      await saveAll(false);
      await api.saveZip(project.id, destination);
      notify(`Saved ${destination}`);
    } catch (error) {
      notify(error);
    }
  }
  async function exportPdf() {
    if (!project) return;
    try {
      const destination = await save({
        title: "Export PDF",
        defaultPath: `${project.name}.pdf`,
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      });
      if (!destination) return;
      if (desktop) {
        if (buildId.current || startingBuild.current) {
          notify("Wait for the current build to finish, then export.");
          return;
        }
        // The preview is compressed lightly so it compiles fast. Exporting compiles once
        // more with normal compression, so the PDF you share is as small as usual.
        notify("Preparing the PDF for export…");
        const done = new Promise<boolean>((resolve) => {
          buildDone.current = resolve;
        });
        if (!(await build(false, false, true))) {
          buildDone.current = null;
          return;
        }
        if (!(await done)) {
          notify("The PDF couldn’t be built for export. See Problems.");
          return;
        }
      }
      await api.export(project.id, destination);
      notify("PDF exported.");
    } catch (e) {
      notify(e);
    }
  }
  async function checkTools() {
    setChecking(true);
    setToolMessage("Checking the installed engines and build tools…");
    try {
      const next = { ...settings, toolDirectory: toolDir.trim() || null };
      setSettings(next);
      await api.saveSettings(next);
      const result = await api.tools(next.toolDirectory);
      setTools(result);
      const ready = ["pdflatex", "latexmk"].every(
        (name) => result.find((t) => t.name === name)?.available,
      );
      setToolMessage(
        ready
          ? "Tools checked. Run a test build to confirm compilation."
          : "latexmk is not ready. Finish installation, including its Perl runtime, then check again.",
      );
      // A different LaTeX folder needs its own package setup.
      if (ready && !(await api.setupStatus(next.toolDirectory)).complete) {
        setModal("setup");
        void runSetup(next.toolDirectory);
      }
    } catch (e) {
      setToolMessage(String(e));
    } finally {
      setChecking(false);
    }
  }
  async function testBuild() {
    setChecking(true);
    setToolMessage("Compiling a minimal document…");
    try {
      setToolMessage(
        await api.test(toolDir.trim() || null, buildOptions.engine),
      );
    } catch (e) {
      setToolMessage(String(e));
    } finally {
      setChecking(false);
    }
  }
  /** Paths at or inside `path`, which is a file or a folder. */
  const within = (path: string, candidate: string) =>
    candidate === path || candidate.startsWith(`${path}/`);
  async function createOrRename() {
    if (!project) return;
    const name = fileName.trim().replace(/^\/+|\/+$/g, "");
    try {
      if (!name) return;
      if (!desktop) {
        notify("Files and folders can be changed in the desktop app.");
        return;
      }
      if (modal === "rename") {
        await saveAll(false);
        await api.rename(project.id, renaming, name);
        // Open tabs follow the file, or every file inside a renamed folder.
        const moved = (path: string) =>
          within(renaming, path) ? name + path.slice(renaming.length) : path;
        for (const [path, b] of [...buffers.current]) {
          if (!within(renaming, path)) continue;
          buffers.current.delete(path);
          buffers.current.set(moved(path), { ...b, path: moved(path) });
        }
        setTabs((ts) => ts.map(moved));
        if (project.config.root && within(renaming, project.config.root))
          await saveConfig({ root: moved(project.config.root) });
        selectActive(moved(activeRef.current));
        await externalChanges();
      } else if (modal === "folder") {
        await api.createFolder(project.id, name);
        setFolder(name);
        await externalChanges();
      } else {
        await api.createFile(project.id, name);
        await externalChanges();
        await openFile(name);
      }
      setModal(null);
    } catch (e) {
      notify(e);
    }
  }
  async function deleteEntry(path: string, isFolder: boolean) {
    const p = projectRef.current;
    if (!p) return;
    if (!desktop) {
      notify("Files and folders can be changed in the desktop app.");
      return;
    }
    const unsaved = [...buffers.current.values()].some(
      (b) => within(path, b.path) && b.text !== b.savedText,
    );
    const what = isFolder ? `the folder ${path} and everything in it` : path;
    if (
      !(await ask(
        `Move ${what} to the ${trash}?${unsaved ? " Unsaved changes in it will be lost." : ""}`,
      ))
    )
      return;
    try {
      await api.remove(p.id, path);
      for (const buffered of [...buffers.current.keys()].filter((b) =>
        within(path, b),
      )) {
        buffers.current.delete(buffered);
        await discardDraft(buffered);
      }
      setTabs((old) => {
        const next = old.filter((t) => !within(path, t));
        if (within(path, activeRef.current)) selectActive(next.at(-1) ?? "");
        return next;
      });
      if (p.config.root && within(path, p.config.root))
        await saveConfig({ root: null });
      if (within(path, folder)) setFolder("");
      await externalChanges();
      notify(`Moved ${isFolder ? "the folder" : path} to the ${trash}.`);
    } catch (e) {
      notify(e);
    }
  }
  /** Copies files into the selected folder, from the Add files dialog or a drop. */
  async function importPaths(paths: string[]) {
    const p = projectRef.current;
    if (!p || !paths.length) return;
    try {
      const added = await api.importFiles(p.id, folder, paths);
      await externalChanges();
      notify(
        `Added ${added.length === 1 ? added[0] : `${added.length} files`} to ${folder || "the project"}.`,
      );
    } catch (e) {
      notify(e);
    }
  }
  async function addFiles() {
    if (!desktop) {
      notify("Files and folders can be changed in the desktop app.");
      return;
    }
    const picked = await open({
      multiple: true,
      title: `Add files to ${folder || "the project"}`,
    });
    if (picked) await importPaths(Array.isArray(picked) ? picked : [picked]);
  }
  async function restoreDrafts() {
    editSerial.current++;
    setPdfStale(true);
    for (const draft of recovery) {
      let disk = documents.find((d) => d.path === draft.path);
      if (!disk) {
        notify(
          `Recovery for ${draft.path} is retained because its file is missing.`,
        );
        continue;
      }
      buffers.current.set(draft.path, {
        path: draft.path,
        text: draft.text,
        revision: disk.revision,
        encoding: disk.encoding,
        savedText: disk.text,
        ...(draft.revision !== disk.revision ? { conflict: disk } : {}),
      });
      setTabs((ts) => (ts.includes(draft.path) ? ts : [...ts, draft.path]));
    }
    setBufferVersion((v) => v + 1);
    setDirtyVersion((v) => v + 1);
    refreshIndex();
    setRecovery([]);
    notify("Recovered edits are open. Review them, then save.");
  }
  /** Back to the welcome screen, after offering to save. */
  /** The version history covers the editor, so whatever needs the editor closes it first. */
  const leaveHistory = () => setModal((m) => (m === "history" ? null : m));
  async function closeProject() {
    if (!(await safeLeave())) return;
    leaveHistory();
    updateProject(null);
    setPdf(null);
  }
  /** The Mac's Home button: leaves without questions where the answer is clear. */
  async function goHome() {
    try {
      // Auto compile saves after a pause in typing anyway.
      if (autoCompile) await saveAll(false);
    } catch (e) {
      return notify(e);
    }
    await closeProject();
  }
  /** Files dropped on the window go into the project; on the home screen they become one. */
  async function dropped(paths: string[]) {
    if (projectRef.current) return importPaths(paths);
    if (/\.zip$/i.test(paths[0])) await importZip(paths[0]);
    else await loadProject(paths[0]);
  }
  function newEntry(kind: "file" | "folder", name: string) {
    setFileName(`${folder ? `${folder}/` : ""}${name}`);
    setModal(kind);
  }
  function showSideTab(tab: "files" | "outline" | "search") {
    setSidebar(true);
    setSideTab(tab);
  }
  /** A click in the Mac app's toolbar, or a choice from its menu bar. */
  function chromeAction(action: string) {
    const field = document.activeElement;
    const typing =
      field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
    const edit = (command: (view: EditorView) => unknown) => {
      const view = editor.current;
      if (!view) return;
      command(view);
      view.focus();
    };
    if (!staysInHistory.has(action)) leaveHistory();
    switch (action) {
      case "sidebar":
        return setSidebar((shown) => !shown);
      case "write":
      case "review":
        return setMode(action);
      case "layout":
        return setMode((m) => (m === "write" ? "review" : "write"));
      case "auto":
        return setAutoCompile((value) => !value);
      case "compile":
        return void (buildStatus === "running" ? cancelBuild() : build());
      case "compile-now":
        return void build();
      case "stop":
        return void cancelBuild();
      case "palette":
        setCommandQuery("");
        return setModal("commands");
      case "settings":
      case "setup":
      case "help":
        return setModal(action);
      case "updates":
        return void checkForUpdate();
      case "history":
        // The same button goes back to the editor.
        if (projectRef.current) setModal((m) => (m === action ? null : action));
        return;
      case "new-project":
        return setModal("new");
      case "open":
        return void openFolder();
      case "home":
      case "close-project":
        return void goHome();
      case "import-zip":
        return void importZip();
      case "close-tab":
        // ⌘W closes the nearest thing: a dialog, then the tab, then the window.
        if (modalRef.current) return setModal(null);
        return void (activeRef.current
          ? closeTab(activeRef.current)
          : getCurrentWindow().close());
      case "new-file":
        return newEntry("file", "untitled.tex");
      case "add-files":
        return void addFiles();
      case "save":
        return void saveAll().catch(notify);
      case "export":
        return void exportPdf();
      case "share":
        return void shareProject();
      case "sync":
        return void syncForward();
      case "files":
      case "outline":
      case "search":
        return showSideTab(action);
      case "undo":
      case "redo":
        // A text field undoes its own typing; otherwise it's the document's.
        if (typing) return void document.execCommand(action);
        if (modalRef.current === "history") return;
        return edit(action === "undo" ? undo : redo);
      case "find":
        return edit(openSearchPanel);
      case "bold":
        return edit(toggleWrap("\\textbf{"));
      case "italic":
        return edit(toggleWrap("\\textit{"));
      case "comment":
        return edit(toggleComment);
    }
  }
  actions.current = {
    build,
    setup: receiveSetup,
    drop: dropped,
    packages: () => ensurePackages(currentDocs()),
    external: externalChanges,
    event: buildEvent,
    save: saveAll,
    open: openFolder,
    safeLeave,
    sync: syncForward,
    chrome: chromeAction,
  };

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);
  useEffect(() => persist("theme", theme), [theme]);
  useEffect(() => {
    const follow = () => setSystemDark(darkMode.matches);
    darkMode.addEventListener("change", follow);
    return () => darkMode.removeEventListener("change", follow);
  }, []);
  useEffect(() => {
    persist("mode", mode);
  }, [mode]);
  useEffect(() => {
    persist("split", split);
  }, [split]);
  useEffect(() => {
    persist("autoCompileOnEdit", autoCompile);
    if (!autoCompile) {
      if (autoTimer.current) clearTimeout(autoTimer.current);
      queued.current = false;
    }
  }, [autoCompile]);
  useEffect(() => {
    persist("downloadPackages", downloadPackages);
    persist("updateNotices", updateNotices);
    persist("spellcheck", spellcheck);
    persist("spellLanguage", spellLanguage);
  }, [downloadPackages, updateNotices, spellcheck, spellLanguage]);
  useEffect(() => {
    if (desktop) void api.spellingLanguages().then(setSpellLanguages).catch(() => {});
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 9000);
    return () => clearTimeout(timer);
  }, [notice]);
  // After an update the project that was open comes back, once the settings are here.
  useEffect(() => {
    if (!openings || !autoCompile) return;
    // Without LaTeX this could only fail; setup already says what is missing.
    if (setupRef.current.failure?.problem.startsWith("missing-")) return;
    void build(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openings]);
  const [reopening, setReopening] = useState("");
  useEffect(() => {
    if (reopening) void loadProject(reopening);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reopening]);
  useEffect(() => {
    if (!desktop) return;
    // A discarded effect run (React StrictMode) must not start a second setup.
    let live = true;
    void api
      .settings()
      .then(async (s) => {
        if (!live) return;
        setSettings(s);
        setReopening(projectToReopen() ?? "");
        setToolDir(s.toolDirectory ?? "");
        const status = await api.setupStatus(s.toolDirectory);
        if (!live) return;
        const known = {
          ...setupRef.current,
          distribution: status.distribution ?? undefined,
          miktex: status.miktex,
          installs: status.installs,
          later: status.later ?? [],
        };
        if (status.complete) {
          updateSetup({ ...known, status: "ready" });
          known.later.forEach((name) => void finishPackage(name));
        }
        else if (status.running)
          updateSetup({ ...known, status: "running", runId: null });
        else {
          // First launch: install packages now instead of during the first compile.
          updateSetup({ ...known, status: "needed" });
          setModal("setup");
          void runSetup(s.toolDirectory);
        }
      })
      .catch(notify);
    return () => {
      live = false;
    };
    // Runs once at launch; runSetup reads current state through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notify]);
  useEffect(() => {
    if (!desktop) return;
    let disposed = false;
    let unlisteners: (() => void)[] = [];
    let externalTimer: ReturnType<typeof setTimeout> | undefined;
    const keep = (fn: () => void) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    };
    void api.onBuild((e) => void actions.current.event(e)).then(keep);
    void api.onSetup((e) => actions.current.setup(e)).then(keep);
    if (mac) void api.onChrome((action) => actions.current.chrome(action)).then(keep);
    // Files dragged in from Explorer or the Finder are copied into the project.
    void getCurrentWebview()
      .onDragDropEvent(({ payload }) => {
        if (payload.type === "enter" || payload.type === "over") setDropping(true);
        else setDropping(false);
        if (payload.type === "drop") void actions.current.drop(payload.paths);
      })
      .then(keep);
    void api
      .onFiles((e) => {
        if (e.projectId !== projectRef.current?.id) return;
        clearTimeout(externalTimer);
        externalTimer = setTimeout(() => void actions.current.external(), 350);
      })
      .then(keep);
    void getCurrentWindow()
      .onCloseRequested(async (e) => {
        e.preventDefault();
        if (await actions.current.safeLeave())
          await getCurrentWindow().destroy();
      })
      .then(keep);
    const timer = setInterval(() => {
      if (buildId.current) setLog(logRef.current);
    }, 150);
    return () => {
      disposed = true;
      unlisteners.forEach((fn) => fn());
      clearInterval(timer);
      clearTimeout(externalTimer);
    };
  }, []);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // On a Mac, Control belongs to text editing (⌃K, ⌃A) and ⌃⌘S to the menu bar.
      if (mac ? !e.metaKey || e.ctrlKey : !(e.ctrlKey || e.metaKey)) return;
      // Ctrl+B without Shift belongs to the editor (bold), as in Overleaf.
      const sidebarKey = e.key.toLowerCase() === "b" && e.shiftKey;
      if (
        ["s", "enter", "o", "k", "j"].includes(e.key.toLowerCase()) ||
        sidebarKey ||
        (e.key.toLowerCase() === "l" && e.shiftKey)
      )
        e.stopPropagation();
      if (e.key === "s") {
        e.preventDefault();
        void actions.current.save().catch(notify);
      }
      if (e.key === "Enter") {
        e.preventDefault();
        leaveHistory();
        void actions.current.build();
      }
      if (e.key.toLowerCase() === "o") {
        e.preventDefault();
        void actions.current.open();
      }
      if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        setModal((m) => (m === "commands" ? null : "commands"));
        setCommandQuery("");
      }
      if (e.key.toLowerCase() === "j") {
        e.preventDefault();
        leaveHistory();
        setMode((m) => (m === "write" ? "review" : "write"));
      }
      if (sidebarKey) {
        e.preventDefault();
        setSidebar((s) => !s);
      }
      if (e.key.toLowerCase() === "l" && e.shiftKey) {
        e.preventDefault();
        leaveHistory();
        void actions.current.sync();
      }
    };
    const before = (e: BeforeUnloadEvent) => {
      if (
        Array.from(buffers.current.values()).some((b) => b.text !== b.savedText)
      ) {
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", handler, true);
    window.addEventListener("beforeunload", before);
    return () => {
      window.removeEventListener("keydown", handler, true);
      window.removeEventListener("beforeunload", before);
    };
  }, [notify]);
  const commandsList = [
    { label: "Compile project", hint: "Ctrl Enter", run: () => void build() },
    {
      label: "Save all files",
      hint: "Ctrl S",
      run: () => void saveAll().catch(notify),
    },
    {
      label: "Open project folder",
      hint: "Ctrl O",
      run: () => void openFolder(),
    },
    { label: "New project", hint: "", run: () => setModal("new") },
    ...(desktop ? [{ label: "Import ZIP", hint: "", run: () => void importZip() }] : []),
    ...(desktop && project && !mac
      ? [{ label: "Save as ZIP", hint: "", run: () => void saveZip() }]
      : []),
    {
      label: mode === "write" ? "Switch to Review" : "Switch to Write",
      hint: "Ctrl J",
      run: () => setMode((m) => (m === "write" ? "review" : "write")),
    },
    {
      label: "Jump to PDF",
      hint: "Ctrl Shift L",
      run: () => void syncForward(),
    },
    {
      label: "Toggle sidebar",
      hint: "Ctrl Shift B",
      run: () => setSidebar((s) => !s),
    },
    {
      label: "Search project",
      hint: "",
      run: () => showSideTab("search"),
    },
    ...(desktop && project
      ? [{ label: "Version history", hint: "", run: () => setModal("history") }]
      : []),
    {
      label: "Settings",
      hint: "",
      run: () => setModal("settings"),
    },
    ...(desktop
      ? [{ label: "Check for updates", hint: "", run: () => void checkForUpdate() }]
      : []),
    {
      label: "Set up LaTeX",
      hint: "",
      run: () => {
        setModal("setup");
        void runSetup();
      },
    },
    {
      label: mac
        ? dark
          ? "Use light appearance"
          : "Use dark appearance"
        : dark
          ? "Use paper theme"
          : "Use graphite theme",
      hint: "",
      run: () => setTheme(dark ? "light" : "dark"),
    },
    ...(project?.files
      .filter((f) => f.editable)
      .map((f) => ({
        label: `Open ${f.path}`,
        hint: "File",
        run: () => void openFile(f.path),
      })) ?? []),
  ];
  const setupPercent = Math.round(setupProgress(setup) * 100);
  const setupStopped =
    setup.status === "failed" && setup.failure?.problem === "cancelled";
  const setupLabel =
    setup.status === "running"
      ? `Setting up LaTeX ${setupPercent}%`
      : setup.status === "failed"
        ? setupStopped
          ? "Set up LaTeX"
          : "Finish LaTeX setup"
        : null;
  const inHistory = modal === "history" && Boolean(project);
  // The versions are listed in the sidebar; one that was hidden is hidden again afterwards.
  useEffect(() => {
    if (!inHistory || sidebar) return;
    setSidebar(true);
    return () => setSidebar(false);
    // Only entering and leaving count; the sidebar can be hidden in between.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inHistory]);
  // The Mac window's title, toolbar and menus show the same state as this page.
  const chrome = JSON.stringify({
    project: project?.name ?? null,
    file: inHistory ? "Version history" : project && active ? filename(active) : "",
    edited: Boolean(project) && dirty,
    // The home screen always has one, with its ways to add a project.
    sidebar: project ? sidebar : true,
    write: mode === "write",
    autoCompile,
    building: buildStatus === "running",
    hasPdf: Boolean(pdf),
    setup: modal === "setup" ? null : setupLabel,
    theme: theme === "system" ? null : theme,
  });
  useEffect(() => {
    if (mac) void api.setChrome(JSON.parse(chrome)).catch(notify);
  }, [chrome, notify]);
  const openUrl = (url: string) => {
    if (desktop) void openUrlInBrowser(url).catch(notify);
    else window.open(url, "_blank", "noopener,noreferrer");
  };
  return (
    <div
      className={`app-shell ${project ? "has-project" : ""} ${(project ? sidebar : mac) ? "with-sidebar" : ""}`}
    >
      {/* The Mac app's toolbar is native; this only leaves room for it. */}
      {mac && <div className="toolbar-space" />}
      {!mac && (
      <header className={`topbar ${project ? "has-project" : ""}`}>
        <div className="topbar-start">
          {project && (
            <button
              className="icon-button"
              aria-label="Toggle sidebar"
              title={`Toggle sidebar · ${keys("Ctrl Shift B")}`}
              onClick={() => setSidebar((v) => !v)}
            >
              {sidebar ? (
                <PanelLeftClose size={18} />
              ) : (
                <PanelLeftOpen size={18} />
              )}
            </button>
          )}
          <button
            className="brand"
            aria-label="localTEX home"
            title="Home"
            onClick={() => void closeProject()}
          >
            <span className="brand-mark">
              l<span>τ</span>
            </span>
            {!project && (
              <span className="brand-name">
                local<span className="tex-word">TEX</span>
              </span>
            )}
          </button>
          {project && (
            <>
              <span className="topbar-divider" />
              <span className="project-name" title={project.directory}>
                <FolderOpen size={17} />
                <span>{project.name}</span>
              </span>
              {!desktop && (
                <span className="preview-label">Browser preview</span>
              )}
            </>
          )}
        </div>
        {project && (
          <div className="mode-switch" role="group" aria-label="Workspace layout">
            <button
              className={mode === "write" ? "active" : ""}
              aria-pressed={mode === "write"}
              onClick={() => setMode("write")}
            >
              <Maximize2 size={15} /> Write
            </button>
            <button
              className={mode === "review" ? "active" : ""}
              aria-pressed={mode === "review"}
              onClick={() => setMode("review")}
            >
              <BookOpen size={16} /> Review
            </button>
          </div>
        )}
        <div className="topbar-end">
          {desktop &&
            modal !== "setup" &&
            (setup.status === "running" || setup.status === "failed") && (
              <button
                className={`setup-pill ${setupStopped ? "stopped" : setup.status}`}
                title="Show LaTeX setup"
                onClick={() => setModal("setup")}
              >
                {setup.status === "running" ? (
                  <span
                    className="pill-ring"
                    style={{ "--p": setupPercent / 100 } as React.CSSProperties}
                  />
                ) : (
                  <TriangleAlert size={15} />
                )}
                <span className="pill-label">
                  {setupLabel}
                </span>
              </button>
            )}
          {project && (
            <>
              <button
                className="auto-toggle"
                aria-label="Auto compile"
                aria-pressed={autoCompile}
                title="Compile when a project opens or its files change, and after a pause in typing"
                onClick={() => setAutoCompile((value) => !value)}
              >
                <span className="switch" aria-hidden="true" />
                Auto
              </button>
              <button
                className="icon-button"
                title={`Save all · ${keys("Ctrl S")}`}
                aria-label="Save all"
                onClick={() => void saveAll().catch(notify)}
              >
                <Save size={18} />
              </button>
              {desktop && (
                <button
                  className="icon-button hide-compact"
                  title="Save as ZIP, to send it or upload it to Overleaf"
                  aria-label="Save as ZIP"
                  onClick={() => void saveZip()}
                >
                  <FileArchive size={18} />
                </button>
              )}
              {buildStatus === "running" ? (
                <div className="compile-group">
                  <button
                    className="button compile-button"
                    onClick={() => void build()}
                  >
                    <Loader2 size={16} className="spin" /> Compiling
                  </button>
                  <button
                    aria-label="Cancel build"
                    title="Cancel build"
                    className="compile-cancel"
                    onClick={() => void cancelBuild()}
                  >
                    <Square size={13} fill="currentColor" />
                  </button>
                </div>
              ) : (
                <button
                  className="button compile-button"
                  onClick={() => void build()}
                >
                  <Play size={15} fill="currentColor" /> Compile{" "}
                  <kbd>{keys("Ctrl ↵")}</kbd>
                </button>
              )}
              <span className="topbar-divider" />
            </>
          )}
          <button
            className="icon-button hide-compact"
            aria-label="Command palette"
            title={`Command palette · ${keys("Ctrl K")}`}
            onClick={() => {
              setCommandQuery("");
              setModal("commands");
            }}
          >
            <Command size={18} />
          </button>
          <button
            className="icon-button"
            aria-label="Toggle theme"
            title={dark ? "Use paper theme" : "Use graphite theme"}
            onClick={() => setTheme(dark ? "light" : "dark")}
          >
            {dark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button
            className="icon-button"
            aria-label="Settings"
            title="Settings"
            onClick={() => setModal("settings")}
          >
            <Settings2 size={18} />
          </button>
        </div>
      </header>
      )}
      {!project && desktop ? (
        <Home
          recent={settings.recent}
          opened={settings.opened ?? {}}
          onOpen={(path) => void loadProject(path)}
          onNew={() => setModal("new")}
          onImport={() => void importZip()}
          onOpenFolder={() => void openFolder()}
          onReveal={(path) => void revealItemInDir(path).catch(notify)}
          onRemove={(path) => void forgetProject(path)}
          onHelp={() => setModal("help")}
          update={updates.update}
          onUpdate={() => offerUpdate(updates.update!)}
        />
      ) : !project ? (
        <main className="welcome">
          <div className="welcome-main">
            <div className="welcome-intro">
              <h1>
                <span className="hero-title-line">
                  <span className="hero-star" aria-hidden="true">
                    ✳
                  </span>
                  Big ideas.
                </span>
                <em>Your own space.</em>
              </h1>
              <p>
                A thoughtful home for your research.
                <br />
                Write, refine, and make something that matters.
              </p>
              <div className="welcome-actions">
                <button
                  className="button primary large"
                  onClick={() => setModal("new")}
                >
                  <Plus size={19} /> New project
                </button>
                <button
                  className="button secondary large"
                  onClick={() => void openFolder()}
                >
                  <FolderOpen size={19} /> Open folder
                </button>
              </div>
              <span className="welcome-note">
                <ShieldCheck size={16} /> On your machine. On your terms.
              </span>
            </div>
            <div className="welcome-art" aria-hidden="true">
              <span className="art-orbit orbit-one" />
              <span className="art-orbit orbit-two" />
              <div className="art-note note-one">a question worth asking.</div>
              <div className="art-paper">
                <span className="paper-kicker">NOTES ON POSSIBILITY</span>
                <h2>
                  It begins
                  <br />
                  with an idea.
                </h2>
                <div className="paper-author">Curiosity, meet clarity.</div>
                <div className="paper-hairline" />
                <span className="paper-section">01 &nbsp; Introduction</span>
                <p>
                  There is a quiet kind of magic in putting a thought on paper.
                  Giving it shape. Finding the words.
                </p>
                <div className="art-formula">∫ ideas · dt = discovery</div>
                <div className="art-lines">
                  <i />
                  <i />
                  <i />
                </div>
                <span className="paper-page">1</span>
              </div>
              <div className="art-note note-two">
                <CheckCircle2 size={15} /> Compiled with care
              </div>
              <span className="art-spark">✳</span>
            </div>
          </div>
          <div className="welcome-bottom">
            <section className="recent-projects">
              <div className="section-heading">
                <h2>Pick up where you left off</h2>
                <span>A fresh page awaits</span>
              </div>
              <div className="first-project">
                <BookOpen size={26} />
                <div>
                  <strong>Make room for your next idea.</strong>
                  <p>
                    Open an existing LaTeX folder or begin with a carefully
                    prepared template.
                  </p>
                </div>
              </div>
            </section>
            <button className="text-button" onClick={loadDemo}>
              Explore the browser preview <ArrowRight size={15} />
            </button>
          </div>
          <footer className="welcome-footer">
            <button className="text-button" onClick={() => setModal("help")}>
              Keyboard shortcuts
            </button>
            <span>localTEX 0.1</span>
          </footer>
        </main>
      ) : (
        <>
          {recovery.length > 0 && (
            <div className="recovery-banner">
              <Sparkles size={17} />
              <span>
                We kept your place. {recovery.length} file
                {recovery.length === 1 ? " has" : "s have"} recoverable edits.
              </span>
              <button onClick={() => void restoreDrafts()}>
                Restore edits
              </button>
              <button
                onClick={() =>
                  void ask("Permanently discard these recovery drafts?").then(
                    async (ok) => {
                      if (ok) {
                        for (const d of recovery) await discardDraft(d.path);
                        setRecovery([]);
                      }
                    },
                  )
                }
              >
                Discard
              </button>
            </div>
          )}
          <div className={`workspace-body ${inHistory ? "in-history" : ""}`}>
            {inHistory && project && (
              <HistoryView
                projectId={project.id}
                active={active}
                sidebar={sidebar}
                save={() => saveAll(false)}
                onRestored={(files, from) => {
                  setModal(null);
                  notify(
                    files.length
                      ? `Restored ${files.length === 1 ? filename(files[0]) : `${files.length} files`} from ${from}.`
                      : "Nothing to restore: the files are the same.",
                  );
                  void externalChanges().then(scheduleAutoCompile);
                }}
                onClose={() => setModal(null)}
              />
            )}
            {sidebar && (
              <aside className="sidebar">
                <div className="sidebar-tabs">
                  {(
                    [
                      ["files", "Project files", "Files", Files],
                      ["outline", "Document outline", "Outline", ListTree],
                      ["search", "Search project", "Search", Search],
                    ] as const
                  ).map(([id, label, text, Icon]) => (
                    <button
                      key={id}
                      aria-label={label}
                      aria-pressed={sideTab === id}
                      className={sideTab === id ? "active" : ""}
                      onClick={() => setSideTab(id)}
                    >
                      <Icon size={16} />
                      <span>{text}</span>
                    </button>
                  ))}
                </div>
                <div className="sidebar-content">
                  {sideTab === "files" ? (
                    <>
                      <div className="sidebar-heading">
                        <button
                          className="project-root"
                          title={`${project.directory}. Click to add new files at the top level.`}
                          onClick={() => setFolder("")}
                        >
                          {project.name}
                        </button>
                        <span className="heading-actions">
                          <button
                            className="icon-button"
                            aria-label="New file"
                            title={`New file in ${folder || "the project"}`}
                            onClick={() => newEntry("file", "untitled.tex")}
                          >
                            <FilePlus2 size={17} />
                          </button>
                          <button
                            className="icon-button"
                            aria-label="New folder"
                            title={`New folder in ${folder || "the project"}`}
                            onClick={() => newEntry("folder", "figures")}
                          >
                            <FolderPlus size={17} />
                          </button>
                          <button
                            className="icon-button"
                            aria-label="Add files"
                            title={`Add files to ${folder || "the project"}. You can also drag them in from ${mac ? "the Finder" : fileManager}.`}
                            onClick={() => void addFiles()}
                          >
                            <Upload size={16} />
                          </button>
                        </span>
                      </div>
                      <FileTree
                        files={project.files}
                        folders={project.folders}
                        active={active}
                        folder={folder}
                        isDirty={(path) =>
                          buffers.current.get(path)?.text !==
                          buffers.current.get(path)?.savedText
                        }
                        onOpen={(path) => void openFile(path)}
                        onSelectFolder={setFolder}
                        onRename={(path) => {
                          setRenaming(path);
                          setFileName(path);
                          setModal("rename");
                        }}
                        onDelete={(path, isFolder) =>
                          void deleteEntry(path, isFolder)
                        }
                      />
                    </>
                  ) : sideTab === "outline" ? (
                    sections.length ? (
                      sections.map((s, i) => (
                        <button
                          key={`${s.path}-${i}`}
                          className={`outline-row level-${Math.max(0, s.level)}`}
                          style={{
                            paddingLeft: 12 + Math.max(0, s.level - 1) * 14,
                          }}
                          onClick={() => void openFile(s.path, s.line)}
                        >
                          <Hash size={13} />
                          <span>{s.title}</span>
                        </button>
                      ))
                    ) : (
                      <p className="sidebar-empty">
                        Your chapters and sections will appear here as you
                        write.
                      </p>
                    )
                  ) : (
                    <>
                      <label className="search-field">
                        <Search size={16} />
                        <input
                          aria-label="Search project text"
                          placeholder="Find a thought…"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                      </label>
                      {query && (
                        <p className="search-count">
                          {results.length}
                          {results.length === 200 ? "+" : ""}{" "}
                          {results.length === 1 ? "match" : "matches"}
                        </p>
                      )}
                      {results.map((r, i) => (
                        <button
                          className="search-result"
                          key={i}
                          onClick={() => void openFile(r.path, r.line)}
                        >
                          <strong>
                            {filename(r.path)} <span>line {r.line}</span>
                          </strong>
                          <small>{r.text}</small>
                        </button>
                      ))}
                    </>
                  )}
                </div>
              </aside>
            )}
            <main className={`editing-area ${mode}`}>
              <div
                className="panes"
                style={{ "--editor-width": `${split}%` } as React.CSSProperties}
              >
                <section className="editor-pane" aria-label="Source workspace">
                  <div className="editor-tabs">
                    <div className="tab-strip">
                      {tabs.map((path) => (
                        <div
                          className={`editor-tab ${path === active ? "active" : ""}`}
                          key={path}
                          title={path}
                        >
                          <button onClick={() => selectActive(path)}>
                            <FileGlyph path={path} />
                            {filename(path)}
                            {buffers.current.get(path)?.text !==
                              buffers.current.get(path)?.savedText && (
                              <span className="dirty-dot" />
                            )}
                          </button>
                          <button
                            aria-label={`Close ${filename(path)}`}
                            className="tab-close"
                            onClick={() => void closeTab(path)}
                          >
                            <X size={14} />
                          </button>
                        </div>
                      ))}
                      <button
                        className="icon-button tab-plus"
                        aria-label="Create file"
                        title="New file"
                        onClick={() => newEntry("file", "untitled.tex")}
                      >
                        <Plus size={17} />
                      </button>
                    </div>
                  </div>
                  {buffer && active.endsWith(".tex") && (
                    <EditorToolbar
                      view={() => editor.current}
                      line={currentLine}
                    />
                  )}
                  {buffer?.conflict && (
                    <div className="conflict-banner">
                      <TriangleAlert size={16} />
                      <span>This file changed outside localTEX.</span>
                      <button onClick={() => void resolveConflict(false)}>
                        Use disk version
                      </button>
                      <button onClick={() => void resolveConflict(true)}>
                        Keep my edits
                      </button>
                    </div>
                  )}
                  {buffer?.missing && (
                    <div className="conflict-banner">
                      <TriangleAlert size={16} />
                      <span>
                        This file was moved or deleted. Copy your edits before
                        closing the tab.
                      </span>
                    </div>
                  )}
                  {buffer ? (
                    <Editor
                      bufferKey={`${project.id}:${active}:${bufferVersion}`}
                      initialText={buffer.text}
                      documents={documents}
                      spellcheck={spellcheck}
                      spelling={spelling}
                      diagnostics={issues.filter((issue) =>
                        issue.path
                          ? relativeSource(project.directory, issue.path) ===
                            active
                          : active === buildRoot.current,
                      )}
                      onChange={changed}
                      onCursor={(line, column) => setCursor({ line, column })}
                      onReady={(view) => {
                        editor.current = view;
                      }}
                    />
                  ) : active && previewable(active) ? (
                    <FilePreview projectId={project.id} path={active} />
                  ) : (
                    <div className="empty-state">
                      <FileText size={28} />
                      <h3>A clear space to think.</h3>
                      <p>Choose a file from your project to begin.</p>
                    </div>
                  )}
                </section>
                <div
                  className="pane-resizer"
                  role="separator"
                  aria-label="Resize source and PDF panes"
                  aria-orientation="vertical"
                  aria-valuenow={Math.round(split)}
                  tabIndex={mode === "review" ? 0 : -1}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowLeft") {
                      e.preventDefault();
                      setSplit((s) => Math.max(30, s - 2));
                    }
                    if (e.key === "ArrowRight") {
                      e.preventDefault();
                      setSplit((s) => Math.min(75, s + 2));
                    }
                  }}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      const rect =
                        e.currentTarget.parentElement!.getBoundingClientRect();
                      setSplit(
                        Math.max(
                          30,
                          Math.min(
                            75,
                            ((e.clientX - rect.left) / rect.width) * 100,
                          ),
                        ),
                      );
                    }
                  }}
                  onPointerUp={(e) => {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }}
                />
                <div className="jump-arrows">
                  {/* The editor keeps the keyboard while these are clicked. */}
                  <div onMouseDown={(e) => e.preventDefault()}>
                    <button
                      aria-label="Jump to PDF"
                      title={`Show this place in the PDF · ${keys("Ctrl Shift L")}`}
                      disabled={!pdf || !buffer}
                      onClick={() => void syncForward()}
                    >
                      <ArrowRight size={16} />
                    </button>
                    <button
                      aria-label="Jump to source"
                      title="Show this place in the source. You can also double-click the PDF."
                      disabled={!pdf}
                      onClick={() => preview.current?.jumpToSource()}
                    >
                      <ArrowLeft size={16} />
                    </button>
                  </div>
                </div>
                <PdfPreview
                  ref={preview}
                  data={pdf}
                  stale={pdfStale}
                  sync={sync}
                  onSynced={() => setSync(null)}
                  onInverse={(point) => void syncInverse(point)}
                  onExport={() => void exportPdf()}
                  notice={
                    draft && pdf && !draftDismissed ? (
                      <div className="pdf-notice" role="status">
                        <ImageOff size={17} />
                        <span>
                          Figures show as empty boxes because this document
                          uses the <code>{draft.option}</code> option.
                        </span>
                        <button
                          className="button secondary small"
                          title={`Changes ${draft.option} to final in ${filename(draft.path)}, line ${draft.line}, and compiles`}
                          onClick={() => void showFigures()}
                        >
                          Show figures
                        </button>
                        <button
                          className="icon-button"
                          aria-label="Keep draft mode"
                          title="Keep draft mode"
                          onClick={() => setDraftDismissed(true)}
                        >
                          <X size={15} />
                        </button>
                      </div>
                    ) : null
                  }
                />
              </div>
              {showOutput && (
                <section className="output-panel" aria-label="Build output">
                  <div className="output-header">
                    <button
                      className={outputTab === "issues" ? "active" : ""}
                      onClick={() => setOutputTab("issues")}
                    >
                      Problems <span>{issues.length}</span>
                    </button>
                    <button
                      className={outputTab === "log" ? "active" : ""}
                      onClick={() => setOutputTab("log")}
                    >
                      Compiler output
                    </button>
                    <span className="output-spacer" />
                    <button
                      className="icon-button"
                      aria-label="Close compiler output"
                      onClick={() => setShowOutput(false)}
                    >
                      <X size={16} />
                    </button>
                  </div>
                  {buildStatus === "failed" &&
                    rcFile &&
                    !project.config.latexmkrc && (
                      <div className="missing-banner">
                        <Settings2 size={18} />
                        <span>
                          This project has a <strong>{rcFile}</strong> with
                          build rules localTEX isn’t using yet.
                        </span>
                        <button
                          className="button secondary small"
                          onClick={() => setModal("settings")}
                        >
                          Review in Settings
                        </button>
                      </div>
                    )}
                  {buildStatus === "failed" && missing.length > 0 && (
                    <div className="missing-banner">
                      <Package size={18} />
                      <span>
                        <strong>{missing.join(", ")}</strong>{" "}
                        {missing.length === 1 ? "isn’t" : "aren’t"} installed.
                        {setup.installs === false &&
                          ` Install the package with TeX Live ${mac ? "Utility" : "Manager"}, then compile again.`}
                      </span>
                      {setup.installs !== false && (
                        <button
                          className="button primary small"
                          onClick={() => void build(false, true)}
                        >
                          Install and compile
                        </button>
                      )}
                    </div>
                  )}
                  {outputTab === "log" ? (
                    <pre className="compiler-log">
                      {log ||
                        "Your compiler output will appear here. Everything runs on your machine."}
                    </pre>
                  ) : (
                    <div className="issues-list">
                      {issues.length ? (
                        issues.map((issue, i) => (
                          <button
                            className={`issue ${issue.severity}`}
                            key={i}
                            onClick={() => {
                              const path = issue.bibliography
                                ? (project.files.find((f) =>
                                    f.path.endsWith(".bib"),
                                  )?.path ?? null)
                                : issue.path
                                  ? relativeSource(project.directory, issue.path)
                                  : buildRoot.current;
                              if (path) void openFile(path, issue.line ?? 1);
                            }}
                          >
                            <TriangleAlert size={16} />
                            <span>{issue.message}</span>
                            <small>
                              {issue.path ? filename(issue.path) : ""}
                              {issue.line ? `:${issue.line}` : ""}
                            </small>
                          </button>
                        ))
                      ) : (
                        <div className="no-issues">
                          <CheckCircle2 size={18} />{" "}
                          {buildStatus === "failed"
                            ? "No structured diagnostics found. See compiler output for details."
                            : "No problems reported."}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}
            </main>
          </div>
          <footer className="statusbar">
            <button
              className={`build-status ${buildStatus}${buildStatus === "success" && errorCount ? " with-errors" : ""}`}
              onClick={() => {
                leaveHistory();
                setShowOutput((shown) => inHistory || !shown);
              }}
              title="Show build output"
            >
              {buildStatus === "running" ? (
                <Loader2 className="spin" size={14} />
              ) : buildStatus === "success" && !errorCount ? (
                <CheckCircle2 size={14} />
              ) : buildStatus === "success" || buildStatus === "failed" ? (
                <TriangleAlert size={14} />
              ) : (
                <Terminal size={14} />
              )}
              <span>
                {buildStatus === "running"
                  ? "Compiling on your machine…"
                  : buildStatus === "success"
                    ? pdfStale
                      ? "Changes since last build"
                      : errorCount
                        ? `PDF updated with ${errorCount} ${errorCount === 1 ? "error" : "errors"}`
                        : "PDF is up to date"
                    : buildStatus === "failed"
                      ? "Build failed. See problems"
                      : buildStatus === "cancelled"
                        ? "Build cancelled"
                        : "Not compiled yet"}
              </span>
              <ChevronRight size={13} />
            </button>
            {desktop && (
              <PackageStatus fetching={fetchingPackages} later={laterPackage} />
            )}
            {desktop ? (
              <button
                className="status-saved"
                title="Version history"
                aria-pressed={inHistory}
                onClick={() => setModal(inHistory ? null : "history")}
              >
                <HistoryIcon size={13} />
                <span>{dirty ? "Unsaved changes" : savedAt}</span>
              </button>
            ) : (
              <span className="status-saved">
                {dirty ? "Unsaved changes" : savedAt}
              </span>
            )}
            <span className="status-spacer" />
            {updates.update && (
              <button
                className="status-update"
                title={mac ? "Install it" : "See what’s new and download it"}
                onClick={() => offerUpdate(updates.update!)}
              >
                <ArrowUpCircle size={13} /> localTEX {updates.update.version} is out
              </button>
            )}
            {buildOptions.root && (
              <span
                className="status-words"
                title="Words in the document text, including files it inputs. Commands, math and comments are not counted."
              >
                {words.toLocaleString()} {words === 1 ? "word" : "words"}
              </span>
            )}
            {!inHistory && (
              <>
                <span>
                  Ln {cursor.line}, Col {cursor.column}
                </span>
                <span title="Text encoding of this file">
                  {buffer?.encoding || "UTF-8"}
                </span>
              </>
            )}
            <button onClick={() => setModal("settings")} title="LaTeX engine">
              {engineNames[buildOptions.engine]} <ChevronDown size={13} />
            </button>
            <span className="status-local">
              <span /> Local
            </span>
          </footer>
        </>
      )}
      {dropping && (
        <div className="drop-overlay" aria-hidden="true">
          <Upload size={28} />
          <strong>
            {project
              ? `Drop to add files to ${folder || project.name}`
              : "Drop a ZIP file or a project folder"}
          </strong>
          <span>
            {project
              ? "They are copied into the project folder."
              : "A ZIP file is unpacked into a new project."}
          </span>
        </div>
      )}
      {busy && (
        <div className="busy-indicator" role="status">
          <Loader2 size={17} className="spin" /> Opening your workspace…
        </div>
      )}
      {notice && (
        <div className="toast" role="status">
          <CircleHelp size={19} />
          <span>{notice}</span>
          <button
            className="icon-button"
            aria-label="Dismiss notification"
            onClick={() => setNotice("")}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {modal === "setup" && (
        <SetupDialog
          view={setup}
          onClose={() => setModal(null)}
          onStart={() => void runSetup()}
          onStop={() => void stopSetup()}
          onOpenUrl={openUrl}
          onChooseFolder={() => setModal("settings")}
        />
      )}
      {modal === "update" && updates.update && (
        <UpdateDialog
          update={updates.update}
          current={updates.current}
          reopen={reopenUpdated}
          onPage={() => openUrl(updates.update!.url)}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "new" && (
        <Modal title="New project" onClose={() => setModal(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void createProject();
            }}
          >
            <p className="modal-intro">
              Start with a little structure. Make it your own.
            </p>
            <label className="field-label">
              Project name
              <input
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                required
                maxLength={100}
              />
            </label>
            <div className="template-options">
              <button
                type="button"
                className={template === "article" ? "selected" : ""}
                onClick={() => setTemplate("article")}
              >
                <FileText size={26} />
                <strong>Research article</strong>
                <span>A clear, considered beginning.</span>
                {template === "article" && <Check size={17} />}
              </button>
              <button
                type="button"
                className={template === "thesis" ? "selected" : ""}
                onClick={() => setTemplate("thesis")}
              >
                <BookOpen size={26} />
                <strong>Thesis</strong>
                <span>A home for the bigger picture.</span>
                {template === "thesis" && <Check size={17} />}
              </button>
            </div>
            <div className="modal-footer">
              <span>
                <ShieldCheck size={15} /> Saved as ordinary local files
              </span>
              <button className="button primary" disabled={busy} type="submit">
                {desktop ? "Choose location" : "Explore sample"}
                <ArrowRight size={17} />
              </button>
            </div>
          </form>
        </Modal>
      )}
      {(modal === "file" || modal === "rename" || modal === "folder") && (
        <Modal
          title={
            modal === "rename"
              ? `Rename ${project?.folders.includes(renaming) ? "folder" : "file"}`
              : modal === "folder"
                ? "New folder"
                : "New file"
          }
          onClose={() => setModal(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void createOrRename();
            }}
          >
            <p className="modal-intro">
              {modal === "rename"
                ? "Include a folder to move it, for example chapters/intro.tex. Renaming doesn’t update \\input, \\include or \\includegraphics references."
                : "Use a path inside this project, for example chapters/intro.tex."}
            </p>
            <label className="field-label">
              {modal === "folder" ? "Folder name" : "Name"}
              <input
                autoFocus
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                onFocus={(e) => {
                  // Select just the name, keeping the folder part, as Explorer does.
                  const value = e.target.value;
                  const start = value.lastIndexOf("/") + 1;
                  const dot = value.lastIndexOf(".");
                  e.target.setSelectionRange(
                    start,
                    dot > start && modal !== "folder" ? dot : value.length,
                  );
                }}
                required
              />
            </label>
            <div className="modal-footer">
              <span />
              <button className="button primary" type="submit">
                {modal === "rename"
                  ? "Rename"
                  : modal === "folder"
                    ? "Create folder"
                    : "Create file"}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {modal === "main" && project && (
        <Modal title="Choose the main document" onClose={() => setModal(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void compileMain();
            }}
          >
            <p className="modal-intro">
              {project.roots.length > 1
                ? "Several files in this project start with \\documentclass. Choose the one to compile; localTEX remembers it for this project."
                : mainChoices(project).length
                  ? "No file in this project starts with \\documentclass, so localTEX can’t tell which one to compile. Choose it here; localTEX remembers it for this project."
                  : "This project has no .tex files to compile yet."}
            </p>
            <div className="main-choices">
              {mainChoices(project).map((path) => (
                <label
                  key={path}
                  className={mainChoice === path ? "selected" : ""}
                >
                  <input
                    type="radio"
                    name="main-document"
                    value={path}
                    checked={mainChoice === path}
                    onChange={() => setMainChoice(path)}
                  />
                  <FileText size={18} />
                  <span>{path}</span>
                </label>
              ))}
            </div>
            <div className="modal-footer">
              <span>You can change this later in Settings.</span>
              <button
                className="button primary"
                type="submit"
                disabled={!mainChoice}
              >
                Compile
              </button>
            </div>
          </form>
        </Modal>
      )}
      {modal === "settings" && (
        <Modal title="Settings" wide onClose={() => setModal(null)}>
          <div className="settings-body">
            <section>
              <h3>Workspace</h3>
<div className="setting-group">
              <div className="setting-row">
                <div>
                  <strong>Appearance</strong>
                  <p>
                    {mac
                      ? "Match your Mac, or keep localTEX light or dark."
                      : "A paper canvas or a quieter graphite workspace."}
                  </p>
                </div>
                <div className="segmented">
                  {mac && (
                    <button
                      className={theme === "system" ? "active" : ""}
                      onClick={() => setTheme("system")}
                    >
                      Auto
                    </button>
                  )}
                  <button
                    className={theme === "light" ? "active" : ""}
                    onClick={() => setTheme("light")}
                  >
                    <Sun size={16} /> {mac ? "Light" : "Paper"}
                  </button>
                  <button
                    className={theme === "dark" ? "active" : ""}
                    onClick={() => setTheme("dark")}
                  >
                    <Moon size={16} /> {mac ? "Dark" : "Graphite"}
                  </button>
                </div>
              </div>
              <label className="setting-row">
                <div>
                  <strong>Auto compile</strong>
                  <p>
                    Compile when a project opens, when another program changes its
                    files, and after 1.2 seconds without typing. Desktop app only.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={autoCompile}
                  onChange={(e) => setAutoCompile(e.target.checked)}
                />
              </label>
              <label className="setting-row">
                <div>
                  <strong>Check spelling</strong>
                  <p>
                    Underlines misspelled words in your text, not in commands,
                    math or labels. Uses{" "}
                    {mac
                      ? "your Mac’s dictionaries"
                      : "the languages installed in Windows"}
                    ; right-click a word for suggestions.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={spellcheck}
                  onChange={(e) => setSpellcheck(e.target.checked)}
                />
              </label>
              {spellcheck && spellLanguages.length > 0 && (
                <label className="field-label horizontal">
                  <span>Spelling language</span>
                  <select
                    value={language}
                    onChange={(e) => setSpellLanguage(e.target.value)}
                  >
                    {spellLanguages.map((tag) => (
                      <option key={tag} value={tag}>
                        {languageName(tag)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
</section>
            {project && (
              <section>
                <h3>Project</h3>
<div className="setting-group">
                <label className="field-label horizontal">
                  <span>Root document</span>
                  <select
                    value={project.config.root ?? ""}
                    onChange={(e) =>
                      void saveConfig({ root: e.target.value || null })
                    }
                  >
                    <option value="">
                      {autoRoot
                        ? `Auto (${autoRoot})`
                        : "Auto (ask when compiling)"}
                    </option>
                    {project.files
                      .filter((f) => f.path.endsWith(".tex"))
                      .map((f) => (
                        <option key={f.path} value={f.path}>
                          {f.path}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="field-label horizontal">
                  <span>LaTeX engine</span>
                  <select
                    value={project.config.engine ?? ""}
                    onChange={(e) =>
                      void saveConfig({
                        engine: (e.target.value || null) as Engine | null,
                      })
                    }
                  >
                    <option value="">Auto ({engineNames[autoEngine]})</option>
                    <option value="pdflatex">pdfLaTeX</option>
                    <option value="xelatex">XeLaTeX</option>
                    <option value="lualatex">LuaLaTeX</option>
                  </select>
                </label>
                <label className="setting-row">
                  <div>
                    <strong>Trust this project with shell escape</strong>
                    <p>
                      Allows LaTeX to run any program on your computer, as
                      packages such as minted need. Without it, LaTeX runs
                      only a short list of safe helpers, such as the EPS
                      figure converter.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={project.config.shellEscape}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      if (!enabled) void saveConfig({ shellEscape: false });
                      else
                        void ask(
                          "Enable shell escape for this trusted project? Its LaTeX source will be able to run programs on your computer.",
                        ).then((ok) => {
                          if (ok) void saveConfig({ shellEscape: true });
                        });
                    }}
                  />
                </label>
                {rcFile && (
                  <label className="setting-row">
                    <div>
                      <strong>Use this project’s {rcFile}</strong>
                      <p>
                        Applies its build rules, for example for a glossary or
                        nomenclature. A latexmkrc can run any program on your
                        computer, so turn this on only for projects you trust.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={project.config.latexmkrc}
                      onChange={(e) => {
                        if (!e.target.checked)
                          void saveConfig({ latexmkrc: false });
                        else
                          void ask(
                            `Use ${rcFile} for this trusted project? It can run programs on your computer.`,
                          ).then((ok) => {
                            if (ok) void saveConfig({ latexmkrc: true });
                          });
                      }}
                    />
                  </label>
                )}
              </div>
</section>
            )}
            <section>
              <h3>LaTeX</h3>
<div className="setting-group">
              <div className={`setup-summary ${setup.status}`}>
                <span className="setup-dot" aria-hidden="true" />
                <div>
                  <strong>
                    {!desktop
                      ? "Available in the desktop app"
                      : setup.status === "ready"
                        ? `${setup.distribution ?? "LaTeX"} is set up`
                        : setup.status === "running"
                          ? "Setup is running"
                          : setup.status === "failed" && !setupStopped
                            ? "Setup needs attention"
                            : "Not set up yet"}
                  </strong>
                  <p>
                    {!desktop
                      ? "The browser preview doesn’t compile LaTeX."
                      : setup.status === "ready"
                        ? "Common packages are installed. Run setup again after changing your LaTeX installation."
                        : setup.status === "running"
                          ? `${setupPercent}% done. You can keep working while it finishes.`
                          : setup.status === "failed" && setup.failure && !setupStopped
                            ? firstLine(setup.failure.text)
                            : "Installs the packages most papers use, so compiling starts right away."}
                  </p>
                </div>
                <button
                  className="button secondary"
                  disabled={!desktop}
                  onClick={() => {
                    setModal("setup");
                    if (setup.status !== "running") void runSetup();
                  }}
                >
                  {setup.status === "running"
                    ? "Show progress"
                    : setup.status === "ready"
                      ? "Run setup again"
                      : "Set up LaTeX"}
                </button>
              </div>
              <label className="setting-row">
                <div>
                  <strong>Download missing packages automatically</strong>
                  <p>
                    When a document loads a package that isn’t installed,
                    localTEX downloads it in the background as soon as you open
                    or save the file, before you compile. Builds can also
                    fetch anything still missing. When this is off, localTEX
                    asks first.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={downloadPackages}
                  onChange={(e) => setDownloadPackages(e.target.checked)}
                />
              </label>
              <label className="field-label">
                LaTeX folder{" "}
                <span className="optional">
                  Optional. Leave empty to find it automatically.
                </span>
                <div className="input-with-button">
                  <input
                    value={toolDir}
                    onChange={(e) => setToolDir(e.target.value)}
                    placeholder={
                      mac
                        ? "e.g. /Library/TeX/texbin"
                        : "e.g. C:\\Program Files\\MiKTeX\\miktex\\bin\\x64"
                    }
                  />
                  <button
                    className="icon-button"
                    aria-label="Choose LaTeX folder"
                    disabled={!desktop}
                    onClick={() =>
                      void open({ directory: true, multiple: false }).then(
                        (p) => {
                          if (typeof p === "string") setToolDir(p);
                        },
                      )
                    }
                  >
                    <FolderOpen size={17} />
                  </button>
                </div>
              </label>
              <div className="setup-actions">
                <button
                  className="button secondary"
                  disabled={!desktop || checking}
                  onClick={() => void checkTools()}
                >
                  {checking ? (
                    <Loader2 size={16} className="spin" />
                  ) : (
                    <CheckCircle2 size={16} />
                  )}
                  Save and check tools
                </button>
                <button
                  className="button secondary"
                  disabled={!desktop || checking}
                  onClick={() => void testBuild()}
                >
                  <Play size={15} /> Test compilation
                </button>
              </div>
              {toolMessage && (
                <pre className="tool-message" role="status">
                  {toolMessage}
                </pre>
              )}
              {tools.length > 0 && (
                <div className="tool-list">
                  {tools.map((t) => (
                    <details key={t.name} className={t.available ? "ready" : "missing"}>
                      <summary>
                        {t.available ? (
                          <CheckCircle2 size={16} />
                        ) : (
                          <TriangleAlert size={16} />
                        )}
                        <strong>{t.name}</strong>
                        <span>{t.available ? "Ready" : "Needs attention"}</span>
                      </summary>
                      <pre>{t.detail}</pre>
                    </details>
                  ))}
                </div>
              )}
              <div className="setup-links">
                {(mac
                  ? [
                      ["Install MacTeX", latexDownload.url],
                      ["Install TinyTeX", "https://yihui.org/tinytex/"],
                    ]
                  : [
                      ["Install MiKTeX", latexDownload.url],
                      ["Install TeX Live", "https://tug.org/texlive/"],
                      ["Install Perl", "https://strawberryperl.com/"],
                    ]
                ).map(([label, url]) => (
                  <button
                    className="text-button"
                    key={label}
                    onClick={() => openUrl(url)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
</section>
            {desktop && (
              <section>
                <h3>Updates</h3>
                <div className="setting-group">
                  <div className="setting-row">
                    <div>
                      <strong>
                        {updates.update
                          ? `localTEX ${updates.update.version} is out`
                          : `localTEX ${updates.current}`}
                      </strong>
                      <p>
                        {updates.update
                          ? `You have ${updates.current}. ${mac ? "It installs and reopens in a few seconds." : "Its page shows what’s new and has the download."}`
                          : "Updates are downloaded from the project’s page on GitHub."}
                      </p>
                    </div>
                    <button
                      className="button secondary"
                      onClick={() =>
                        updates.update
                          ? offerUpdate(updates.update)
                          : void checkForUpdate()
                      }
                    >
                      {!updates.update ? "Check now" : mac ? "Install…" : "See what’s new"}
                    </button>
                  </div>
                  <label className="setting-row">
                    <div>
                      <strong>Tell me about new versions</strong>
                      <p>
                        Asks GitHub once a day which version is the newest. Nothing
                        about you or your documents is sent.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={updateNotices}
                      onChange={(e) => setUpdateNotices(e.target.checked)}
                    />
                  </label>
                </div>
              </section>
            )}
            <div className="privacy-note">
              <ShieldCheck size={20} />
              <div>
                <strong>Your work stays yours.</strong>
                <p>
                  No accounts, analytics, or cloud compilation. Fonts and PDF
                  rendering are bundled. localTEX goes online only to
                  download LaTeX packages, during setup and when a document
                  needs one, and to ask whether there is a newer version. You
                  can turn the last two off above.
                </p>
              </div>
            </div>
          </div>
        </Modal>
      )}
      {modal === "commands" && (
        <Modal
          title="What would you like to do?"
          onClose={() => setModal(null)}
        >
          <label className="command-search">
            <Search size={20} />
            <input
              autoFocus
              value={commandQuery}
              onChange={(e) => setCommandQuery(e.target.value)}
              placeholder="Find a command or a file…"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const first = commandsList.find((c) =>
                    c.label.toLowerCase().includes(commandQuery.toLowerCase()),
                  );
                  if (first) {
                    setModal(null);
                    first.run();
                  }
                }
              }}
            />
          </label>
          <div className="command-list">
            {commandsList
              .filter((c) =>
                c.label.toLowerCase().includes(commandQuery.toLowerCase()),
              )
              .map((c) => (
                <button
                  key={c.label}
                  onClick={() => {
                    setModal(null);
                    c.run();
                  }}
                >
                  <span>{c.label}</span>
                  {c.hint && <kbd>{keys(c.hint)}</kbd>}
                </button>
              ))}
          </div>
        </Modal>
      )}
      {modal === "help" && (
        <Modal title="Keyboard shortcuts" onClose={() => setModal(null)}>
          <p className="modal-intro">
            Keep your hands on the keyboard and your mind on the idea.
          </p>
          <div className="shortcut-list">
            {[
              ["Compile locally", "Ctrl Enter"],
              ["Save all files", "Ctrl S"],
              ["Open project", "Ctrl O"],
              ["Command palette", "Ctrl K"],
              ["Write / Review", "Ctrl J"],
              ["Show / hide sidebar", "Ctrl Shift B"],
              ["Bold / italic", "Ctrl B / Ctrl I"],
              ["Comment lines", "Ctrl /"],
              ["Fold / unfold section", "Ctrl Shift [ / ]"],
              ["Add cursor", "Ctrl click"],
              ["Select next match", "Ctrl D"],
              ["Jump from source to PDF", "Ctrl Shift L"],
              ["Find in current file", "Ctrl F"],
              ["Go to source", "Double-click PDF"],
            ].map(([label, key]) => (
              <div key={label}>
                <span>{label}</span>
                <kbd>{keys(key)}</kbd>
              </div>
            ))}
          </div>
          <p className="help-footnote">
            localTEX 0.1. Built for a slower breath and a sharper thought.
          </p>
        </Modal>
      )}
    </div>
  );
}

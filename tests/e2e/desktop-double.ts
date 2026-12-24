import type { Page } from "@playwright/test";
import { allowedLinks } from "../links";

/** Selects the previous word, as this computer's editors do it. */
export const selectWordLeft =
  process.platform === "darwin" ? "Alt+Shift+ArrowLeft" : "Control+Shift+ArrowLeft";

// Replaces Tauri's IPC with an in-page double, so desktop flows run in the browser.
// These are frontend integration checks; they do not claim native execution.
export async function installDesktopDouble(
  page: Page,
  options: {
    setupComplete?: boolean;
    latexmkrc?: boolean;
    text?: string;
    encoding?: string;
    engine?: string | null;
    /** Behave as the Mac app, with a native toolbar and menus around the page. */
    mac?: boolean;
    /** Projects opened before; without it there is one. */
    recent?: string[];
    opened?: Record<string, number>;
    /** When each project's files last changed; a project left out has lost its folder. */
    modified?: Record<string, number>;
    /** The versions on offer. Tests never ask the real page. */
    versions?: { mac: string; windows: string };
    /** The ZIP file the user picks to import. */
    zip?: string;
    /** The folder of the ZIP file to import can't be written to. */
    lockedZip?: boolean;
    /**
     * Leaves the build that starts when a project opens to the test. Otherwise it finds
     * everything up to date, and only the builds after it are recorded.
     */
    openingBuild?: boolean;
    /** The PDF of every finished build. */
    pdf?: number[];
    /** SyncTeX's answer for a source line, by its number, and for any place in the PDF. */
    views?: Record<number, string>;
    edit?: string;
    /** Files that start with \documentclass; given, no root is configured. */
    roots?: string[];
  } = {},
) {
  await page.route("https://raw.githubusercontent.com/**", (route) =>
    route.fulfill({
      json: options.versions ?? { mac: "0.2.1", windows: "0.1.1" },
      headers: { "access-control-allow-origin": "*" },
    }),
  );
  await page.addInitScript((allowed) => {
    (window as any).allowedLinks = allowed;
  }, allowedLinks());
  await page.addInitScript((options) => {
    const w = window as any;
    w.isTauri = true;
    if (options.mac) w.__LOCALTEX_PLATFORM__ = "macos";
    const callbacks = new Map<number, Function>();
    const listeners = new Map<string, number>();
    let next = 1;
    let opening = false;
    const document = {
      path: "main.tex",
      text:
        options.text ??
        "\\documentclass{article}\n\\begin{document}Hello\\end{document}",
      revision: "1",
      encoding: options.encoding ?? "UTF-8",
    };
    const project = {
      id: "test",
      name: "Auto test",
      directory: "D:/Auto test",
      roots: options.roots ?? ["main.tex"],
      folders: ["figures"],
      files: <{ path: string; size: number; modified?: number; editable: boolean }[]>[
        { path: "figures/plot.png", size: 68, editable: false },
        ...(options.latexmkrc
          ? [{ path: "latexmkrc", size: 40, editable: true }]
          : []),
        ...(options.roots ?? ["main.tex"]).map((path) => ({
          path,
          size: 80,
          editable: true,
        })),
      ],
      config: {
        version: 1,
        root: options.roots ? null : "main.tex",
        engine: options.engine === undefined ? "pdflatex" : options.engine,
        shellEscape: false,
        latexmkrc: false,
      },
    };
    w.testIPC = {
      calls: [],
      builds: [],
      setups: [],
      configs: [],
      fileOps: [],
      dialogs: [],
      spellChecks: [],
      fetches: [],
      holdFetch: false,
      releaseFetch: () => {},
      /** The project's versions, newest first, and each one's texts by file. */
      versions: [],
      texts: {},
      recorded: [],
      /** Large packages asked for after setup, and whether each stays in progress. */
      later: [],
      holdLater: false,
      releaseLater: (_done: boolean) => {},
      conflict: false,
      /** Mac only: what the native toolbar and menus were last told to show. */
      chrome: null,
      setupStatus: {
        complete: options.setupComplete ?? true,
        running: false,
        distribution: "MiKTeX 26.5",
        miktex: true,
        installs: true,
      },
      emit(event: string, payload: unknown) {
        callbacks.get(listeners.get(event)!)?.({ payload });
      },
      /** Another program changes the open file's text, or other files, at this moment. */
      outside(change: { text?: string; files?: string[] }) {
        if (change.text !== undefined) {
          document.revision = document.text === change.text ? document.revision : crypto.randomUUID();
          document.text = change.text;
        }
        const names = change.files ?? [document.path];
        project.files = project.files.filter((f) => !names.includes(f.path));
        for (const path of names)
          project.files.push({
            path,
            size: 80,
            modified: Date.now(),
            editable: path.endsWith(".tex"),
          });
        this.emit("files-changed", { projectId: "test", paths: names });
      },
      /** Another program deletes a file. */
      remove(path: string) {
        project.files = project.files.filter((f) => f.path !== path);
        this.emit("files-changed", { projectId: "test", paths: [path] });
      },
      output(text: string) {
        const build = this.builds.at(-1);
        this.emit("build-event", {
          projectId: "test",
          buildId: build.buildId,
          kind: "output",
          success: false,
          text,
        });
      },
      /** Ends the build; `pdf` means LaTeX wrote one, possibly despite errors. */
      finish(pdf = false) {
        const build = this.builds.at(-1);
        this.emit("build-event", {
          projectId: "test",
          buildId: build.buildId,
          kind: "finished",
          success: pdf,
          text: pdf ? "PDF updated. LaTeX reported errors." : "Build failed",
        });
      },
      setup(event: object) {
        this.emit("setup-event", { runId: this.setups.at(-1).runId, ...event });
      },
    };
    w.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
      transformCallback(callback: Function) {
        const id = next++;
        callbacks.set(id, callback);
        return id;
      },
      unregisterCallback(id: number) {
        callbacks.delete(id);
      },
      async invoke(command: string, args: any) {
        w.testIPC.calls.push(command);
        if (command === "load_settings")
          return {
            recent: options.recent ?? ["D:/Auto test"],
            opened: options.opened ?? {},
            toolDirectory: null,
          };
        if (command === "save_settings") {
          w.testIPC.settings = args.settings;
          return;
        }
        if (command === "last_modified")
          return options.modified ? (options.modified[args.directory] ?? null) : 1;
        if (command === "import_zip") {
          w.testIPC.fileOps.push({ command, ...args });
          if (options.lockedZip && args.zip.startsWith(args.parent))
            throw "Couldn't create the project folder: Read-only file system (os error 30)";
          return "D:/Auto test";
        }
        if (command === "plugin:event|listen") {
          listeners.set(args.event, args.handler);
          return next++;
        }
        if (command === "set_chrome") {
          w.testIPC.chrome = args.chrome;
          return;
        }
        if (command === "share_project" || command === "save_zip") {
          w.testIPC.fileOps.push({ command, ...args, text: document.text });
          return;
        }
        if (command === "setup_status") return w.testIPC.setupStatus;
        // The dialog plugin's confirm() asks with a message and returns the clicked label.
        if (command === "plugin:dialog|message") return "Ok";
        if (command === "save_project_config") {
          w.testIPC.configs.push(args.config);
          return;
        }
        if (command === "start_setup") {
          w.testIPC.setups.push(args);
          return;
        }
        if (command === "open_project") opening = !options.openingBuild;
        // A copy, as over the real bridge: the app compares it with the one it has.
        if (command === "open_project" || command === "refresh_project")
          return structuredClone(project);
        if (command === "index_project") return [{ ...document }];
        if (command === "load_drafts") return [];
        if (command === "read_file") return { ...document, path: args.path };
        if (command === "save_file") {
          if (w.testIPC.conflict)
            throw new Error("CONFLICT: external file changed");
          Object.assign(document, args.document, {
            revision: String(Number(document.revision) + 1),
          });
          return document.revision;
        }
        if (command === "cancel_build" && w.testIPC.builds.length) {
          const { buildId } = w.testIPC.builds.at(-1);
          setTimeout(() => w.testIPC.emit("build-event", {
            projectId: "test",
            buildId,
            kind: "finished",
            success: false,
            text: "Build cancelled",
          }), 50);
        }
        if (command === "start_build" && opening) {
          opening = false;
          setTimeout(() => w.testIPC.emit("build-event", {
            projectId: "test",
            buildId: args.buildId,
            kind: "finished",
            success: true,
            text: "PDF is up to date",
          }));
          return;
        }
        if (command === "start_build")
          w.testIPC.builds.push({ ...args, text: document.text });
        if (
          ["create_folder", "delete_entry", "import_files"].includes(command)
        ) {
          w.testIPC.fileOps.push({ command, ...args });
          return command === "import_files"
            ? args.sources.map((s: string) => `${args.folder}/${s.split("/").at(-1)}`)
            : undefined;
        }
        if (command === "plugin:dialog|open") {
          w.testIPC.dialogs.push(args.options);
          if (args.options.directory) return "D:/Papers";
          if (args.options.filters) return options.zip ?? "C:/Downloads/My Paper.zip";
          return ["C:/Pictures/chart.png"];
        }
        if (command === "plugin:dialog|save") {
          w.testIPC.dialogs.push(args.options);
          return `C:/Exports/paper.${args.options.filters[0].extensions[0]}`;
        }
        if (command === "export_pdf") {
          w.testIPC.fileOps.push({ command, ...args });
          return;
        }
        // A spell checker that knows one misspelling, "teh".
        if (command === "spelling_languages") return ["en-US", "bn-BD"];
        if (command === "check_spelling") {
          w.testIPC.spellChecks.push(args);
          return [...args.text.matchAll(/\bteh\b/g)].map((m: RegExpMatchArray) => ({
            from: m.index,
            to: m.index! + 3,
          }));
        }
        if (command === "spelling_suggestions") return ["the", "ten"];
        // MiKTeX lacks algorithm2e (it downloads) and nosuchpkg (a typo, it fails).
        if (command === "fetch_packages") {
          w.testIPC.fetches.push(args);
          const result = {
            supported: true,
            installed: args.files.filter((f: string) => f.startsWith("algorithm2e")),
            failed: args.files.filter((f: string) => f.startsWith("nosuchpkg")),
          };
          if (!w.testIPC.holdFetch) return result;
          return new Promise((resolve) => {
            w.testIPC.releaseFetch = () => resolve(result);
          });
        }
        if (command === "plugin:app|version") return "0.2.1";
        // The test finishes the update, or makes it fail with a reason.
        if (command === "install_update") {
          w.testIPC.fileOps.push({ command, version: args.version });
          return new Promise((resolve, reject) => {
            w.testIPC.finishUpdate = (reason?: string) => (reason ? reject(reason) : resolve(null));
          });
        }
        if (command === "cancel_update" || command === "reopen_updated") {
          w.testIPC.fileOps.push({ command, text: document.text });
          return;
        }
        if (command === "plugin:opener|open_url") {
          // As the app does: only the links its capabilities name, "*" being anything.
          const fits = (allowed: string) => {
            const [start, end] = allowed.split("*");
            return end === undefined
              ? args.url === start
              : args.url.startsWith(start) && args.url.endsWith(end);
          };
          if (!w.allowedLinks.some(fits)) throw `Not allowed to open url ${args.url}`;
          w.testIPC.fileOps.push({ command, url: args.url });
          return;
        }
        if (command === "record_version") {
          w.testIPC.recorded.push({ opened: args.opened, text: document.text });
          return;
        }
        if (command === "read_pdf") return new Uint8Array(options.pdf ?? []).buffer;
        if (command === "synctex") {
          w.testIPC.fileOps.push({ command, ...args });
          return args.source ? (options.views?.[args.line] ?? "") : options.edit;
        }
        if (command === "list_versions") return structuredClone(w.testIPC.versions);
        if (command === "read_version")
          return w.testIPC.texts[args.time]?.[args.path] ?? null;
        if (command === "name_version") {
          w.testIPC.fileOps.push({ command, ...args });
          w.testIPC.versions.find((v: any) => v.time === args.time).name = args.name;
          return;
        }
        if (command === "restore_version") {
          w.testIPC.fileOps.push({ command, ...args });
          const texts = w.testIPC.texts[args.time];
          document.text = texts["main.tex"];
          document.revision = String(Number(document.revision) + 1);
          return args.path ? [args.path] : Object.keys(texts);
        }
        if (command === "finish_package") {
          w.testIPC.later.push(args.package);
          if (!w.testIPC.holdLater) return true;
          return new Promise((resolve) => {
            w.testIPC.releaseLater = resolve;
          });
        }
        if (command === "add_to_dictionary") {
          w.testIPC.fileOps.push({ command, ...args });
          return;
        }
        if (command === "read_binary") {
          // A real 1 x 1 PNG, so the preview's <img> can load it.
          const png = atob(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
          );
          return Uint8Array.from(png, (c) => c.charCodeAt(0)).buffer;
        }
      },
    };
  }, options);
}

/** What the frontend has asked the desktop double to do so far. */
export const recorded = (page: Page) =>
  page.evaluate(() => {
    const t = (window as any).testIPC;
    return {
      calls: t.calls as string[],
      builds: t.builds as Record<string, any>[],
      setups: t.setups as Record<string, any>[],
      configs: t.configs as Record<string, any>[],
      fileOps: t.fileOps as Record<string, any>[],
      spellChecks: t.spellChecks as { language: string; text: string }[],
      fetches: t.fetches as { engine: string; files: string[] }[],
      later: t.later as string[],
      recorded: t.recorded as { opened: boolean; text: string }[],
    };
  });

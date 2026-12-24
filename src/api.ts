import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  BuildEvent,
  DocumentFile,
  Draft,
  Engine,
  Project,
  ProjectConfig,
  Settings,
  SetupEvent,
  SetupStatus,
  PackageProgress,
  Version,
  ToolStatus,
} from "./types";
export const desktop = isTauri();
/** The local time's distance from UTC in seconds, for the dates in ZIP files. */
const zone = () => new Date().getTimezoneOffset() * -60;
export const api = {
  settings: () => invoke<Settings>("load_settings"),
  saveSettings: (settings: Settings) =>
    invoke<void>("save_settings", { settings }),
  open: (directory: string) => invoke<Project>("open_project", { directory }),
  refresh: (projectId: string) =>
    invoke<Project>("refresh_project", { projectId }),
  read: (projectId: string, path: string) =>
    invoke<DocumentFile>("read_file", { projectId, path }),
  save: (projectId: string, document: DocumentFile) =>
    invoke<string>("save_file", { projectId, document }),
  createFile: (projectId: string, path: string) =>
    invoke<void>("create_file", { projectId, path }),
  rename: (projectId: string, from: string, to: string) =>
    invoke<void>("rename_file", { projectId, from, to }),
  createFolder: (projectId: string, path: string) =>
    invoke<void>("create_folder", { projectId, path }),
  remove: (projectId: string, path: string) =>
    invoke<void>("delete_entry", { projectId, path }),
  importFiles: (projectId: string, folder: string, sources: string[]) =>
    invoke<string[]>("import_files", { projectId, folder, sources }),
  fetchPackages: (directory: string | null, engine: Engine, files: string[]) =>
    invoke<{ supported: boolean; installed: string[]; failed: string[] }>(
      "fetch_packages",
      { directory, engine, files },
    ),
  /** Keeps the saved files as a version if they changed since the last one. */
  recordVersion: (projectId: string, name: string | null, opened: boolean) =>
    invoke<void>("record_version", { projectId, name, opened }),
  listVersions: (projectId: string) => invoke<Version[]>("list_versions", { projectId }),
  /** A file's text in a version; null if the version doesn't have it. */
  readVersion: (projectId: string, time: number, path: string) =>
    invoke<string | null>("read_version", { projectId, time, path }),
  nameVersion: (projectId: string, time: number, name: string | null) =>
    invoke<void>("name_version", { projectId, time, name }),
  /** Puts back one file or all of them; returns the files that changed. */
  restoreVersion: (projectId: string, time: number, path: string | null) =>
    invoke<string[]>("restore_version", { projectId, time, path }),
  /** Installs a large package that setup left for later; false if it couldn't. */
  finishPackage: (name: string) => invoke<boolean>("finish_package", { package: name }),
  onPackages: (handler: (event: PackageProgress) => void) =>
    listen<PackageProgress>("package-progress", (e) => handler(e.payload)),
  spellingLanguages: () => invoke<string[]>("spelling_languages"),
  checkSpelling: async (language: string, text: string) =>
    (
      await invoke<{ from: number; to: number }[]>("check_spelling", {
        language,
        text,
      })
    ).map(({ from, to }): [number, number] => [from, to]),
  spellingSuggestions: (language: string, word: string) =>
    invoke<string[]>("spelling_suggestions", { language, word }),
  addToDictionary: (language: string, word: string) =>
    invoke<void>("add_to_dictionary", { language, word }),
  readBinary: async (projectId: string, path: string) =>
    new Uint8Array(await invoke<ArrayBuffer>("read_binary", { projectId, path })),
  config: (projectId: string, config: ProjectConfig) =>
    invoke<void>("save_project_config", { projectId, config }),
  create: (parent: string, name: string, template: string) =>
    invoke<string>("create_project", { parent, name, template }),
  index: (projectId: string) =>
    invoke<DocumentFile[]>("index_project", { projectId }),
  draft: (draft: Draft) => invoke<void>("save_draft", { draft }),
  drafts: (project: string) => invoke<Draft[]>("load_drafts", { project }),
  removeDraft: (project: string, path: string) =>
    invoke<void>("remove_draft", { project, path }),
  tools: (directory: string | null) =>
    invoke<ToolStatus[]>("check_toolchain", { directory }),
  setupStatus: (directory: string | null) =>
    invoke<SetupStatus>("setup_status", { directory }),
  startSetup: (runId: string, directory: string | null) =>
    invoke<void>("start_setup", { runId, directory }),
  cancelSetup: () => invoke<void>("cancel_setup"),
  test: (directory: string | null, engine: Engine) =>
    invoke<string>("test_compilation", { directory, engine }),
  build: (
    projectId: string,
    buildId: string,
    document: string,
    engine: Engine,
    directory: string | null,
    force: boolean,
    install: boolean,
    /** Normal PDF compression, for export; previews compress lightly to compile faster. */
    finalQuality = false,
  ) =>
    invoke<void>("start_build", {
      projectId,
      buildId,
      document,
      engine,
      directory,
      force,
      install,
      finalQuality,
    }),
  cancel: (projectId: string) => invoke<void>("cancel_build", { projectId }),
  pdf: async (projectId: string) =>
    new Uint8Array(await invoke<ArrayBuffer>("read_pdf", { projectId })),
  export: (projectId: string, destination: string) =>
    invoke<void>("export_pdf", { projectId, destination }),
  sync: (args: {
    projectId: string;
    directory: string | null;
    document: string;
    source?: string;
    line?: number;
    page?: number;
    x?: number;
    y?: number;
  }) => invoke<string>("synctex", args),
  onBuild: (handler: (event: BuildEvent) => void) =>
    listen<BuildEvent>("build-event", (e) => handler(e.payload)),
  onSetup: (handler: (event: SetupEvent) => void) =>
    listen<SetupEvent>("setup-event", (e) => handler(e.payload)),
  /** Mac only: what the native title, toolbar and menus should show. */
  setChrome: (chrome: unknown) => invoke<void>("set_chrome", { chrome }),
  /** Mac only: unpacks a ZIP file into a new project folder in `parent`. */
  importZip: (zip: string, parent: string) =>
    invoke<string>("import_zip", { zip, parent }),
  /** When a project's own files last changed; null when its folder is gone. */
  lastModified: (directory: string) =>
    invoke<number | null>("last_modified", { directory }),
  /** Mac only: packs the saved project into a ZIP file and opens the share menu. */
  share: (projectId: string) => invoke<void>("share_project", { projectId, zone: zone() }),
  /** Packs the saved project into a ZIP file at `destination`. */
  saveZip: (projectId: string, destination: string) =>
    invoke<void>("save_zip", { projectId, destination, zone: zone() }),
  /** Mac only: puts a newer version in this one's place. It starts at the next launch. */
  installUpdate: (version: string) => invoke<void>("install_update", { version }),
  cancelUpdate: () => invoke<void>("cancel_update"),
  onUpdate: (handler: (progress: { done: number; total: number }) => void) =>
    listen<{ done: number; total: number }>("update-progress", (e) => handler(e.payload)),
  /** Mac only: quits, and opens the version that was installed. */
  reopenUpdated: () => invoke<void>("reopen_updated"),
  /** Mac only: a toolbar click or menu choice, by name. */
  onChrome: (handler: (action: string) => void) =>
    listen<string>("chrome-action", (e) => handler(e.payload)),
  onFiles: (handler: (event: { projectId: string; paths: string[] }) => void) =>
    listen<{ projectId: string; paths: string[] }>("files-changed", (e) =>
      handler(e.payload),
    ),
};

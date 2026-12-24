import { isTauri } from "@tauri-apps/api/core";

declare global {
  interface Window {
    /** Set by the Mac app before the page loads (src-tauri/src/lib.rs). */
    __LOCALTEX_PLATFORM__?: string;
  }
}
/** The Mac app, whose window has a native toolbar, menus and glass around this page. */
export const mac =
  typeof window !== "undefined" && window.__LOCALTEX_PLATFORM__ === "macos";
/** Whether shortcuts use ⌘ here: the Mac app, or the browser preview on a Mac. */
const appleKeys =
  mac ||
  (typeof navigator !== "undefined" &&
    !isTauri() &&
    /^Mac/.test(navigator.platform));

/** What this system calls its places. */
export const trash = mac ? "Trash" : "Recycle Bin";
export const fileManager = mac ? "Finder" : "Explorer";
/** A folder as people write it: Rust puts \\?\ in front of Windows paths. */
export const plainPath = (path: string) =>
  path.replace(/^\\\\\?\\UNC\\/, "\\\\").replace(/^\\\\\?\\/, "");
export const latexDownload = mac
  ? { name: "MacTeX", url: "https://tug.org/mactex/" }
  : { name: "MiKTeX", url: "https://miktex.org/download" };

const symbols: Record<string, string> = {
  Alt: "⌥",
  Shift: "⇧",
  Ctrl: "⌘",
  Enter: "↩",
  "↵": "↩",
  Tab: "⇥",
};
// Shortcuts that differ by more than their modifier; the editor binds these itself.
const different: Record<string, string> = {
  "Ctrl Y": "⇧⌘Z",
  "Ctrl Shift [ / ]": "⌥⌘[ / ]",
  "Ctrl click": "⌘-click",
};
/** "Ctrl Shift L" as a Mac writes it: "⇧⌘L". Modifiers come first, in Apple's order. */
export function macKeys(text: string): string {
  if (different[text]) return different[text];
  return text
    .split(" / ")
    .map((shortcut) => {
      const parts = shortcut.split(" ");
      const modifiers = ["Alt", "Shift", "Ctrl"].filter((m) => parts.includes(m));
      const rest = parts.filter((part) => !modifiers.includes(part));
      return [...modifiers, ...rest].map((part) => symbols[part] ?? part).join("");
    })
    .join(" / ");
}
/** A shortcut written the way this computer's keyboard labels it. */
export const keys = (text: string) => (appleKeys ? macKeys(text) : text);

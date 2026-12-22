import { useCallback, useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { mac } from "./platform.ts";

export interface Update {
  version: string;
  /** The release's page, with what is new and the download. */
  url: string;
}
const project = "https://github.com/atikulmunna/localTEX";
// The version of each system's download, kept in step with the README. It is a file, and not
// GitHub's API, because that turns away networks where many people share one address. The
// app's content security policy lets this page reach nothing else.
const versions =
  "https://raw.githubusercontent.com/atikulmunna/localTEX/main/docs/versions.json";
const day = 24 * 60 * 60 * 1000;
const hour = 60 * 60 * 1000;

const numbers = (version: string) => /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);
export function newer(version: string, than: string): boolean {
  const [a, b] = [numbers(version), numbers(than)];
  if (!a || !b) return false;
  const at = a.findIndex((n, i) => n !== b[i]);
  return at >= 0 && a[at] > b[at];
}
/** The version on offer for this system, if it is later than `current`. */
export function newerVersion(
  offered: unknown,
  current: string,
  system: "mac" | "windows",
): Update | null {
  const version = (offered as Record<string, unknown> | null)?.[system];
  if (typeof version !== "string" || !newer(version, current)) return null;
  return { version, url: `${project}/releases/tag/v${version}` };
}

const read = <T,>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(`localtex.${key}`) ?? "null");
  } catch {
    return null;
  }
};
/** The project that was open when an update was installed, to open it again; asked once. */
export function projectToReopen(): string | null {
  const saved = read<{ directory: string; at: number }>("reopen");
  write("reopen", null);
  return saved && Math.abs(Date.now() - saved.at) < hour ? saved.directory : null;
}
export const reopenAfterUpdate = (directory: string) =>
  write("reopen", { directory, at: Date.now() });

const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(`localtex.${key}`, JSON.stringify(value));
  } catch {
    // Without storage it only asks again at the next launch.
  }
};

/**
 * Asks GitHub once a day whether there is a newer localTEX, while `enabled`. `onFound`
 * hears of each new version once; `check` asks right away and rejects when it can't.
 */
export function useUpdates(enabled: boolean, onFound: (update: Update) => void) {
  const [current, setCurrent] = useState("");
  const [update, setUpdate] = useState<Update | null>(null);
  const found = useRef(onFound);
  found.current = onFound;
  const check = useCallback(async (announce = false) => {
    const version = await getVersion();
    const response = await fetch(versions, {
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const next = newerVersion(await response.json(), version, mac ? "mac" : "windows");
    const known = read<Update>("update")?.version;
    write("update", next);
    write("updateChecked", Date.now());
    setUpdate(next);
    if (announce && next && next.version !== known) found.current(next);
    return next;
  }, []);
  useEffect(() => {
    if (isTauri()) void getVersion().then(setCurrent);
  }, []);
  useEffect(() => {
    if (!enabled || !current) return setUpdate(null);
    // What was found before shows at once, unless it has been installed since.
    const known = read<Update>("update");
    if (known && newer(known.version, current)) setUpdate(known);
    const ask = () => {
      const last = read<number>("updateChecked") ?? 0;
      // Offline is no news; it asks again within the hour.
      if (Math.abs(Date.now() - last) > day) void check(true).catch(() => {});
    };
    ask();
    const timer = setInterval(ask, hour);
    return () => clearInterval(timer);
  }, [enabled, current, check]);
  return { current, update, check };
}

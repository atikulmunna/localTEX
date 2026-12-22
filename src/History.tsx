import { Fragment, memo, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Bookmark, Loader2, RotateCcw } from "lucide-react";
import { api } from "./api";
import { diffText, plainText, type DiffRow } from "./diff";
import { FileGlyph } from "./FileTree";
import { colorLine } from "./latex";
import type { Version } from "./types";

const rowLimit = 1500;
const clock = (time: number) =>
  new Date(time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function day(time: number, now = new Date()) {
  const date = new Date(time);
  const days = Math.round(
    (new Date(now).setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / 86_400_000,
  );
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return date.toLocaleDateString("en", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}
const filename = (path: string) => path.split("/").at(-1)!;
/** "main.tex, refs.bib and 3 more" */
function summary(paths: string[]) {
  const shown = paths.slice(0, paths.length === 3 ? 3 : 2).map(filename).join(", ");
  const more = paths.length - (paths.length === 3 ? 3 : 2);
  return more > 0 ? `${shown} and ${more} more` : shown;
}

type Line = Exclude<DiffRow, { kind: "gap" }>;
/** One line of a file, in the editor's colours, with the words that changed marked. */
const Row = memo(function Row({ row }: { row: Line }) {
  const colors = colorLine(row.parts.map((part) => part.text).join(""));
  let piece = 0;
  let used = 0;
  // Where the colours and the changes don't line up, the text is split at both.
  const content = row.parts.map((part, i) => {
    const spans = [];
    for (let at = 0; at < part.text.length; ) {
      const { text, color } = colors[piece];
      const length = Math.min(text.length - used, part.text.length - at);
      const shown = part.text.slice(at, at + length);
      spans.push(
        color ? (
          <span className={color} key={at}>
            {shown}
          </span>
        ) : (
          shown
        ),
      );
      at += length;
      used += length;
      if (used === text.length) [piece, used] = [piece + 1, 0];
    }
    return part.changed ? <mark key={i}>{spans}</mark> : <Fragment key={i}>{spans}</Fragment>;
  });
  return (
    <div className={`diff-row ${row.kind}`}>
      <span className="diff-line">{row.line}</span>
      <span className="diff-sign">
        {row.kind === "added" ? "+" : row.kind === "removed" ? "−" : ""}
      </span>
      <span className="diff-text">{content}</span>
    </div>
  );
});
/** The file being edited first, then the other sources, then everything else. */
const rank = (path: string, active: string) =>
  path === active ? 0 : /\.(tex|bib)$/i.test(path) ? 1 : 2;

/**
 * The project's earlier versions: what changed in each, and a way back to it. It takes the
 * place of the sidebar and the editor, and is laid out like them.
 */
export function HistoryView({
  projectId,
  active,
  sidebar,
  save,
  onRestored,
  onClose,
}: {
  projectId: string;
  /** The file being edited; shown first where it changed. */
  active: string;
  sidebar: boolean;
  /** Saves unsaved edits, so the newest version is what the editor shows. */
  save: () => Promise<void>;
  onRestored: (files: string[], from: string) => void;
  onClose: () => void;
}) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [selected, setSelected] = useState(0);
  const [path, setPath] = useState("");
  const [against, setAgainst] = useState<"before" | "now">("before");
  const [rows, setRows] = useState<DiffRow[] | null>(null);
  const [all, setAll] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);

  async function load(select?: number) {
    const found = await api.listVersions(projectId);
    setVersions(found);
    setSelected((time) => select ?? (time || (found[0]?.time ?? 0)));
  }
  const focusSelected = () =>
    list.current?.querySelector<HTMLElement>("[aria-current=true]")?.focus();
  // The list takes the keyboard first, so the arrow keys work at once.
  useEffect(() => list.current?.focus(), []);
  useEffect(() => {
    if (versions && document.activeElement === list.current) focusSelected();
  }, [versions]);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      close.current();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  useEffect(() => {
    void (async () => {
      try {
        await save();
        await api.recordVersion(projectId, null, false);
      } catch (e) {
        // Earlier versions can still be looked at.
        setError(String(e instanceof Error ? e.message : e));
      }
      await load().catch((e) => {
        setError(String(e));
        setVersions([]);
      });
    })();
    // Runs once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const index = versions?.findIndex((v) => v.time === selected) ?? -1;
  const version = versions?.[index];
  const newest = index === 0;
  // Nothing came before the first version, so it is shown as it is.
  const first = versions !== null && index === versions.length - 1;
  const compare = newest ? "before" : against;
  // Files to choose from: what this version changed, or what has changed since.
  const files = useMemo(() => {
    if (!versions || !version) return [];
    const paths =
      compare === "before"
        ? Object.keys(version.changes)
        : [...new Set(versions.slice(0, index).flatMap((v) => Object.keys(v.changes)))].sort();
    return paths.sort((a, b) => rank(a, active) - rank(b, active));
  }, [versions, version, index, compare, active]);
  const file = files.includes(path) ? path : (files[0] ?? "");

  useEffect(() => setName(version?.name ?? ""), [version]);
  useEffect(() => {
    setRows(null);
    setAll(false);
    if (!versions || !version || !file) return;
    let live = true;
    const text = (of: Version) => api.readVersion(projectId, of.time, file);
    const show = async () => {
      if (compare === "now") return diffText(await text(version), await text(versions[0]));
      if (first) return plainText((await text(version)) ?? "");
      return diffText(await text(versions[index + 1]), await text(version));
    };
    void show()
      .then((found) => live && setRows(found))
      .catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [projectId, versions, version, index, first, file, compare]);

  async function restore(only?: string) {
    if (!version) return;
    setBusy(true);
    setError("");
    try {
      onRestored(
        await api.restoreVersion(projectId, version.time, only ?? null),
        version.name
          ? `“${version.name}”`
          : `${day(version.time).replace(/^(To|Yester)day$/, (d) => d.toLowerCase())}, ${clock(version.time)}`,
      );
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }
  const discard = useRef(false);
  async function rename() {
    if (discard.current || !version || name.trim() === (version.name ?? "")) return;
    try {
      await api.nameVersion(projectId, version.time, name.trim() || null);
      await load(version.time);
    } catch (e) {
      setError(String(e));
    }
  }
  /** Up and Down move through the list, as in a mailbox. */
  function move(event: React.KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const next = step && versions?.[index + step];
    if (!next) return;
    event.preventDefault();
    setSelected(next.time);
    requestAnimationFrame(focusSelected);
  }
  const shown = all ? rows : rows?.slice(0, rowLimit);
  const count = version ? Object.keys(version.changes).length : 0;
  return (
    <section className="history" aria-label="Version history">
      {sidebar && (
        <aside className="sidebar">
          <button className="history-back" onClick={onClose}>
            <ArrowLeft size={15} />
            <span>Back to editor</span>
            <kbd>esc</kbd>
          </button>
          <div
            className="sidebar-content history-list"
            ref={list}
            tabIndex={-1}
            onKeyDown={move}
          >
            {!versions && (
              <p className="history-note">
                <Loader2 size={15} className="spin" /> Loading versions…
              </p>
            )}
            {versions?.map((v, i) => {
              const changed = Object.keys(v.changes);
              return (
                <div key={v.time}>
                  {(!i || day(versions[i - 1].time) !== day(v.time)) && (
                    <h3>{day(v.time)}</h3>
                  )}
                  <button
                    className="history-version"
                    aria-current={v.time === selected}
                    tabIndex={v.time === selected ? 0 : -1}
                    onClick={() => setSelected(v.time)}
                  >
                    <span className="history-when">
                      <span>{v.name ?? clock(v.time)}</span>
                      {!i ? <em>Now</em> : v.name && <em>{clock(v.time)}</em>}
                    </span>
                    <small>
                      {v.restored ? "Restored " : ""}
                      {i === versions.length - 1 && changed.length > 2
                        ? `First version, ${changed.length} files`
                        : summary(changed)}
                    </small>
                  </button>
                </div>
              );
            })}
          </div>
          <footer>
            Text files only, kept in the project folder. A restore can be undone: the files as
            they were become a version too.
          </footer>
        </aside>
      )}
      <div className="history-detail">
        {error && (
          <p className="history-error" role="alert">
            {error}
          </p>
        )}
        {versions?.length === 0 && (
          <p className="history-note">There are no versions of this project yet.</p>
        )}
        {version && (
          <>
            <header>
              <div className="history-title">
                <h1>
                  {day(version.time)}, {clock(version.time)}
                </h1>
                <p>
                  {newest
                    ? "The project as it is now"
                    : first
                      ? "The first version of this project"
                      : `${count} ${count === 1 ? "file" : "files"} changed`}
                </p>
              </div>
              {!newest && (
                <div className="history-actions">
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={() => void restore()}
                  >
                    Restore all files
                  </button>
                  <button
                    className="button primary"
                    disabled={busy || !version.files.includes(file)}
                    onClick={() => void restore(file)}
                  >
                    <RotateCcw size={14} /> Restore {file ? filename(file) : "file"}
                  </button>
                </div>
              )}
              <label className="search-field history-name">
                <Bookmark size={14} />
                <input
                  aria-label="Version name"
                  placeholder="Name this version"
                  value={name}
                  maxLength={80}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={() => void rename()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key !== "Escape") return;
                    // Leaves the field without keeping what was typed, and not the page.
                    e.preventDefault();
                    setName(version.name ?? "");
                    discard.current = true;
                    e.currentTarget.blur();
                    discard.current = false;
                    focusSelected();
                  }}
                />
              </label>
              {!newest && (
                <div className="segmented" role="group" aria-label="Show changes">
                  {(
                    [
                      ["before", first ? "This version" : "In this version"],
                      ["now", "Since then"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      className={against === id ? "active" : ""}
                      aria-pressed={against === id}
                      onClick={() => setAgainst(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </header>
            {files.length > 0 && (
              <div className="editor-tabs">
                <div className="tab-strip" role="group" aria-label="Changed files">
                  {files.map((f) => (
                    <div className={`editor-tab ${f === file ? "active" : ""}`} key={f} title={f}>
                      <button
                        aria-label={filename(f)}
                        aria-pressed={f === file}
                        onClick={() => setPath(f)}
                      >
                        <FileGlyph path={f} />
                        {filename(f)}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div
              className="history-diff"
              tabIndex={0}
              aria-label={first && compare === "before" ? file : `Changes in ${file}`}
            >
              {!file || rows?.length === 0 ? (
                <p className="history-note">
                  {compare === "now" ? "Nothing has changed since then." : "No changes."}
                </p>
              ) : (
                shown?.map((row, i) =>
                  row.kind === "gap" ? (
                    <div className="diff-gap" key={i}>
                      {row.lines} unchanged lines
                    </div>
                  ) : (
                    <Row row={row} key={i} />
                  ),
                )
              )}
              {rows && !all && rows.length > rowLimit && (
                <button className="text-button" onClick={() => setAll(true)}>
                  Show {(rows.length - rowLimit).toLocaleString()} more lines
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

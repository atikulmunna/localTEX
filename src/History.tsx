import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, RotateCcw } from "lucide-react";
import { api } from "./api";
import { diffText, type DiffRow } from "./diff";
import { Modal } from "./Modal";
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

/** The project's earlier versions: what changed in each, and a way back to it. */
export function HistoryDialog({
  projectId,
  active,
  save,
  onRestored,
  onClose,
}: {
  projectId: string;
  /** The file being edited; shown first where it changed. */
  active: string;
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
    // Runs once, when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const index = versions?.findIndex((v) => v.time === selected) ?? -1;
  const version = versions?.[index];
  const newest = index === 0;
  const compare = newest ? "before" : against;
  // Files to choose from: what this version changed, or what has changed since.
  const files = useMemo(() => {
    if (!versions || !version) return [];
    if (compare === "before") return Object.keys(version.changes);
    const since = new Set(versions.slice(0, index).flatMap((v) => Object.keys(v.changes)));
    return [...since].sort();
  }, [versions, version, index, compare]);
  const file = files.includes(path) ? path : files.includes(active) ? active : (files[0] ?? "");

  useEffect(() => setName(version?.name ?? ""), [version]);
  useEffect(() => {
    setRows(null);
    setAll(false);
    if (!versions || !version || !file) return;
    let live = true;
    const text = async (of: Version | undefined) =>
      (of && (await api.readVersion(projectId, of.time, file))) ?? "";
    void Promise.all(
      compare === "before"
        ? [text(versions[index + 1]), text(version)]
        : [text(version), text(versions[0])],
    )
      .then(([before, after]) => live && setRows(diffText(before, after)))
      .catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [projectId, versions, version, index, file, compare]);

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
  async function rename() {
    if (!version || name.trim() === (version.name ?? "")) return;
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
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>("[aria-current=true]")?.focus(),
    );
  }
  const shown = all ? rows : rows?.slice(0, rowLimit);
  return (
    <Modal title="Version history" onClose={onClose} className="history-modal">
      {error && (
        <p className="history-error" role="alert">
          {error}
        </p>
      )}
      <div className="history">
        <div className="history-list" ref={list} onKeyDown={move}>
          {!versions && (
            <p className="history-note">
              <Loader2 size={15} className="spin" /> Loading versions…
            </p>
          )}
          {versions?.map((v, i) => {
            const changed = Object.keys(v.changes);
            const first = i === versions.length - 1;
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
                    {clock(v.time)}
                    {!i && <em>Now</em>}
                  </span>
                  {v.name && <strong>{v.name}</strong>}
                  <small>
                    {v.restored ? "Restored " : ""}
                    {first && changed.length > 2
                      ? `First version, ${changed.length} files`
                      : summary(changed)}
                  </small>
                </button>
              </div>
            );
          })}
        </div>
        <div className="history-detail">
          {version && (
            <>
              <div className="history-bar">
                <input
                  aria-label="Version name"
                  placeholder="Name this version, such as “Sent to supervisor”"
                  value={name}
                  maxLength={80}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={() => void rename()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                />
                {!newest && (
                  <div className="history-against" role="group" aria-label="Show changes">
                    <button
                      aria-pressed={against === "before"}
                      onClick={() => setAgainst("before")}
                    >
                      In this version
                    </button>
                    <button
                      aria-pressed={against === "now"}
                      onClick={() => setAgainst("now")}
                    >
                      Since then
                    </button>
                  </div>
                )}
              </div>
              {files.length > 0 && (
                <div className="history-files" role="group" aria-label="Changed files">
                  {files.map((f) => (
                    <button
                      key={f}
                      aria-pressed={f === file}
                      title={f}
                      onClick={() => setPath(f)}
                    >
                      {filename(f)}
                    </button>
                  ))}
                </div>
              )}
              <div className="history-diff" tabIndex={0} aria-label={`Changes in ${file}`}>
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
                      <div className={`diff-row ${row.kind}`} key={i}>
                        <span className="diff-line">{row.line}</span>
                        <span className="diff-sign">
                          {row.kind === "added" ? "+" : row.kind === "removed" ? "−" : ""}
                        </span>
                        <span className="diff-text">
                          {row.parts.map((part, j) =>
                            part.changed ? <mark key={j}>{part.text}</mark> : part.text,
                          )}
                        </span>
                      </div>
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
      </div>
      <div className="history-footer">
        <p>
          Text files only, kept in the project folder on this computer. Restoring keeps the
          files as they are now as a version too.
        </p>
        <button
          className="button secondary"
          disabled={!version || newest || busy}
          onClick={() => void restore()}
        >
          Restore all files
        </button>
        <button
          className="button primary"
          disabled={!version || newest || busy || !version.files.includes(file)}
          onClick={() => void restore(file)}
        >
          <RotateCcw size={15} /> Restore {file ? filename(file) : "file"}
        </button>
      </div>
    </Modal>
  );
}

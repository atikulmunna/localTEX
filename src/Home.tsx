import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpCircle,
  FileArchive,
  FileText,
  Files,
  FolderOpen,
  FolderSearch,
  Plus,
  Search,
  X,
} from "lucide-react";
import { api } from "./api";
import { fileManager, plainPath } from "./platform";
import { timeAgo } from "./time";
import type { Update } from "./updates";

type Column = "title" | "opened" | "modified";
interface Row {
  path: string;
  title: string;
  folder: string;
  opened?: number;
  /** Unset while it is being read, null when the folder is gone. */
  modified?: number | null;
}
interface Props {
  /** Every project opened before, by folder, the latest first. */
  recent: string[];
  opened: Record<string, number>;
  onOpen: (path: string) => void;
  onNew: () => void;
  onImport: () => void;
  onOpenFolder: () => void;
  onReveal: (path: string) => void;
  onRemove: (path: string) => void;
  onHelp: () => void;
  /** A newer localTEX, if there is one. */
  update: Update | null;
  onUpdate: () => void;
}
const columns: { id: Column; label: string }[] = [
  { id: "title", label: "Title" },
  { id: "opened", label: "Last opened" },
  { id: "modified", label: "Last modified" },
];

function Time({ value }: { value?: number | null }) {
  if (!value) return <>—</>;
  return <time title={new Date(value).toLocaleString()}>{timeAgo(value)}</time>;
}

/** The project list: everything opened before, to search, sort and open again. */
export function Home({
  recent,
  opened,
  onOpen,
  onNew,
  onImport,
  onOpenFolder,
  onReveal,
  onRemove,
  onHelp,
  update,
  onUpdate,
}: Props) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ by: Column; down: boolean }>({
    by: "opened",
    down: true,
  });
  const [modified, setModified] = useState<Record<string, number | null>>({});
  useEffect(() => {
    let current = true;
    // One request each, so a folder on a slow or missing drive holds up only its own row.
    for (const path of recent)
      void api
        .lastModified(path)
        .catch(() => null)
        .then((time) => current && setModified((all) => ({ ...all, [path]: time })));
    return () => {
      current = false;
    };
  }, [recent]);

  const rows = useMemo(() => {
    const words = query.trim().toLowerCase();
    const list: Row[] = recent
      .map((path) => {
        const plain = plainPath(path);
        const title = plain.split(/[\\/]/).filter(Boolean).at(-1) ?? plain;
        return {
          path,
          title,
          folder: plain.slice(0, plain.length - title.length - 1),
          opened: opened[path],
          modified: modified[path],
        };
      })
      .filter((row) => plainPath(row.path).toLowerCase().includes(words));
    // `recent` is already in the order of opening, which also places projects from before
    // the time was recorded.
    if (sort.by === "title")
      list.sort((a, b) => b.title.localeCompare(a.title, undefined, { numeric: true }));
    if (sort.by === "modified")
      list.sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0));
    return sort.down ? list : list.reverse();
  }, [recent, opened, modified, query, sort]);

  return (
    <main className="home">
      <aside className="sidebar home-sidebar">
        <button className="button primary" onClick={onNew}>
          <Plus size={16} /> New project
        </button>
        <button className="home-action" onClick={onImport}>
          <FileArchive size={16} /> Import ZIP
        </button>
        <button className="home-action" onClick={onOpenFolder}>
          <FolderOpen size={16} /> Open folder
        </button>
        <div className="home-current" aria-current="page">
          <Files size={16} />
          <span>All projects</span>
          <small>{recent.length}</small>
        </div>
        <footer>
          {update && (
            <button className="home-update" onClick={onUpdate}>
              <ArrowUpCircle size={15} /> localTEX {update.version} is out
            </button>
          )}
          <button className="text-button" onClick={onHelp}>
            Keyboard shortcuts
          </button>
        </footer>
      </aside>
      {recent.length === 0 ? (
        <div className="home-empty">
          <h1>
            Big ideas. <em>Your own space.</em>
          </h1>
          <p>
            Projects you create, import or open are kept here, so you can pick up where
            you left off.
          </p>
          <div>
            <button className="button primary large" onClick={onNew}>
              <Plus size={18} /> New project
            </button>
            <button className="button secondary large" onClick={onImport}>
              <FileArchive size={18} /> Import ZIP
            </button>
          </div>
          <small>You can also drop a ZIP file or a project folder here.</small>
        </div>
      ) : (
        <section className="home-projects">
          <header>
            <h1>All projects</h1>
            <label className="search-field">
              <Search size={15} />
              <input
                aria-label="Search projects"
                placeholder="Search projects"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          </header>
          <table>
            <thead>
              <tr>
                {columns.map(({ id, label }) => (
                  <th
                    key={id}
                    className={id}
                    aria-sort={
                      sort.by !== id ? "none" : sort.down ? "descending" : "ascending"
                    }
                  >
                    <button
                      onClick={() =>
                        setSort((s) => ({
                          by: id,
                          // Names start at A, dates at the latest.
                          down: s.by === id ? !s.down : id !== "title",
                        }))
                      }
                    >
                      {label}
                      {sort.by === id &&
                        (sort.down ? <ArrowDown size={13} /> : <ArrowUp size={13} />)}
                    </button>
                  </th>
                ))}
                <th className="actions">
                  <span>Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const gone = row.modified === null;
                return (
                  <tr
                    key={row.path}
                    className={gone ? "gone" : ""}
                    onClick={() => !gone && onOpen(row.path)}
                  >
                    <td className="title">
                      {/* The row opens on a click; the button does so from the keyboard. */}
                      <button disabled={gone} title={plainPath(row.path)}>
                        <FileText size={17} />
                        <span>
                          <strong>{row.title}</strong>
                          <small>{gone ? "This folder was moved or deleted" : row.folder}</small>
                        </span>
                      </button>
                    </td>
                    <td>
                      <Time value={row.opened} />
                    </td>
                    <td>
                      <Time value={row.modified} />
                    </td>
                    <td className="actions" onClick={(e) => e.stopPropagation()}>
                      {!gone && (
                        <button
                          className="icon-button"
                          aria-label={`Show ${row.title} in ${fileManager}`}
                          title={`Show in ${fileManager}`}
                          onClick={() => onReveal(row.path)}
                        >
                          <FolderSearch size={15} />
                        </button>
                      )}
                      <button
                        className="icon-button"
                        aria-label={`Remove ${row.title} from this list`}
                        title="Remove from this list. The files stay where they are."
                        onClick={() => onRemove(row.path)}
                      >
                        <X size={15} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <p className="home-none">No project matches “{query.trim()}”.</p>}
        </section>
      )}
    </main>
  );
}

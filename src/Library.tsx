import { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import {
  Archive,
  ArrowLeft,
  FolderOpen,
  FileAudio,
  FileImage,
  FileVideo,
  FileText,
  HardDrive,
  Import,
  LibraryBig,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Download,
  History,
  PackageOpen,
} from "lucide-react";
import "./library.css";
import { Universal, modes, type Timing } from "./Universal";

type Asset = {
  id: string;
  name: string;
  hash: string;
  size: number;
  added: number;
  projects: string[];
};
type Data = {
  timing: Timing;
  migration: {
    checked: string[];
    missing: number;
    records: {
      id: number;
      editor: string;
      kind: string;
      title: string;
      added: number;
      hash: string;
    }[];
  };
  id: string;
  root: string;
  bytes: number;
  count: number;
  free: number;
  projects: { id: string; name: string }[];
  assets: Asset[];
};
type Progress = { name: string; done: number; total: number };
type Reply = {
  data?: Data | null;
  project?: string;
  message?: string;
  errors?: string[];
  bad?: string[];
};
function count(n: number, noun: string) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}
function size(bytes: number) {
  const unit = Math.min(4, Math.floor(Math.log2(Math.max(1, bytes)) / 10));
  return `${(bytes / 1024 ** unit).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${["B", "KiB", "MiB", "GiB", "TiB"][unit]}`;
}
function kind(name: string) {
  if (/\.(wav|mp3|ogg|flac|aac|m4a|opus)$/i.test(name)) return FileAudio;
  if (/\.(mp4|mov|webm|mkv|avi)$/i.test(name)) return FileVideo;
  if (/\.(png|jpe?g|webp|svg|gif|tiff?|exr)$/i.test(name)) return FileImage;
  return FileText;
}
export function Library({
  waiting,
  active,
  help,
  backup,
  setBackup,
  busy,
  setBusy,
}: {
  active: boolean;
  waiting: boolean;
  help: React.ReactNode;
  backup: boolean;
  setBackup: (value: boolean) => void;
  busy: boolean;
  setBusy: (v: string | null) => void;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [project, setProject] = useState("");
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [bad, setBad] = useState<string[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [limit, setLimit] = useState(50);
  const [editor, setEditor] = useState("");
  const [historyLimit, setHistoryLimit] = useState(15);
  const [view, show] = useState<"Projects" | "Assets" | "History">("Projects");
  const [part, choose] = useState<"Files" | "Timing" | "History">("Files");
  const [creating, create] = useState(false);
  const [storage, inspect] = useState(false);
  const [filter, filterBy] = useState("");
  const [searchProjects, findProject] = useState("");
  const [recent, remember] = useState(
    () => localStorage.getItem("recentProjects")?.split(",") ?? [],
  );
  const requested = useRef(false);
  function openProject(id: string) {
    setProject(id);
    show("Projects");
    choose("Files");
    setQuery("");
    setLimit(50);
    create(false);
    if (id) {
      const ids = [id, ...recent.filter((p) => p !== id)].slice(0, 40);
      remember(ids);
      try {
        localStorage.setItem("recentProjects", ids.join(","));
      } catch {
        /* Optional history. */
      }
    }
  }
  async function run(action: string, params: Record<string, unknown> = {}) {
    setBusy("library");
    setMessage("");
    setErrors([]);
    const channel = new Channel<Progress>();
    channel.onmessage = setProgress;
    try {
      const reply = await invoke<Reply | null>("storage", {
        workspace: data?.id ?? null,
        action: { action, ...params },
        progress: channel,
      });
      if (!reply) return;
      if (reply.data === undefined) {
        setMessage(reply.message ?? "");
        return;
      }
      if (reply.data?.id !== data?.id) {
        show("Projects");
        filterBy("");
        findProject("");
        create(false);
        setProject("");
        setQuery("");
        setName("");
        setBad([]);
        setLimit(50);
      }
      setData(reply.data);
      if (reply.project) {
        openProject(reply.project);
        setName("");
        setQuery("");
      }
      if (action === "forkTiming") choose("Timing");
      if (action === "restore") setBackup(false);
      if (reply.bad) {
        setBad(reply.bad);
        if (reply.bad.length) {
          show("Assets");
          filterBy("");
          inspect(false);
          setQuery("");
          setProject("");
          setLimit(50);
        }
        setMessage(
          reply.bad.length
            ? `${count(reply.bad.length, "missing or damaged file")}. See marked assets.`
            : `Library verified · ${count(reply.data?.count ?? 0, "unique file")} checked.`,
        );
      } else setMessage(reply.message ?? "");
      setErrors(reply.errors ?? []);
    } catch (e) {
      setErrors([String(e)]);
    } finally {
      channel.onmessage = () => {};
      setProgress(null);
      setBusy(null);
    }
  }
  useEffect(() => {
    if (!active) {
      requested.current = false;
      return;
    }
    if (busy || requested.current) return;
    requested.current = true;
    void run("list");
  }, [active, busy]);
  useEffect(() => {
    if (!active || busy) return;
    const refresh = () => void run("list");
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [active, busy, data]);
  const selected = data?.projects.find((p) => p.id === project);
  const filesFor = selected?.id ?? filter;
  const filesVisible = selected ? part === "Files" : view === "Assets";
  const counts = new Map<string, number>();
  for (const a of data?.assets ?? [])
    for (const id of a.projects) counts.set(id, (counts.get(id) ?? 0) + 1);
  const projects =
    data?.projects
      .filter((p) =>
        p.name.toLowerCase().includes(searchProjects.trim().toLowerCase()),
      )
      .sort(
        (a, b) =>
          (recent.indexOf(a.id) === -1 ? Infinity : recent.indexOf(a.id)) -
          (recent.indexOf(b.id) === -1 ? Infinity : recent.indexOf(b.id)),
      ) ?? [];
  function timingLabel(id: string) {
    const rev = data?.timing.history.find((h) => h.project === id);
    return rev
      ? `${modes[rev.plan.mode]} · ${rev.approved ? "Approved" : "Draft"} · r${rev.revision}`
      : "";
  }
  const history =
    data?.migration.records.filter((r) => !editor || editor === r.editor) ?? [];
  const damagedHashes = new Set(bad);
  const matches =
    data?.assets.filter(
      (a) =>
        (!filesFor || a.projects.includes(filesFor)) &&
        a.name.toLowerCase().includes(query.trim().toLowerCase()),
    ) ?? [];
  if (damagedHashes.size) {
    matches.sort(
      (a, b) =>
        Number(damagedHashes.has(b.hash)) - Number(damagedHashes.has(a.hash)),
    );
  }
  return (
    <main className="wrap library" hidden={!active}>
      <div className="row page-head">
        <div className="row">
          <h1>Library</h1>
          {help}
        </div>
        <div className="row tools">
          <button
            disabled={busy}
            aria-label="Refresh library"
            title="Refresh library"
            onClick={() => run("list")}
          >
            <RefreshCw size={16} />
          </button>
          {data && (
            <button
              aria-expanded={storage}
              aria-label="Storage details"
              title="Storage details"
              onClick={() => {
                inspect(!storage);
                setBackup(false);
              }}
            >
              <HardDrive size={17} />
            </button>
          )}
          <button
            aria-expanded={backup}
            onClick={() => {
              setBackup(!backup);
              inspect(false);
            }}
          >
            <Archive size={16} />
            Backup & recovery
          </button>
        </div>
      </div>
      {!data && !errors.length && busy && (
        <p role="status">
          {waiting
            ? "Library will refresh when the current task finishes."
            : "Opening library…"}
        </p>
      )}
      {data && data.free < 1024 ** 3 && (
        <p className="notice">Low disk space · {size(data.free)} free</p>
      )}
      {data && storage && !backup && (
        <section>
          <div className="row">
            <div>
              <small>Local library</small>
              <strong>{data.root}</strong>
            </div>
          </div>
          <div className="stats">
            <span>
              <LibraryBig />
              {count(data.assets.length, "asset")}
            </span>
            <span>
              <Archive />
              {size(data.bytes)} including history
            </span>
            <span>
              <HardDrive />
              {size(data.free)} free
            </span>
            <button disabled={busy} onClick={() => run("verify")}>
              <ShieldCheck size={17} />
              Verify library
            </button>
          </div>
        </section>
      )}
      {(backup || (!data && errors.length > 0)) && (
        <section>
          <h2>Backup and recovery</h2>
          <p>
            Shared library only. Refresh first. External media, models and
            editor databases are excluded.
          </p>
          <div className="row tools">
            <button disabled={busy || !data} onClick={() => run("backup")}>
              <Archive size={16} />
              Create backup
            </button>
            <button disabled={busy} onClick={() => run("checkBackup")}>
              <ShieldCheck size={16} />
              Verify backup
            </button>
            <button disabled={busy} onClick={() => run("restore")}>
              <History size={16} />
              Restore backup…
            </button>
          </div>
        </section>
      )}
      {data && (
        <>
          {selected ? (
            <div className="project-heading">
              <button className="text-action" onClick={() => openProject("")}>
                <ArrowLeft size={16} />
                Projects
              </button>
              <h2>{selected.name}</h2>
              <small>{timingLabel(selected.id)}</small>
              <div className="switcher" role="group" aria-label="Project views">
                {(["Files", "Timing", "History"] as const).map((v) => (
                  <button
                    key={v}
                    aria-pressed={part === v}
                    onClick={() => choose(v)}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="switcher" role="group" aria-label="Library views">
              {(["Projects", "Assets", "History"] as const).map((v) => (
                <button
                  key={v}
                  aria-pressed={v === view}
                  onClick={() => show(v)}
                >
                  {v}
                </button>
              ))}
            </div>
          )}
          {data.migration.missing > 0 && (
            <p className="notice">
              {count(data.migration.missing, "external Film reference")} ·
              Import a Film pack in Library → History.
            </p>
          )}
        </>
      )}
      {data && !selected && view === "History" && (
        <section className="history">
          <h2>Editor history · {data.migration.records.length}</h2>
          <p>
            {data.migration.checked.length
              ? `Imported from ${data.migration.checked.join(" and ")}. Originals stay in the editors.`
              : "No editor database imported yet. Save a project and refresh."}
          </p>
          <div className="row filters">
            <select
              aria-label="Filter editor history"
              value={editor}
              onChange={(e) => {
                setEditor(e.target.value);
                setHistoryLimit(15);
              }}
            >
              <option value="">All editors</option>
              <option>Film</option>
              <option>Sound</option>
            </select>
            <button disabled={busy} onClick={() => run("migrate")}>
              <RefreshCw size={16} />
              Recheck sources
            </button>
            <button disabled={busy} onClick={() => run("filmPack")}>
              <PackageOpen size={16} />
              Import Film pack
            </button>
          </div>
          {history.slice(0, historyLimit).map((r) => (
            <div className="row record" key={r.id}>
              <div>
                <strong>{r.title}</strong>
                <small>
                  {r.editor} · {r.kind} · Imported{" "}
                  {new Date(r.added * 1000).toLocaleString()}
                </small>
              </div>
              {damagedHashes.has(r.hash) ? (
                <span role="alert">Damaged record</span>
              ) : (
                <button
                  disabled={busy}
                  aria-label={`Export ${r.title}`}
                  onClick={() => run("exportRecord", { id: r.id })}
                >
                  <Download size={16} />
                  {r.kind === "pack" ? "Export pack" : "Export JSON"}
                </button>
              )}
            </div>
          ))}
          {history.length > historyLimit && (
            <button onClick={() => setHistoryLimit(historyLimit + 15)}>
              Show older records
            </button>
          )}
        </section>
      )}
      {progress && (
        <section role="status">
          {progress.name}
          {progress.total > 0 &&
            ` · ${size(progress.done)} / ${size(progress.total)}`}
          <progress
            aria-label={progress.name}
            max={progress.total || 1}
            value={progress.total ? progress.done : undefined}
          />
        </section>
      )}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {errors.length > 0 && (
        <div role="alert">
          {errors.map((e, i) => (
            <div key={i}>{e}</div>
          ))}
        </div>
      )}
      {data && (
        <>
          {!selected && view === "Projects" && (
            <>
              <search className="row filters">
                <label>
                  <Search size={18} />
                  <input
                    type="search"
                    name="projects"
                    aria-label="Search projects"
                    placeholder="Search projects"
                    value={searchProjects}
                    onChange={(e) => findProject(e.target.value)}
                  />
                </label>
                <button
                  className="primary"
                  disabled={busy}
                  aria-expanded={creating}
                  onClick={() => create(!creating)}
                >
                  <Plus size={16} />
                  New project
                </button>
              </search>
              {creating && (
                <form
                  className="filters"
                  aria-label="Create a universal project"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run("project", { name });
                  }}
                >
                  <input
                    autoFocus
                    name="project"
                    aria-label="New project name"
                    required
                    maxLength={120}
                    placeholder="New project name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={busy}
                  />
                  <button disabled={busy || !name.trim()}>
                    <Plus size={16} />
                    Create project
                  </button>
                  <button type="button" onClick={() => create(false)}>
                    Cancel
                  </button>
                </form>
              )}
              <div className="project-grid">
                {projects.map((p) => (
                  <button
                    className="project-card"
                    key={p.id}
                    onClick={() => openProject(p.id)}
                  >
                    <span className="cover" aria-hidden="true">
                      <FolderOpen size={30} />
                    </span>
                    <span>
                      {p.name}
                      <small>{count(counts.get(p.id) ?? 0, "file")}</small>
                      <small>{timingLabel(p.id)}</small>
                    </span>
                  </button>
                ))}
              </div>
              {!projects.length && (
                <p>
                  {searchProjects
                    ? "No matching projects."
                    : "Create a project or refresh after saving in Film."}
                </p>
              )}
            </>
          )}
          {filesVisible && (
            <search className="row filters">
              <label>
                <Search size={18} />
                <input
                  type="search"
                  name="assets"
                  aria-label="Search assets"
                  placeholder="Search by filename"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setLimit(50);
                  }}
                />
              </label>
              {!selected && (
                <select
                  aria-label="Project filter"
                  value={filter}
                  onChange={(e) => {
                    filterBy(e.target.value);
                    setLimit(50);
                  }}
                >
                  <option value="">All assets</option>
                  {data.projects.map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                className="primary"
                disabled={busy}
                onClick={() => run("import", { project: filesFor || null })}
              >
                <Import size={17} />
                Import files
              </button>
            </search>
          )}
          {selected && (
            <div hidden={part === "Files"}>
              <Universal
                historyOnly={part === "History"}
                key={`${selected.id}:${data.timing.history.find((h) => h.project === selected.id)?.revision ?? 0}`}
                project={selected}
                timing={data.timing}
                busy={busy}
                run={run}
              />
            </div>
          )}
          {filesVisible && !matches.length && (
            <section>
              <h2>{query ? "No matching files" : "No assets yet"}</h2>
              <p>
                {query
                  ? "Try another filename."
                  : selected
                    ? "Import files or select All assets and assign existing files to this project."
                    : "Import audio, video, images or other project files to get started."}
              </p>
            </section>
          )}
          {filesVisible &&
            matches.slice(0, limit).map((a) => {
              const Icon = kind(a.name);
              const damaged = damagedHashes.has(a.hash);
              return (
                <article key={a.id}>
                  <div className="row">
                    <div className="asset-name">
                      <Icon />
                      <div>
                        <strong>{a.name}</strong>
                        <small>
                          {size(a.size)} ·{" "}
                          {new Date(a.added * 1000).toLocaleString()} ·{" "}
                          {count(a.projects.length, "project")}
                        </small>
                      </div>
                    </div>
                    <button
                      disabled={busy || damaged}
                      aria-label={`Export copy of ${a.name}`}
                      onClick={() => run("export", { asset: a.id })}
                    >
                      <Download size={16} />
                      Export copy
                    </button>
                  </div>
                  {damaged && (
                    <p role="alert">
                      Missing or damaged content. Restore the original bytes and
                      verify again.
                    </p>
                  )}
                  <details>
                    <summary>Projects and file details</summary>
                    <small>SHA-256</small>
                    <code>{a.hash}</code>
                    {data.projects.length > 0 && (
                      <fieldset disabled={busy}>
                        <legend>Use in projects</legend>
                        {data.projects.map((p) => (
                          <label key={p.id}>
                            <input
                              type="checkbox"
                              checked={a.projects.includes(p.id)}
                              onChange={(e) =>
                                run("assign", {
                                  project: p.id,
                                  asset: a.id,
                                  linked: e.target.checked,
                                })
                              }
                            />
                            {p.name}
                          </label>
                        ))}
                      </fieldset>
                    )}
                  </details>
                </article>
              );
            })}
          {filesVisible && matches.length > limit && (
            <button onClick={() => setLimit(limit + 50)}>
              Show more · {matches.length - limit} remaining
            </button>
          )}
        </>
      )}
    </main>
  );
}

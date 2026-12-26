import { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import {
  Archive,
  ArrowLeft,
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
import { Inspector, Thumb, previewable, useLayout } from "./LibraryViews";

type Asset = {
  id: string;
  name: string;
  hash: string;
  size: number;
  added: number;
  projects: string[];
};
type Pin = {
  world: string;
  name: string;
  revision: string;
  place: string;
  visit: string;
  day: number;
  at: number;
  status: string;
  project: string;
  episode: string;
};
function SeriesIndex({ pins }: { pins: Pin[] }) {
  const [filter, set] = useState("");
  const matches = pins
    .filter((p) =>
      Object.values(p)
        .join(" ")
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
    )
    .sort(
      (a, b) =>
        a.world.localeCompare(b.world) || a.revision.localeCompare(b.revision),
    );
  return (
    <details style={{ padding: "12px 0" }}>
      <summary>Worlds in Film · {pins.length} pinned visits</summary>
      <p>
        Search the last indexed Film library. Open the named timeline in Film at
        the frame shown. Earlier pins stay fixed.
      </p>
      <input
        type="search"
        aria-label="Find a world, revision or episode"
        placeholder="World, revision or episode"
        value={filter}
        onChange={(e) => set(e.target.value)}
      />
      <div
        style={{
          maxHeight: "36vh",
          overflow: "auto",
          overflowWrap: "anywhere",
        }}
      >
        {!matches.length && <p>No matching visits.</p>}
        {matches.map((p, i) => (
          <div key={i}>
            <h4>
              {p.name} · {p.status}
            </h4>
            <button title="Filter by revision" onClick={() => set(p.revision)}>
              {p.revision}
            </button>
            <p>
              {p.project} → {p.episode} · Frame {p.at} · {p.visit} · {p.place},
              day {p.day}
            </p>
          </div>
        ))}
      </div>
    </details>
  );
}
type Data = {
  timing: Timing & { series: Pin[] };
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
  const projectView = useLayout("library.projects.view");
  const assetView = useLayout("library.assets.view");
  const [detail, pick] = useState<{
    project?: string;
    asset?: string;
    record?: number;
    revision?: number;
  }>({});
  function close() {
    pick({});
  }
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && !document.querySelector("dialog[open]"))
        pick({});
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  const [storage, inspect] = useState(false);
  const [filter, filterBy] = useState("");
  const [searchProjects, findProject] = useState("");
  useEffect(() => {
    close();
  }, [
    active,
    view,
    part,
    project,
    data?.id,
    searchProjects,
    filter,
    query,
    editor,
  ]);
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
  const covers = new Map<string, Asset>();
  for (const a of data?.assets ?? [])
    for (const id of a.projects) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
      if (!covers.has(id) && previewable(a) && !bad.includes(a.hash))
        covers.set(id, a);
    }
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
  const file = filesVisible
    ? matches.find((a) => a.id === detail.asset)
    : undefined;
  const card =
    !selected && view === "Projects"
      ? projects.find((p) => p.id === detail.project)
      : undefined;
  const record =
    !selected && view === "History"
      ? history.find((r) => r.id === detail.record)
      : undefined;
  const revision =
    selected && part === "History"
      ? data?.timing.history.find(
          (r) => r.project === selected.id && r.revision === detail.revision,
        )
      : undefined;
  const latest = data?.timing.history.find(
    (r) => r.project === selected?.id,
  )?.revision;
  const layout = filesVisible ? assetView : projectView;
  return (
    <main className="wrap library" hidden={!active}>
      <div className="library-browser">
        <div className="browse-content">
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
                  <button
                    className="text-action"
                    onClick={() => openProject("")}
                  >
                    <ArrowLeft size={16} />
                    Projects
                  </button>
                  <h2>{selected.name}</h2>
                  <small>{timingLabel(selected.id)}</small>
                  <div
                    className="switcher"
                    role="group"
                    aria-label="Project views"
                  >
                    {(["Files", "Timing", "History"] as const).map((v) => (
                      <button
                        key={v}
                        aria-pressed={part === v}
                        onClick={() => choose(v)}
                      >
                        {v}
                      </button>
                    ))}
                    {filesVisible && layout.buttons}
                  </div>
                </div>
              ) : (
                <div
                  className="switcher"
                  role="group"
                  aria-label="Library views"
                >
                  {(["Projects", "Assets", "History"] as const).map((v) => (
                    <button
                      key={v}
                      aria-pressed={v === view}
                      onClick={() => show(v)}
                    >
                      {v}
                    </button>
                  ))}
                  {view !== "History" && layout.buttons}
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
                <button
                  className="record"
                  key={r.id}
                  aria-pressed={record === r}
                  onClick={() => pick({ record: r.id })}
                >
                  <span>
                    <strong>{r.title}</strong>
                    <small>
                      {r.editor} · {r.kind} · Imported{" "}
                      {new Date(r.added * 1000).toLocaleString()}
                    </small>
                  </span>
                  {damagedHashes.has(r.hash) && (
                    <span role="alert">Damaged record</span>
                  )}
                </button>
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
                  <SeriesIndex pins={data.timing.series} />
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
                  <div className={`collection ${layout.layout}`}>
                    {projects.map((p) => (
                      <button
                        className="project-card"
                        key={p.id}
                        aria-pressed={card === p}
                        onClick={() => pick({ project: p.id })}
                        onDoubleClick={() => openProject(p.id)}
                      >
                        <Thumb
                          project
                          name={p.name}
                          workspace={data.id}
                          media={covers.get(p.id)}
                        />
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
                    revision={revision?.revision}
                    inspectRevision={(revision) => pick({ revision })}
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
              {filesVisible && (
                <div className={`collection ${layout.layout}`}>
                  {matches.slice(0, limit).map((a) => {
                    const damaged = damagedHashes.has(a.hash);
                    return (
                      <button
                        className="asset-card"
                        key={a.id}
                        aria-pressed={file === a}
                        onClick={() => pick({ asset: a.id })}
                      >
                        <Thumb
                          name={a.name}
                          workspace={data.id}
                          media={damaged ? undefined : a}
                        />
                        <span>
                          <strong>{a.name}</strong>
                          <small>
                            {size(a.size)} ·{" "}
                            {count(a.projects.length, "project")}
                          </small>
                          {damaged && (
                            <small role="alert">Missing or damaged</small>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              {filesVisible && matches.length > limit && (
                <button onClick={() => setLimit(limit + 50)}>
                  Show more · {matches.length - limit} remaining
                </button>
              )}
            </>
          )}
        </div>
        {active && data && card && (
          <Inspector key={card.id} title="Project details" close={close}>
            <Thumb
              project
              name={card.name}
              workspace={data.id}
              media={covers.get(card.id)}
            />
            <h3>{card.name}</h3>
            <small>{count(counts.get(card.id) ?? 0, "file")}</small>
            <p>{timingLabel(card.id) || "No timing plan yet"}</p>
            <button className="primary" onClick={() => openProject(card.id)}>
              Open project
            </button>
            <button
              onClick={() => {
                openProject(card.id);
                choose("Timing");
              }}
            >
              Timing
            </button>
          </Inspector>
        )}
        {active && data && file && (
          <Inspector key={file.id} title="Asset details" close={close}>
            <Thumb
              name={file.name}
              workspace={data.id}
              media={damagedHashes.has(file.hash) ? undefined : file}
            />
            <h3>{file.name}</h3>
            <small>
              {size(file.size)} · {new Date(file.added * 1000).toLocaleString()}
            </small>
            {damagedHashes.has(file.hash) ? (
              <p role="alert">
                Missing or damaged content. Restore the original bytes and
                verify again.
              </p>
            ) : (
              <button
                onClick={() => run("export", { asset: file.id })}
                disabled={busy}
              >
                <Download size={16} />
                Export copy
              </button>
            )}
            {!!data.projects.length && (
              <fieldset disabled={busy}>
                <legend>Use in projects</legend>
                {data.projects.map((p) => (
                  <label key={p.id}>
                    <input
                      type="checkbox"
                      checked={file.projects.includes(p.id)}
                      onChange={(e) =>
                        run("assign", {
                          asset: file.id,
                          project: p.id,
                          linked: e.target.checked,
                        })
                      }
                    />
                    {p.name}
                  </label>
                ))}
              </fieldset>
            )}
            <small>SHA-256</small>
            <code>{file.hash}</code>
          </Inspector>
        )}
        {active && record && (
          <Inspector key={record.id} title="History details" close={close}>
            <h3>{record.title}</h3>
            <p>
              {record.editor} · {record.kind}
            </p>
            <small>
              Imported {new Date(record.added * 1000).toLocaleString()}
            </small>
            {damagedHashes.has(record.hash) ? (
              <p role="alert">Damaged record</p>
            ) : (
              <button
                disabled={busy}
                onClick={() => run("exportRecord", { id: record.id })}
              >
                <Download size={16} />
                {record.kind === "pack" ? "Export pack" : "Export JSON"}
              </button>
            )}
            <small>SHA-256</small>
            <code>{record.hash}</code>
          </Inspector>
        )}
        {active && revision && (
          <Inspector
            key={revision.revision}
            title="Revision details"
            close={close}
          >
            <h3>
              Revision {revision.revision} ·{" "}
              {revision.approved ? "Approved" : "Draft"}
            </h3>
            <small>{new Date(revision.created * 1000).toLocaleString()}</small>
            <p>
              {modes[revision.plan.mode]} · {revision.frames} frames ·{" "}
              {revision.samples} samples
            </p>
            <p>{[revision.film, revision.sound].filter(Boolean).join(" · ")}</p>
            <button
              disabled={busy}
              onClick={() =>
                run("exportTiming", { project, revision: revision.revision })
              }
            >
              Export JSON
            </button>
            {revision.revision !== latest && (
              <button
                disabled={busy}
                onClick={() =>
                  run("forkTiming", {
                    project,
                    expected: latest,
                    revision: revision.revision,
                  })
                }
              >
                Restore as draft
              </button>
            )}
          </Inspector>
        )}
      </div>
    </main>
  );
}

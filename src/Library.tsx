import { useEffect, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import {
  Archive,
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
import { Universal, type Timing } from "./Universal";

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
  busy,
  setBusy,
}: {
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
        setProject("");
        setQuery("");
        setName("");
        setBad([]);
        setLimit(50);
      }
      setData(reply.data);
      if (reply.project) {
        setProject(reply.project);
        setName("");
        setQuery("");
      }
      if (reply.bad) {
        setBad(reply.bad);
        if (reply.bad.length) {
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
    void run("list");
  }, []);
  useEffect(() => {
    if (busy) return;
    const refresh = () => void run("list");
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [busy, data]);
  const selected = data?.projects.find((p) => p.id === project);
  const history =
    data?.migration.records.filter((r) => !editor || editor === r.editor) ?? [];
  const damagedHashes = new Set(bad);
  const matches =
    data?.assets.filter(
      (a) =>
        (!selected || a.projects.includes(selected.id)) &&
        a.name.toLowerCase().includes(query.trim().toLowerCase()),
    ) ?? [];
  if (damagedHashes.size) {
    matches.sort(
      (a, b) =>
        Number(damagedHashes.has(b.hash)) - Number(damagedHashes.has(a.hash)),
    );
  }
  return (
    <main className="wrap library">
      <div className="row">
        <div>
          <h1>Shared library</h1>
          <p>Film and Sound projects update here when you return to Studio.</p>
        </div>
        <button disabled={busy} onClick={() => run("list")}>
          <RefreshCw size={16} />
          Refresh
        </button>
      </div>
      {data && (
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
          <details className="history">
            <summary>
              <History size={17} /> Editor history ·{" "}
              {count(data.migration.records.length, "record")}
            </summary>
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
            <p>
              Film revisions include the saved library. For embedded media, use
              Film’s “Collect and verify portable pack” and import the .vagent
              file. Sound records reference their audio by SHA-256.
            </p>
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
          </details>
          {data.migration.missing > 0 && (
            <p className="notice">
              {count(data.migration.missing, "Film media reference")} still in
              Film. Import a verified pack under Editor history to include the
              media.
            </p>
          )}
        </section>
      )}
      <section>
        <h2>Backup and recovery</h2>
        <p>
          Save a verified copy of shared projects, media, editor history and
          timing approvals. Refresh first to include recent editor saves.
        </p>
        <p>
          Models, editor databases and media outside the library are excluded.
          For embedded Film media, import a portable pack first.
        </p>
        <div className="row">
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
        <small>
          Restore checks the folder before asking you to replace the library.
          Studio keeps the previous library for rollback.
        </small>
      </section>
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
          <section>
            <h2>Universal projects</h2>
            <p>
              Select or create a project to set timing across Film and Sound.
            </p>
            <div className="row filters">
              <select
                disabled={busy}
                aria-label="Project filter"
                value={selected?.id ?? ""}
                onChange={(e) => {
                  setProject(e.target.value);
                  setLimit(50);
                }}
              >
                <option value="">All assets</option>
                {data.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <form
                aria-label="Create a universal project"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run("project", { name });
                }}
              >
                <input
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
              </form>
            </div>
            <div className="row filters">
              <label>
                <Search size={18} />
                <input
                  type="search"
                  aria-label="Search assets"
                  placeholder="Search by filename"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setLimit(50);
                  }}
                />
              </label>
              <button
                className="primary"
                disabled={busy}
                onClick={() => run("import", { project: selected?.id ?? null })}
              >
                <Import size={17} />
                Import files
              </button>
            </div>
            <p>
              {selected
                ? `Importing into ${selected.name}. Unchecking a project keeps the file in All assets.`
                : "Import copies into the library. Identical files share one stored copy."}
            </p>
          </section>
          {selected && (
            <Universal
              key={`${selected.id}:${data.timing.history.find((h) => h.project === selected.id)?.revision ?? 0}`}
              project={selected}
              timing={data.timing}
              busy={busy}
              run={run}
            />
          )}
          {!matches.length && (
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
          {matches.slice(0, limit).map((a) => {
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
          {matches.length > limit && (
            <button onClick={() => setLimit(limit + 50)}>
              Show more · {matches.length - limit} remaining
            </button>
          )}
        </>
      )}
    </main>
  );
}

import { useEffect, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import {
  Archive,
  FileAudio,
  FileImage,
  FileVideo,
  FileText,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Import,
  LibraryBig,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Download,
  Clapperboard,
} from "lucide-react";
import "./library.css";

type Asset = {
  id: string;
  name: string;
  hash: string;
  size: number;
  added: number;
  projects: string[];
};
type Data = {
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
  film?: string[];
  data: Data | null;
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
  const [film, setFilm] = useState<string[]>([]);
  const [source, setSource] = useState("");
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [bad, setBad] = useState<string[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [limit, setLimit] = useState(50);
  async function run(action: string, params: Record<string, unknown> = {}) {
    setBusy("library");
    setMessage("");
    setErrors([]);
    const channel = new Channel<Progress>();
    channel.onmessage = setProgress;
    try {
      let reply = await invoke<Reply | null>("storage", {
        workspace: data?.id ?? null,
        action: { action, ...params },
        progress: channel,
      });
      if (!reply) return;
      if (action === "open" || action === "create") {
        reply = await invoke<Reply>("storage", {
          workspace: reply.data?.id,
          action: { action: "list" },
          progress: channel,
        });
      }
      if (reply.film) {
        setFilm(reply.film);
        setSource(reply.film.includes(source) ? source : (reply.film[0] ?? ""));
      }
      if (
        reply.data?.id !== data?.id ||
        action === "open" ||
        action === "create"
      ) {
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
  const selected = data?.projects.find((p) => p.id === project);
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
  const workspaceButtons = (
    <div className="row">
      <button disabled={busy} onClick={() => run("open")}>
        <FolderOpen size={17} />
        Open workspace
      </button>
      <button
        className={data ? "" : "primary"}
        disabled={busy}
        onClick={() => run("create")}
      >
        <FolderPlus size={17} />
        New workspace
      </button>
    </div>
  );
  return (
    <main className="wrap library">
      <div className="row">
        <div>
          <h1>Shared library</h1>
          <p>Local files for your creative projects.</p>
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
              <small>Active workspace</small>
              <strong>{data.root}</strong>
            </div>
            {workspaceButtons}
          </div>
          <div className="stats">
            <span>
              <LibraryBig />
              {count(data.assets.length, "asset")}
            </span>
            <span>
              <Archive />
              {count(data.count, "unique file")} · {size(data.bytes)}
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
          {film.length > 0 && (
            <>
              <div className="row filters">
                <label>
                  <Clapperboard size={18} />
                  Film project
                </label>
                <select
                  aria-label="Saved Film project"
                  value={source}
                  disabled={busy}
                  onChange={(e) => setSource(e.target.value)}
                >
                  {film.map((n, i) => (
                    <option key={i} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
                <button
                  disabled={busy || !source}
                  onClick={() => run("linkFilm", { name: source })}
                >
                  <RefreshCw size={16} />
                  Link Film project
                </button>
              </div>
              <p>
                Link saved characters, stories and clips as JSON records.
                Refresh updates linked projects. Original media stays in Film.
              </p>
            </>
          )}
        </section>
      )}
      {progress && (
        <section role="status">
          {progress.name} · {size(progress.done)} / {size(progress.total)}
          <progress
            aria-label="File progress"
            max={progress.total || 1}
            value={progress.done}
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
      {!data ? (
        <section className="welcome">
          <LibraryBig size={44} />
          <h2>Choose a workspace</h2>
          <p>
            Start with an empty local folder or open an existing Veenara
            workspace. Import copies of your files and share them across
            projects. Your originals stay in place.
          </p>
          {workspaceButtons}
        </section>
      ) : (
        <>
          <section>
            <div className="row">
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

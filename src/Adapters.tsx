import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronRight, Download, RefreshCw, Search } from "lucide-react";
import "./adapters.css";

const targets = {
  h3: "MiniMax H3 Image",
  ming: "Ming 0.2",
  qwen: "Qwen Image 2.1",
  moss_image: "MOSS Image SFT",
  krea2: "Krea2",
  anima: "Anima",
  flux2: "FLUX.2 Klein 4B",
};
type Model = keyof typeof targets;
type Result = { id: string; title: string; base: string; url: string };
type FileInfo = { id: string; name: string; size: number; sha256?: string };
type Installed = { id: string; title: string; size: number; model: Model; provider?: string };
type Library = {
  items: Installed[];
  folders?: Record<Model, string>;
  skipped?: Partial<Record<Model, number>>;
};
type Selection = {
  model: Model;
  adapters: { id: string; strength: number }[];
  rev: number | string;
};
type Status = {
  id: string;
  state: "queued" | "running" | "completed" | "failed" | "cancelled";
  downloaded?: number;
  total?: number;
  error?: string;
};
type Transfer = {
  file: FileInfo;
  model: Model;
  status?: Status;
  error?: string;
};

async function canvas<T>(name: string, args: object): Promise<T> {
  return invoke<T>("canvas_adapters", { name, args });
}

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 2 ** 20) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 2 ** 30) return `${(bytes / 2 ** 20).toFixed(1)} MiB`;
  return `${(bytes / 2 ** 30).toFixed(2)} GiB`;
}

function active(status?: Status) {
  return !status || status.state === "queued" || status.state === "running";
}

function ManualFolder({ path, model }: { path?: string; model: Model }) {
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(""), 4000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copyPath() {
    if (!path) return;
    setFeedback("");
    try {
      await navigator.clipboard.writeText(path);
      setFeedback("Path copied.");
    } catch {
      setFeedback("Copy failed. Select the path and copy it manually.");
    }
  }

  return (
    <>
      <h3>Manual downloads for {targets[model]}</h3>
      {!path ? <p>Update to Canvas 1.2.1 or later to detect manually downloaded LoRAs.</p> : (
        <>
          <div className="adapter-line">
            <code className="adapter-source adapter-grow" tabIndex={0}>{path}</code>
            <button type="button" onClick={copyPath}>Copy folder path</button>
          </div>
          <div role="status">{feedback}</div>
          <p>Save the matching .safetensors file directly in this folder. Return to Studio to
            refresh the library, then choose Attach and Apply changes.</p>
        </>
      )}
      <p>HTTP 403 or no files listed? Open the provider’s site in your browser using the
        source URL or search by name. Sign in if required and download the LoRA there.</p>
    </>
  );
}

function DownloadRow({
  job, update, dismiss,
}: {
  job: Transfer;
  update: (status: Status) => void;
  dismiss: () => void;
}) {
  const { file, model, status } = job;
  const [cancelling, setCancelling] = useState(false);
  const [pollError, setPollError] = useState("");
  const [cancelError, setCancelError] = useState("");
  const pending = !job.error && active(status);
  const total = status?.total || file.size;
  const bytes = status?.downloaded ?? 0;
  // Other downloads and slider edits must not restart this file's timer.
  const report = useEffectEvent(update);

  useEffect(() => {
    if (!status || !pending || cancelling || pollError) return;
    let stale = false;
    const timer = window.setTimeout(async () => {
      try {
        const next = await canvas<Status>("adapter_status", { id: status.id });
        if (!stale) report(next);
      } catch (error) {
        if (!stale) setPollError(`Could not check progress: ${error}`);
      }
    }, 1000);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [status, pending, cancelling, pollError]);

  async function cancel() {
    if (!status) return;
    setCancelling(true);
    setCancelError("");
    try {
      update(await canvas<Status>("cancel_adapter", { id: status.id }));
      setPollError("");
    } catch (error) {
      setCancelError(`Could not cancel: ${error}`);
    } finally {
      setCancelling(false);
    }
  }

  return (
    <li className="adapter-line">
      <div className="adapter-grow">
        <strong>{file.name}</strong>
        <small>
          {targets[model]} · <span role="status">{job.error ? "failed" : status?.state ?? "starting"}</span>
          {status?.downloaded != null && ` · ${size(bytes)}${total ? ` / ${size(total)}` : ""}`}
        </small>
        {pending && (
          <progress aria-label={`Downloading ${file.name}`} max={total || 1}
            value={total && status?.downloaded != null ? bytes : undefined} />
        )}
        <div role="alert">{job.error || status?.error || (pending && (cancelError || pollError))}</div>
      </div>
      {pending && pollError && (
        <button type="button" onClick={() => setPollError("")}>Retry status</button>
      )}
      {pending ? (
        <button type="button" disabled={!status || cancelling} onClick={cancel}
          aria-label={`Cancel ${file.name}`}>{cancelling ? "Cancelling…" : "Cancel"}</button>
      ) : (
        <button type="button" onClick={dismiss} aria-label={`Dismiss ${file.name}`}>Dismiss</button>
      )}
    </li>
  );
}

type BrowseProps = {
  model: Model;
  jobs: Transfer[];
  download: (file: FileInfo) => void;
};

function ResultRow({
  result, provider, model, jobs, download,
}: BrowseProps & { result: Result; provider: string }) {
  const [files, setFiles] = useState<FileInfo[]>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function loadFiles() {
    setLoading(true);
    setError("");
    try {
      const response = await canvas<{ items: FileInfo[] }>("adapter_files", {
        provider, id: result.id, model,
      });
      setFiles(response.items);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <li>
      <strong>{result.title}</strong>
      <small>Base: {result.base || "Not specified"}</small>
      <small className="adapter-source">{result.url}</small>
      <details onToggle={(e) => {
        if (e.currentTarget.open && !files && !loading) void loadFiles();
      }}>
        <summary>View files for {result.title}</summary>
        {loading && <p>Loading files…</p>}
        <div role="alert">{error}</div>
        {error && <button type="button" onClick={loadFiles}>Retry files</button>}
        {files?.length === 0 && <p>No files available for this target.</p>}
        {files && files.length > 0 && (
          <ul>
            {files.map((file) => {
              const job = jobs.find((j) => j.file.id === file.id && j.model === model);
              const busy = job && !job.error && active(job.status);
              const done = job?.status?.state === "completed";
              return (
                <li className="adapter-line" key={file.id}>
                  <div className="adapter-grow">
                    {file.name}
                    <small>{file.size ? size(file.size) : "Size unknown"}</small>
                    {file.sha256 && <small className="adapter-source">SHA-256: {file.sha256}</small>}
                  </div>
                  <button type="button" disabled={busy || done} onClick={() => download(file)}
                    aria-label={`${done ? "Downloaded" : busy ? "Downloading" : "Download"} ${file.name}`}>
                    <Download size={16} aria-hidden="true" />
                    {done ? "Downloaded" : busy ? "Downloading" : "Download"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </details>
    </li>
  );
}

function Browser(props: BrowseProps) {
  const uid = useId();
  const [provider, setProvider] = useState("huggingface");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result[]>();
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function search(next: number) {
    setLoading(true);
    setError("");
    try {
      const response = await canvas<{ items: Result[]; hasMore:boolean }>("search_adapters", {
        provider, query: query.trim(), model: props.model, page: next,
      });
      setResults(response.items);
      setHasMore(response.hasMore);
      setPage(next);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <h3 id={uid}>Browse LoRAs</h3>
      <search>
        <form className="adapter-line" aria-labelledby={uid}
          onSubmit={(e) => { e.preventDefault(); if (!loading) void search(1); }}>
          <div>
            <label htmlFor={`${uid}-provider`}>Provider</label>
            <select id={`${uid}-provider`} name="provider" value={provider} disabled={loading}
              onChange={(e) => {
                setProvider(e.target.value);
                setResults(undefined);
                setError("");
              }}>
              <option value="huggingface">Hugging Face</option>
              <option value="civitai">Civitai Red</option>
            </select>
          </div>
          <div className="adapter-grow">
            <label htmlFor={`${uid}-query`}>Name or keyword</label>
            <input type="search" required maxLength={120} id={`${uid}-query`} name="query" value={query}
              autoCorrect="off" autoCapitalize="none" spellCheck={false} readOnly={loading}
              onChange={(e) => {
                setQuery(e.target.value);
                setResults(undefined);
                setError("");
              }} />
          </div>
          <button className="primary" type="submit" disabled={loading}>
            <Search size={16} aria-hidden="true" />{loading ? "Searching…" : "Search"}
          </button>
        </form>
      </search>
      <div role="alert">{error}</div>
      <div role="status">
        {results && (results.length ? `${results.length} results · Page ${page}` : "No results on this page.")}
      </div>
      {results && (
        <>
          <div className="adapter-line">
            {page > 1 && <button type="button" disabled={loading} onClick={() => search(page - 1)}>Previous</button>}
            {hasMore && <button type="button" disabled={loading} onClick={() => search(page + 1)}>Next page</button>}
          </div>
          <ul>
            {results.map((result) => (
              <ResultRow key={result.id} {...props} provider={provider} result={result} />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export function Adapters({
  embedded = false,
  active: isActive = true,
  refreshSignal = 0,
}: {
  embedded?: boolean;
  active?: boolean;
  refreshSignal?: number;
}) {
  const uid = useId();
  const [open, setOpen] = useState<boolean>();
  const [activated, setActivated] = useState(false);
  const [model, setModel] = useState<Model>("h3");
  const [library, setLibrary] = useState<Library>();
  const [selection, setSelection] = useState<Selection>();
  const [draft, setDraft] = useState<Selection["adapters"]>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [inventoryError, setInventoryError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [inventoryVersion, setInventoryVersion] = useState(0);
  const [jobs, setJobs] = useState<Transfer[]>([]);
  const lastRefreshSignal = useRef(refreshSignal);

  useEffect(() => {
    if (embedded && isActive) setActivated(true);
  }, [embedded, isActive]);

  const enabled = embedded ? activated : open !== undefined;

  useEffect(() => {
    if (refreshSignal === lastRefreshSignal.current) return;
    lastRefreshSignal.current = refreshSignal;
    if (enabled && !draft && !saving) setRefresh((n) => n + 1);
  }, [refreshSignal, enabled, draft, saving]);

  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    setInventoryError("");
    canvas<Library>("list_adapters", {}).then(
      (value) => { if (!stale) setLibrary(value); },
      (e) => { if (!stale) setInventoryError(String(e)); },
    );
    return () => { stale = true; };
  }, [enabled, refresh, inventoryVersion]);

  useEffect(() => {
    if (!enabled || (embedded && !isActive)) return;
    const reloadLibrary = () => setInventoryVersion((v) => v + 1);
    window.addEventListener("focus", reloadLibrary);
    return () => window.removeEventListener("focus", reloadLibrary);
  }, [enabled, embedded, isActive]);

  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    setError("");
    setMessage("");
    setSelection(undefined);
    canvas<Selection>("get_adapters", { model }).then(
      (value) => { if (!stale) setSelection(value); },
      (e) => { if (!stale) setError(String(e)); },
    );
    return () => { stale = true; };
  }, [enabled, model, refresh]);

  async function save() {
    if (!selection || !draft) return;
    setSaving(true);
    setError("");
    try {
      const value = await canvas<Selection>("set_adapters", {
        model, adapters: draft, rev: selection.rev,
      });
      setSelection(value);
      setDraft(undefined);
      setMessage("Changes applied.");
    } catch (e) {
      setError(`Could not apply changes: ${e}. Discard and refresh to reload Canvas settings.`);
    } finally {
      setSaving(false);
    }
  }

  function replace(job: Transfer, next?: Transfer) {
    setJobs((current) => current.flatMap((item) => item !== job ? [item] : next ? [next] : []));
    if (next?.status?.state === "completed") setInventoryVersion((v) => v + 1);
  }

  async function download(file: FileInfo) {
    const job = { file, model };
    setJobs((current) => [job, ...current.filter((j) => j.file.id !== file.id || j.model !== model)]);
    try {
      const status = await canvas<Status>("download_adapter", { id: file.id });
      replace(job, { ...job, status });
    } catch (e) {
      replace(job, { ...job, error: String(e) });
    }
  }

  const attached = draft ?? selection?.adapters ?? [];
  const local = library?.items.filter((item) => item.model === model) ?? [];
  const folder = library?.folders?.[model];
  const skipped = library?.skipped?.[model] ?? 0;
  const available = local.filter((item) => !attached.some((a) => a.id === item.id));
  const pending = jobs.filter((j) => !j.error && active(j.status)).length;

  return (
    <section className={embedded ? "adapters adapters-embedded" : "adapters"}>
      {embedded ? (
        <div className="adapter-head">
          <div>
            <h2>Image LoRAs (Canvas)</h2>
            <small>Applies to MiniMax H3 Image and other Canvas image models — not MiniMax H3 video.</small>
          </div>
          {pending > 0 && <span className="status-chip">{pending} downloading</span>}
        </div>
      ) : (
        <h2>
          <button type="button" aria-expanded={!!open} aria-controls={uid} onClick={() => setOpen(!open)}>
            <ChevronRight aria-hidden="true" size={20} /> LoRA adapters
            {pending > 0 && <small>{pending} downloading</small>}
          </button>
        </h2>
      )}
      <div id={uid} hidden={!embedded && !open}>
        <div className="adapter-line">
          <div className="adapter-grow">
            <label htmlFor={`${uid}-model`}>Target model</label>
            <select name="model" id={`${uid}-model`} value={model} disabled={!!draft || saving}
              onChange={(e) => setModel(e.target.value as Model)}>
              {Object.entries(targets).map(([key, title]) => <option value={key} key={key}>{title}</option>)}
            </select>
          </div>
          <button type="button" disabled={!!draft || saving} onClick={() => setRefresh((n) => n + 1)}>
            <RefreshCw size={16} aria-hidden="true" /> Refresh
          </button>
        </div>
        <div role="alert">
          {!selection && (error || inventoryError)
            ? `Canvas adapter library unavailable. ${error || inventoryError}`
            : error || inventoryError}
        </div>
        {!selection && !error && <p>Checking Canvas…</p>}
        {selection && (
          <>
            <h3>Installed for {targets[model]} · {attached.length}/4 attached</h3>
            {library && !local.length && !attached.length && !inventoryError && <p>No LoRAs installed for this model.</p>}
            <div role="status">{skipped > 0 && `Canvas skipped ${skipped} ${skipped === 1 ? "file" : "files"} in this model’s folder.`}</div>
            <ul>
              {attached.map(({ id, strength }, index) => {
                const item = local.find((item) => item.id === id);
                const title = item?.title || id;
                const input = `${uid}-strength-${index}`;
                return (
                  <li key={id} className="adapter-line">
                    <strong className="adapter-grow" id={`${input}-title`}>
                      {title}{item?.provider === "manual" && <span className="adapter-badge">Manual</span>}
                    </strong>
                    <div>
                      <label id={`${input}-label`} htmlFor={input}>Strength · {strength.toFixed(2)}</label>
                      <input type="range" id={input} min="0.05" max="1.5" step="0.01" value={strength}
                        aria-labelledby={`${input}-label ${input}-title`} disabled={saving}
                        onChange={(e) => setDraft(attached.map((item) => item.id === id
                          ? { id, strength: e.target.valueAsNumber } : item))} />
                    </div>
                    <button type="button" disabled={saving} aria-label={`Detach ${title}`}
                      onClick={() => setDraft(attached.filter((item) => item.id !== id))}>Detach</button>
                  </li>
                );
              })}
              {available.map(({ id, title, size: bytes, provider }) => (
                <li key={id} className="adapter-line">
                  <div className="adapter-grow">
                    {title}{provider === "manual" && <span className="adapter-badge">Manual</span>}
                    <small>{size(bytes)}</small>
                  </div>
                  <button type="button" disabled={saving || attached.length >= 4} aria-label={`Attach ${title}`}
                    onClick={() => setDraft([...attached, { id, strength: 1 }])}>Attach</button>
                </li>
              ))}
            </ul>
            <div role="status">{draft ? "Apply or discard changes before switching models." : message}</div>
            {draft && (
              <div className="adapter-line">
                <button type="button" className="primary" disabled={saving} onClick={save}>
                  {saving ? "Applying…" : "Apply changes"}
                </button>
                <button type="button" disabled={saving} onClick={() => {
                  setDraft(undefined);
                  setError("");
                  setMessage("");
                }}>Discard</button>
              </div>
            )}
          </>
        )}
        {jobs.length > 0 && (
          <>
            <h3>Downloads</h3>
            <ul>
              {jobs.map((job) => (
                <DownloadRow key={`${job.model}:${job.file.id}`} job={job}
                  update={(status) => replace(job, { ...job, status })}
                  dismiss={() => replace(job)} />
              ))}
            </ul>
          </>
        )}
        {library && <ManualFolder key={folder ?? model} path={folder} model={model} />}
        {selection && <Browser key={model} model={model} jobs={jobs} download={download} />}
      </div>
    </section>
  );
}

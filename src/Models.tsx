import { useEffect, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import {
  AudioLines,
  BadgeCheck,
  Boxes,
  Cable,
  Captions,
  Cpu,
  Download,
  FolderOpen,
  FolderSearch,
  HardDrive,
  Languages,
  MemoryStick,
  Mic,
  Monitor,
  Pause,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Speech,
  Users,
  type LucideIcon,
} from "lucide-react";

type Package = {
  id: string;
  title: string;
  detail: string;
  license: string;
  sources: string[];
  folder: string;
  ram: number;
  vulkan: boolean;
  verified: boolean;
  found: boolean;
  needed: number;
  partial: number;
  size: number;
};
type Inventory = {
  packages: Package[];
  root: string;
  hardware: {
    cpu: string;
    threads: number;
    memory: number;
    available: number;
    free: number;
    gpus: { name: string; memory: number | null }[];
    vulkan: boolean;
    media: boolean;
  };
};
type Progress = {
  stage: string;
  title: string;
  file: string;
  bytes: number;
  total: number;
};
const icons: Record<string, LucideIcon> = {
  drama: Speech,
  moss: AudioLines,
  whisper: Captions,
  alignment: Users,
  translation: Languages,
  tools: SlidersHorizontal,
  seed: Mic,
  runtime: Boxes,
};
const gib = 2 ** 30;
const format = (n: number) =>
  n === 0
    ? "0 B"
    : n >= gib
      ? `${(n / gib).toFixed(2)} GiB`
      : `${(n / 2 ** 20).toFixed(1)} MiB`;

export function Models({
  settings,
  busy,
  setBusy,
  sound,
}: {
  busy: boolean;
  setBusy: (s: string | null) => void;
  settings: boolean;
  sound: boolean;
}) {
  const [data, setData] = useState<Inventory>();
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [paused, setPaused] = useState(false);
  const [preset, setPreset] = useState("Minimal");

  async function refresh() {
    const inventory = await invoke<Inventory>("model_inventory");
    setData(inventory);
  }
  async function run(task: () => Promise<string>) {
    setBusy("models");
    setError("");
    setStatus("");
    setPaused(false);
    try {
      setStatus(await task());
    } catch (e) {
      setError(String(e));
    } finally {
      setProgress(null);
      try {
        await refresh();
      } catch (e) {
        setError(String(e));
      }
      setBusy(null);
    }
  }
  useEffect(() => {
    void run(async () => "");
  }, []);
  const h = data?.hardware;
  const packages = data?.packages ?? [];
  const chosen = packages.filter((p) => selected.includes(p.id));
  const dependent = (id: string) =>
    (id === "runtime" && chosen.some((p) => p.vulkan)) ||
    (id === "whisper" && selected.includes("alignment"));
  const batch = packages.filter(
    (p) => selected.includes(p.id) || dependent(p.id),
  );
  const total = batch.reduce((s, p) => s + p.needed, 0);
  const needsGpu = (p: Package) =>
    p.vulkan || p.id === "moss" || p.id === "runtime";
  const capable = (p: Package) =>
    !!h &&
    (!needsGpu(p) || (h.vulkan && h.gpus.length > 0)) &&
    h.memory >= p.ram * gib;
  const split =
    batch.some((p) => p.id === "alignment") &&
    batch.find((p) => p.id === "whisper")?.folder !==
      batch.find((p) => p.id === "alignment")?.folder;
  const lowSpace = !!h && h.free < total + 256 * 2 ** 20;
  function select(name: string) {
    setPreset(name);
    if (name === "Custom") return;
    setSelected(
      packages
        .filter(
          (p) =>
            p.id !== "runtime" &&
            (name === "Complete" ||
              (name === "Recommended" &&
                capable(p) &&
                ["drama", "moss", "whisper", "translation"].includes(p.id))),
        )
        .map((p) => p.id),
    );
  }
  function prepare(download: boolean) {
    if (!selected.length) {
      setError("Select at least one package first.");
      return;
    }
    void run(async () => {
      const channel = new Channel<Progress>();
      channel.onmessage = setProgress;
      try {
        await invoke("prepare_models", {
          ids: selected,
          download,
          limit: total,
          progress: channel,
        });
      } finally {
        channel.onmessage = () => {};
      }
      return "Verification complete. Connect a package to Sound to use it in Film and Sound.";
    });
  }
  async function choose(destination: boolean) {
    await run(async () => {
      await invoke("choose_folder", { destination });
      return "";
    });
  }
  if (settings)
    return (
      <main className="wrap settings">
        <h1>Settings</h1>
        <section className="row">
          <label htmlFor="startPage">Open Studio on</label>
          <select
            id="startPage"
            defaultValue={localStorage.getItem("startPage") ?? "Applications"}
            onChange={(e) => localStorage.setItem("startPage", e.target.value)}
          >
            <option>Applications</option>
            <option>Library</option>
            <option>AI models</option>
          </select>
        </section>
        <section>
          <h2>Model download folder</h2>
          <p>
            <code>{data?.root}</code>
          </p>
          <p>
            Changing this folder only affects new downloads. Existing models
            stay in place.
          </p>
          <button disabled={busy} onClick={() => choose(true)}>
            <FolderOpen size={17} /> Change folder
          </button>
        </section>
        {error && <p role="alert">{error}</p>}
      </main>
    );
  return (
    <main className="wrap models">
      <div className="row">
        <div>
          <h1>AI models</h1>
          <p>One local library for Sound and Film’s audio integration.</p>
        </div>
        <button
          disabled={busy}
          onClick={() => run(async () => "Local inventory refreshed.")}
        >
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      {h && (
        <div className="hardware">
          <div>
            <Cpu />
            <b>{h.threads} threads</b>
            <small>{h.cpu}</small>
          </div>
          <div>
            <MemoryStick />
            <b>{format(h.memory)} RAM</b>
            <small>{format(h.available)} available</small>
          </div>
          <div>
            <Monitor />
            <b>{h.gpus.map((g) => g.name).join(", ") || "GPU unknown"}</b>
            <small>
              {h.gpus
                .map((g) => (g.memory ? format(g.memory) : "VRAM unknown"))
                .join(", ")}{" "}
              · Vulkan loader {h.vulkan ? "found" : "missing"}
            </small>
          </div>
          <div>
            <HardDrive />
            <b>{format(h.free)} free</b>
            <small>
              FFmpeg & FFprobe {h.media ? "found" : "missing from PATH"}
            </small>
          </div>
        </div>
      )}
      <div className="row storage">
        <div>
          <small>New downloads</small>
          <code>{data?.root}</code>
        </div>
        <div className="row">
          <button disabled={busy} onClick={() => choose(true)}>
            <FolderOpen size={16} /> Change folder
          </button>
          <button disabled={busy} onClick={() => choose(false)}>
            <FolderSearch size={16} /> Find existing
          </button>
        </div>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          prepare(true);
        }}
      >
        <div className="modelbar">
          <fieldset disabled={busy} className="presets">
            <legend>Setup profile</legend>
            {["Minimal", "Recommended", "Complete", "Custom"].map((name) => (
              <span key={name}>
                <input
                  id={name}
                  type="radio"
                  name="profile"
                  checked={preset === name}
                  onChange={() => select(name)}
                />
                <label htmlFor={name}>{name}</label>
              </span>
            ))}
          </fieldset>
          <div className="row">
            <b>{format(total)} to download</b>
            <button
              disabled={busy || !batch.length}
              type="button"
              onClick={() => prepare(false)}
            >
              <ShieldCheck size={16} /> Verify offline
            </button>
            <button
              className="primary"
              type="submit"
              disabled={busy || !batch.length || lowSpace}
            >
              <Download size={16} /> Set up
            </button>
          </div>
          {lowSpace && (
            <p role="alert">
              Not enough free space. Choose a different folder or fewer
              packages.
            </p>
          )}
          {split && (
            <p>
              Set up will copy existing transcription files into the new
              download folder so Sound can use them together.
            </p>
          )}
          {progress && (
            <div className="transfer">
              <div className="row">
                <p>
                  {progress.stage} · {progress.file} · {format(progress.bytes)}{" "}
                  / {format(progress.total)}
                </p>
                <button
                  type="button"
                  disabled={paused}
                  onClick={() =>
                    invoke("pause_models")
                      .then(() => setPaused(true))
                      .catch((e) => setError(String(e)))
                  }
                >
                  <Pause size={15} />
                  {paused ? "Pausing…" : "Pause"}
                </button>
              </div>
              <progress
                aria-label={`${progress.stage} ${progress.title}`}
                max={progress.total}
                value={progress.bytes}
              />
            </div>
          )}
          {error && <p role="alert">{error}</p>}
          {status && <p role="status">{status}</p>}
        </div>
        <p>
          {preset === "Minimal"
            ? "Minimal keeps the editors app-only. Select a profile or individual packages to add models."
            : `${batch.length} packages including dependencies. Files are downloaded and verified one at a time.`}
        </p>
        <p>
          Open Sound and enable local clients under Agent before connecting.
          Review each job in Sound. Existing approval settings apply.
        </p>
        <fieldset disabled={busy} className="packages">
          <legend>Models and runtimes</legend>
          {packages.map((p) => {
            const Icon = icons[p.id];
            const checked = dependent(p.id) || selected.includes(p.id);
            const ready =
              p.verified &&
              (!p.vulkan ||
                packages.some((x) => x.id === "runtime" && x.verified)) &&
              (p.id !== "alignment" ||
                packages.some((x) => x.id === "whisper" && x.verified));
            return (
              <div className="package" key={p.id}>
                <input
                  type="checkbox"
                  name="packages"
                  value={p.id}
                  id={p.id}
                  checked={checked}
                  disabled={dependent(p.id)}
                  onChange={(e) => {
                    setPreset("Custom");
                    setSelected(
                      e.target.checked
                        ? [...selected, p.id]
                        : selected.filter((id) => id !== p.id),
                    );
                  }}
                />
                <label htmlFor={p.id}>
                  <Icon aria-hidden="true" />
                  <span>
                    <b>{p.title}</b>
                    <small>{p.detail}</small>
                  </span>
                </label>
                <div className={p.verified ? "verified" : ""}>
                  <b>
                    {p.verified ? (
                      <>
                        <BadgeCheck size={16} /> Verified
                      </>
                    ) : p.found ? (
                      "Found locally"
                    ) : p.partial ? (
                      "Paused"
                    ) : (
                      "Available"
                    )}
                  </b>
                  <small>{format(p.needed)} download</small>
                </div>
                {p.id !== "runtime" && ready && (
                  <button
                    type="button"
                    aria-label={`Connect ${p.title} to Sound`}
                    disabled={!sound}
                    onClick={() =>
                      run(() => invoke<string>("connect_sound", { id: p.id }))
                    }
                  >
                    <Cable size={16} /> Connect
                  </button>
                )}
                <details>
                  <summary>
                    {p.license} · {format(p.size)} package
                  </summary>
                  <code>{p.folder}</code>
                  {p.sources.map((url) => (
                    <small key={url}>{url}</small>
                  ))}
                </details>
                <small className="requirements">
                  {p.ram > 0 ? `${p.ram} GiB RAM suggested · ` : ""}
                  {needsGpu(p) ? "Vulkan GPU" : "CPU"}
                  {p.vulkan ? " · Requires audio.cpp" : ""}
                </small>
                {checked &&
                  (!capable(p) || (h && p.ram * gib > h.available)) && (
                    <small className="caution">
                      Check available memory and device support before
                      inference.
                    </small>
                  )}
              </div>
            );
          })}
        </fieldset>
      </form>
    </main>
  );
}

import { useEffect, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { Connections } from "./Connections";
import { Adapters } from "./Adapters";
import { MotionSetup, useMotionSetup } from "./MotionSetup";
import {
  AudioLines,
  ChevronRight,
  House,
  ListOrdered,
  Archive,
  PackageOpen,
  Bot,
  ChevronLeft,
  BadgeCheck,
  Boxes,
  Cable,
  Captions,
  Cpu,
  Download,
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
  licenseUrl: string;
  optional: boolean;
  image: boolean;
  restricted: boolean;
  vram: number;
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
  imageRoot: string;
  imageFree: number | null;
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
  motionPanel,
  active,
  help,
  goSetup,
  goBackup,
  goModels,
  goQueue,
  settings,
  busy,
  setBusy,
  sound,
}: {
  motionPanel: React.RefObject<HTMLDetailsElement | null>;
  active: boolean;
  help: React.ReactNode;
  goSetup: () => void;
  goBackup: () => void;
  goModels: () => void;
  goQueue: () => void;
  busy: boolean;
  setBusy: (s: string | null) => void;
  settings: boolean;
  sound: boolean;
}) {
  const [data, setData] = useState<Inventory>();
  const motion = useMotionSetup(busy, setBusy);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [paused, setPaused] = useState(false);
  const [preset, setPreset] = useState("Minimal");
  const [preferences, setPreferences] = useState<
    "Storage" | "Local assistant (MCP)" | null
  >(null);
  useEffect(() => {
    if (!settings) setPreferences(null);
  }, [settings]);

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
    if (!active || data) return;
    let cancelled = false;
    invoke<Inventory>("model_inventory")
      .then((inventory) => {
        if (!cancelled) setData(inventory);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [active, data]);
  const h = data?.hardware;
  const packages = data?.packages ?? [];
  const chosen = packages.filter((p) => selected.includes(p.id));
  const dependent = (id: string) =>
    (id === "runtime" && chosen.some((p) => !p.optional && p.vulkan)) ||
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
  const imageBytes = batch.reduce((sum,p) => sum + (p.image ? p.needed : 0), 0);
  const lowSpace = !!h && (
    (total > imageBytes && h.free < total - imageBytes + 256 * 2 ** 20) ||
    (imageBytes > 0 && data?.imageFree != null && data.imageFree < imageBytes + 256 * 2 ** 20)
  );
  function select(name: string) {
    setPreset(name);
    if (name === "Custom") return;
    setSelected(
      packages
        .filter(
          (p) =>
            !p.optional && p.id !== "runtime" &&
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
      return batch.some((p) => p.image)
        ? download ? "Setup complete. Refresh Canvas to select your image models." : "Files verified. Choose Set up to prepare the Canvas runtime."
        : batch.some((p) => p.optional)
        ? "Verification complete. Forge can locate registered models. Its runtime is installed separately."
        : "Verification complete. Compatible Sound packages can now be connected.";
    });
  }
  async function choose() {
    await run(async () => {
      await invoke("choose_folder");
      return "";
    });
  }
  if (settings)
    return (
      <main className="wrap settings">
        <div className="row page-head">
          <div className="row">
            {preferences && (
              <button className="ios-back" onClick={() => setPreferences(null)}>
                <ChevronLeft size={20} />
                Settings
              </button>
            )}
            <h1>{preferences ?? "Settings"}</h1>
            {help}
          </div>
        </div>
        {preferences === "Local assistant (MCP)" ? (
          <section>
            <Connections busy={busy} />
          </section>
        ) : preferences === "Storage" ? (
          <section>
            <div className="ios-path">
              <small>Model download folder</small>
              <code>{data?.root}</code>
            </div>
            <button className="ios-row" onClick={goBackup}>
              <Archive />
              Backup and recovery
              <ChevronRight />
            </button>
          </section>
        ) : (
          <>
            <section>
              <label className="ios-row" htmlFor="startPage">
                <House />
                Open Studio on
                <select
                  id="startPage"
                  defaultValue={
                    localStorage.getItem("startPage") ?? "Applications"
                  }
                  onChange={(e) =>
                    localStorage.setItem("startPage", e.target.value)
                  }
                >
                  <option>Applications</option>
                  <option>Library</option>
                  <option>AI models</option>
                  <option value="Engine queue">Queue</option>
                </select>
              </label>
            </section>
            <section>
              <button
                className="ios-row"
                onClick={() => setPreferences("Storage")}
              >
                <HardDrive />
                Storage
                <ChevronRight />
              </button>
              <button className="ios-row" onClick={goSetup}>
                <PackageOpen />
                Offline setup
                <ChevronRight />
              </button>
            </section>
            <section>
              <button className="ios-row" onClick={goModels}>
                <Boxes />
                AI models
                <ChevronRight />
              </button>
              <button className="ios-row" onClick={goQueue}>
                <ListOrdered />
                Queue
                <ChevronRight />
              </button>
              <button
                className="ios-row"
                onClick={() => setPreferences("Local assistant (MCP)")}
              >
                <Bot />
                Local assistant (MCP)
                <ChevronRight />
              </button>
            </section>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </main>
    );
  return (
    <main className="wrap models" hidden={!active}>
      <div className="row page-head">
        <div className="row">
          <h1>AI models</h1>
          {help}
        </div>
        <div className="row tools">
          <button disabled={busy || (!data && !error)} onClick={choose}>
            <FolderSearch size={16} />
            Find existing
          </button>
          <button
            disabled={busy}
            aria-label="Refresh models"
            title="Refresh models"
            onClick={() => run(async () => "Local inventory refreshed.")}
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>
      <details className="system-info">
        <summary>System details</summary>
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
            <small>Audio and 3D downloads</small>
            <code>{data?.root}</code>
            <small>Canvas and Forge image models</small>
            <code>{data?.imageRoot}</code>
          </div>
        </div>
      </details>
      <MotionSetup panel={motionPanel} motion={motion} />
      <Adapters />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          prepare(true);
        }}
      >
        <div className="modelbar">
          <label>
            Profile
            <select
              name="profile"
              value={preset}
              disabled={busy || !data}
              onChange={(e) => select(e.target.value)}
            >
              {["Minimal", "Recommended", "Complete", "Custom"].map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <div className="row">
            <small role="status">
              {!data && !error
                ? "Checking local models…"
                : `${packages.length} packages · ${batch.length} selected`}
              {batch.length > 0 && ` · ${format(total)} to download`}
            </small>
            {batch.length > 0 && !split && batch.every((p) => p.found) && (
              <button
                disabled={busy || !batch.length}
                type="button"
                onClick={() => prepare(false)}
              >
                <ShieldCheck size={16} /> Verify offline
              </button>
            )}
            {batch.length > 0 && (batch.some(p=>p.image || !p.found) || split) && (
              <button
                className="primary"
                type="submit"
                disabled={busy || !batch.length || lowSpace}
              >
                <Download size={16} /> Set up
              </button>
            )}
          </div>
          {lowSpace && (
            <p role="alert">
              Not enough free space. Free up disk space or choose fewer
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
                  {progress.stage}
                  {progress.total > 0
                    ? ` · ${progress.file} · ${format(progress.bytes)} / ${format(progress.total)}`
                    : ". Check Queue for waiting jobs."}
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
                max={progress.total || 1}
                value={progress.total ? progress.bytes : undefined}
              />
            </div>
          )}
          {error && <p role="alert">{error}</p>}
          {status && <p role="status">{status}</p>}
        </div>
        <fieldset disabled={busy} className="packages">
          <legend className="sr-only">Models and runtimes</legend>
          {packages.map((p) => {
            const Icon = icons[p.id] ?? Boxes;
            const supportsSound = !p.optional && p.id !== "runtime";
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
                  aria-describedby={p.optional ? `${p.id}-terms` : undefined}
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
                    <b>{p.title}{p.optional && " · Optional"}</b>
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
                  <small>{format(p.size)}</small>
                </div>
                {supportsSound && ready && (
                  <>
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
                    {(checked || !sound) && (
                      <small className="requirements">
                        {sound
                          ? "Enable Sound local clients in Settings → Local assistant (MCP). Sound’s approval settings apply."
                          : "Install Sound to connect this model."}
                      </small>
                    )}
                  </>
                )}
                {p.optional && (
                  <small className="requirements" id={`${p.id}-terms`}>
                    {p.license}.{" "}
                    {p.image && <>Set up prepares Canvas Python and downloads Vulkan if needed. Requires Canvas 1.2+ and Python 3.12 x64.{" "}</>}
                    {p.restricted && !p.image && (
                      <>Review the license and acceptable use policy before use.
                        Separate authorization is required above 1 million monthly
                        active users across products in the month before release.
                        Choosing Yes at download or resume confirms eligibility
                        and acceptance of the terms.{" "}</>
                    )}
                    See Details for the license URL.
                  </small>
                )}
                <details>
                  <summary>Details</summary>
                  <small>
                    {p.license} · {format(p.needed)} download
                  </small>
                  <code>{p.folder}</code>
                  {p.licenseUrl && <code>{p.licenseUrl}</code>}
                  {p.sources.map((url) => (
                    <small key={url}>{url}</small>
                  ))}
                  <small className="requirements">
                    {p.ram > 0 ? `${p.ram} GiB RAM suggested · ` : ""}
                    {p.image ? "Vulkan GPU · shared image runtime" : p.optional
                      ? `${p.vram ? `${p.vram} GB VRAM estimated · ` : ""}Forge requires a separate PyTorch environment. Vulkan detection does not confirm ROCm support.`
                      : needsGpu(p) ? "Vulkan GPU" : "CPU"}
                    {p.vulkan && !p.image ? " · Requires audio.cpp" : ""}
                  </small>
                </details>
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

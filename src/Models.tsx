import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { Connections } from "./Connections";
import { Adapters } from "./Adapters";
import { MotionSetup, useMotionSetup } from "./MotionSetup";
import { UpscaleSetup, useUpscaleSetup } from "./UpscaleSetup";
import { CopyPath, formatBytes } from "./CopyPath";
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
  Box,
  Cable,
  Captions,
  Cpu,
  Download,
  Film,
  FolderSearch,
  HardDrive,
  Image as ImageIcon,
  Languages,
  MemoryStick,
  Mic,
  Monitor,
  Pause,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Speech,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";

export const MODEL_TABS = [
  "Overview",
  "Video",
  "Image",
  "Audio",
  "3D",
  "LoRAs",
  "Runtimes",
] as const;
export type ModelsTab = (typeof MODEL_TABS)[number];

type FilterMode = "all" | "installed" | "missing";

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

type MotionLoras = {
  manualFolder: string;
  comfyFolder: string;
  items: { name: string; size: number; source: "manual" | "comfy" }[];
  skipped: number;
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

function licenseChip(p: Package): { label: string; restricted: boolean } {
  const lic = p.license;
  if (/^apache-2\.0\b/i.test(lic)) return { label: "Apache-2.0", restricted: false };
  if (/^mit\b/i.test(lic)) return { label: "MIT", restricted: false };
  if (/non-commercial/i.test(lic)) return { label: "Non-commercial", restricted: true };
  if (/research license/i.test(lic)) return { label: "Research only", restricted: true };
  if (/gpl-3\.0/i.test(lic)) return { label: "GPL-3.0", restricted: false };
  if (/openmdw/i.test(lic)) return { label: "OpenMDW / Apache", restricted: false };
  if (p.restricted) return { label: "Restricted", restricted: true };
  if (/community license/i.test(lic)) return { label: "Community", restricted: false };
  if (/tencent/i.test(lic)) return { label: "Tencent terms", restricted: false };
  if (/htdemucs/i.test(lic)) return { label: "Upstream terms", restricted: false };
  if (/audio\.cpp/i.test(lic)) return { label: "audio.cpp", restricted: false };
  return { label: lic.split(/[·,(]/)[0].trim().slice(0, 20), restricted: p.restricted };
}

function packageStatus(p: Package) {
  if (p.verified) return { label: "Verified", tone: "ok" as const };
  if (p.found) return { label: "Found locally", tone: "found" as const };
  if (p.partial) return { label: "Paused", tone: "warn" as const };
  return { label: "Available", tone: "muted" as const };
}

function PackageToolbar({
  uid,
  label,
  search,
  onSearch,
  filter,
  onFilter,
  extra,
}: {
  uid: string;
  label: string;
  search: string;
  onSearch: (v: string) => void;
  filter: FilterMode;
  onFilter: (v: FilterMode) => void;
  extra?: React.ReactNode;
}) {
  return (
    <div className="package-toolbar">
      {extra}
      <div className="toolbar-search">
        <label htmlFor={`${uid}-search`} className="sr-only">
          Search {label}
        </label>
        <Search size={15} aria-hidden="true" />
        <input
          id={`${uid}-search`}
          type="search"
          placeholder={`Search ${label}…`}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
        />
      </div>
      <div className="toolbar-filter">
        <label htmlFor={`${uid}-filter`} className="sr-only">
          Filter {label}
        </label>
        <select
          id={`${uid}-filter`}
          value={filter}
          onChange={(e) => onFilter(e.target.value as FilterMode)}
        >
          <option value="all">All</option>
          <option value="installed">Installed</option>
          <option value="missing">Missing</option>
        </select>
      </div>
    </div>
  );
}

export function Models({
  studioUpdates,
  active,
  tab,
  setTab,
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
  studioUpdates: React.ReactNode;
  active: boolean;
  tab: ModelsTab;
  setTab: (tab: ModelsTab) => void;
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
  const uid = useId();
  const [data, setData] = useState<Inventory>();
  const motion = useMotionSetup(busy, setBusy);
  const upscale = useUpscaleSetup(active && !settings && (tab === "Video" || tab === "Image"), busy, setBusy);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [paused, setPaused] = useState(false);
  const [preset, setPreset] = useState("Minimal");
  const [preferences, setPreferences] = useState<
    "Storage" | "Local assistant (MCP)" | null
  >(null);

  const [searches, setSearches] = useState<Record<"Image" | "Audio" | "3D", string>>({
    Image: "",
    Audio: "",
    "3D": "",
  });
  const [filters, setFilters] = useState<Record<"Image" | "Audio" | "3D", FilterMode>>({
    Image: "all",
    Audio: "all",
    "3D": "all",
  });

  const [loraRefresh, setLoraRefresh] = useState(0);
  const [loraActivated, setLoraActivated] = useState(false);
  const [motionLoras, setMotionLoras] = useState<MotionLoras>();
  const [loraError, setLoraError] = useState("");
  const [loraLoading, setLoraLoading] = useState(false);

  const motionChecked = useRef(false);
  const tabRefs = useRef<Partial<Record<ModelsTab, HTMLButtonElement | null>>>({});
  const lastScrolledTab = useRef<ModelsTab | null>(null);

  useEffect(() => {
    if (!settings) setPreferences(null);
  }, [settings]);

  // Fetch core model inventory on first visit to AI models (or Settings).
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

  // Check Motion inventory once on first visit to AI models so Overview shows real status.
  useEffect(() => {
    if (!active || settings || motionChecked.current) return;
    motionChecked.current = true;
    void motion.run("inventory");
  }, [active, settings]);

  // Lazily activate LoRAs loading only when the LoRAs tab is opened.
  useEffect(() => {
    if (active && !settings && tab === "LoRAs") {
      setLoraActivated(true);
    }
  }, [active, settings, tab]);

  useEffect(() => {
    if (!loraActivated) return;
    let stale = false;
    setLoraLoading(true);
    setLoraError("");
    invoke<MotionLoras>("list_motion_loras").then(
      (result) => {
        if (!stale) setMotionLoras(result);
      },
      (e) => {
        if (!stale) setLoraError(String(e));
      },
    ).finally(() => {
      if (!stale) setLoraLoading(false);
    });
    return () => {
      stale = true;
    };
  }, [loraActivated, loraRefresh]);

  // Keep selected tab scrolled into view on change.
  useEffect(() => {
    if (!active || settings) return;
    if (lastScrolledTab.current === null) {
      lastScrolledTab.current = tab;
      return;
    }
    if (lastScrolledTab.current === tab) return;
    lastScrolledTab.current = tab;
    tabRefs.current[tab]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab, active, settings]);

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

  function refreshAll() {
    void upscale.run("status");
    setLoraRefresh((n) => n + 1);
    if (!motion.action) void motion.run("inventory");
    void run(async () => "Local inventory refreshed.");
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = MODEL_TABS.indexOf(tab);
    let next: ModelsTab | undefined;
    if (event.key === "ArrowRight") next = MODEL_TABS[(index + 1) % MODEL_TABS.length];
    else if (event.key === "ArrowLeft") next = MODEL_TABS[(index - 1 + MODEL_TABS.length) % MODEL_TABS.length];
    else if (event.key === "Home") next = MODEL_TABS[0];
    else if (event.key === "End") next = MODEL_TABS[MODEL_TABS.length - 1];
    if (!next) return;
    event.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  }

  const h = data?.hardware;
  const packages = data?.packages ?? [];
  const imagePackages = packages.filter((p) => p.image);
  const audioPackages = packages.filter((p) => !p.optional && p.id !== "runtime");
  const threeDPackages = packages.filter((p) => p.optional && !p.image);
  const runtimePackage = packages.find((p) => p.id === "runtime");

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
  const imageBytes = batch.reduce((sum, p) => sum + (p.image ? p.needed : 0), 0);
  const lowSpace =
    !!h &&
    ((total > imageBytes && h.free < total - imageBytes + 256 * 2 ** 20) ||
      (imageBytes > 0 &&
        data?.imageFree != null &&
        data.imageFree < imageBytes + 256 * 2 ** 20));

  function selectProfile(name: string) {
    setPreset(name);
    if (name === "Custom") return;
    // Keep selections in other categories untouched when applying Audio profile.
    const others = selected.filter((id) => !audioPackages.some((p) => p.id === id));
    const nextAudio = audioPackages
      .filter(
        (p) =>
          name === "Complete" ||
          (name === "Recommended" &&
            capable(p) &&
            ["drama", "moss", "whisper", "translation"].includes(p.id)),
      )
      .map((p) => p.id);
    setSelected([...others, ...nextAudio]);
  }

  function togglePackage(p: Package, checked: boolean) {
    if (!p.optional && p.id !== "runtime") setPreset("Custom");
    setSelected((current) =>
      checked
        ? current.includes(p.id)
          ? current
          : [...current, p.id]
        : current.filter((id) => id !== p.id),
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
        ? download
          ? "Setup complete. Refresh Canvas to select your image models."
          : "Files verified. Choose Set up to prepare the Canvas runtime."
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

  function filterList(list: Package[], category: "Image" | "Audio" | "3D") {
    const query = searches[category].trim().toLowerCase();
    const mode = filters[category];
    return list.filter((p) => {
      if (mode === "installed" && !(p.verified || p.found)) return false;
      if (mode === "missing" && (p.verified || p.found)) return false;
      if (!query) return true;
      return `${p.title} ${p.detail} ${p.license}`.toLowerCase().includes(query);
    });
  }

  function renderPackageRow(p: Package) {
    const Icon = icons[p.id] ?? (p.image ? ImageIcon : p.optional ? Box : Boxes);
    const supportsSound = !p.optional && p.id !== "runtime";
    const isDep = dependent(p.id);
    const checked = isDep || selected.includes(p.id);
    const chip = licenseChip(p);
    const st = packageStatus(p);
    const ready =
      p.verified &&
      (!p.vulkan || packages.some((x) => x.id === "runtime" && x.verified)) &&
      (p.id !== "alignment" ||
        packages.some((x) => x.id === "whisper" && x.verified));
    const showCaution =
      checked && (!capable(p) || (!!h && p.ram * gib > h.available));

    return (
      <div
        className={`package-row${checked ? " is-selected" : ""}`}
        key={p.id}
      >
        <div className="package-main">
          <input
            type="checkbox"
            name="packages"
            value={p.id}
            id={p.id}
            checked={checked}
            disabled={busy || isDep}
            onChange={(e) => togglePackage(p, e.target.checked)}
          />
          <label className="package-label" htmlFor={p.id}>
            <Icon size={20} aria-hidden="true" />
            <span className="package-text">
              <span className="package-title-line">
                <b>{p.title}</b>
                <span className={`license-chip${chip.restricted ? " is-restricted" : ""}`}>
                  {chip.label}
                </span>
                {isDep && <span className="dep-chip">Required</span>}
              </span>
              <small>{p.detail}</small>
            </span>
          </label>
          <div className="package-meta">
            <span className={`status-label ${st.tone === "ok" ? "verified" : st.tone === "warn" ? "caution" : ""}`}>
              {p.verified && <BadgeCheck size={15} aria-hidden="true" />}
              {st.label}
            </span>
            <small className="file-size">{formatBytes(p.size)}</small>
          </div>
          {supportsSound && ready && (
            <button
              type="button"
              className="connect-btn"
              aria-label={`Connect ${p.title} to Sound`}
              disabled={busy || !sound}
              title={
                sound
                  ? "Send configuration job to Sound"
                  : "Install Sound to connect this model"
              }
              onClick={() =>
                run(() => invoke<string>("connect_sound", { id: p.id }))
              }
            >
              <Cable size={15} aria-hidden="true" />
              Connect
            </button>
          )}
        </div>
        {showCaution && (
          <small className="package-caution caution">
            Check available memory and device support before inference.
          </small>
        )}
        <details className="package-details">
          <summary>Details</summary>
          <div className="package-details-body">
            <small>
              {p.license} · {formatBytes(p.needed)} download
            </small>
            <CopyPath path={p.folder} label={`${p.title} folder`} />
            {p.licenseUrl && <code className="detail-url">{p.licenseUrl}</code>}
            {p.sources.map((url) => (
              <small key={url} className="detail-url">
                {url}
              </small>
            ))}
            <small className="requirements">
              {p.ram > 0 ? `${p.ram} GiB RAM suggested · ` : ""}
              {p.image
                ? "Vulkan GPU · shared Canvas image runtime (Python 3.12 x64)"
                : p.optional
                  ? `${p.vram ? `${p.vram} GB VRAM estimated · ` : ""}Forge requires a separate PyTorch environment. Vulkan detection does not confirm ROCm support.`
                  : needsGpu(p)
                    ? "Vulkan GPU"
                    : "CPU"}
              {p.vulkan && !p.image ? " · Requires audio.cpp" : ""}
            </small>
            {p.restricted && !p.image && (
              <small className="requirements">
                Review the license and acceptable use policy before use. Separate
                authorization is required above 1 million monthly active users
                across products in the month before release. Choosing Yes at
                download or resume confirms eligibility and acceptance of the terms.
              </small>
            )}
            {supportsSound && (
              <small className="requirements">
                {sound
                  ? "Enable Sound local clients in Settings → Local assistant (MCP). Sound’s approval settings apply."
                  : "Install Sound to connect this model."}
              </small>
            )}
          </div>
        </details>
      </div>
    );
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
            {studioUpdates}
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

  // Compute Overview readiness summaries.
  const motionFiles = motion.inventory?.files ?? [];
  const motionReadyCount = motionFiles.filter((f) => f.ready).length;
  const videoCardStatus = motion.error
    ? { label: "Needs attention", tone: "warn" }
    : motion.action === "setup"
      ? { label: "Setting up…", tone: "" }
      : motion.action === "verify"
        ? { label: "Verifying…", tone: "" }
        : motion.inventory
          ? motion.inventory.ready
            ? { label: "Ready", tone: "ok" }
            : { label: `${motionReadyCount}/${motionFiles.length} ready`, tone: "warn" }
          : { label: "Checking…", tone: "" };

  const imageVerified = imagePackages.filter((p) => p.verified).length;
  const imageCardStatus = !data
    ? { label: "Checking…", tone: "" }
    : imagePackages.length > 0 && imageVerified === imagePackages.length
      ? { label: "Ready", tone: "ok" }
      : { label: `${imageVerified}/${imagePackages.length} verified`, tone: imageVerified > 0 ? "found" : "" };

  const audioVerified = audioPackages.filter((p) => p.verified).length;
  const audioCardStatus = !data
    ? { label: "Checking…", tone: "" }
    : audioPackages.length > 0 && audioVerified === audioPackages.length
      ? { label: "Ready", tone: "ok" }
      : { label: `${audioVerified}/${audioPackages.length} verified`, tone: audioVerified > 0 ? "found" : "" };

  const threeDVerified = threeDPackages.filter((p) => p.verified).length;
  const threeDCardStatus = !data
    ? { label: "Checking…", tone: "" }
    : threeDVerified === 0
      ? { label: `${threeDPackages.length} optional`, tone: "" }
      : threeDVerified === threeDPackages.length
        ? { label: "Ready", tone: "ok" }
        : { label: `${threeDVerified}/${threeDPackages.length} verified`, tone: "found" };

  const sdFile = motionFiles.find((f) => f.name === "sd-cli.exe");
  const ffFiles = motionFiles.filter((f) => f.name === "ffmpeg.exe" || f.name === "ffprobe.exe");
  const motionRuntimesReady =
    motion.inventory && sdFile?.ready && ffFiles.length === 2 && ffFiles.every((f) => f.ready);
  const runtimeCardStatus = !data
    ? { label: "Checking…", tone: "" }
    : runtimePackage?.verified && motionRuntimesReady
      ? { label: "Ready", tone: "ok" }
      : { label: "View details", tone: "" };

  const motionRoot = motion.inventory?.root || "C:\\AI-Models";
  const motionModelsDir = `${motionRoot}\\Video\\MiniMax-H3`;
  const motionRuntimesDir = `${motionRoot}\\Runtimes`;
  const motionLorasDir = motionLoras?.manualFolder || `${motionRoot}\\LoRA\\MiniMax-H3-Video`;

  const filteredImage = filterList(imagePackages, "Image");
  const filteredAudio = filterList(audioPackages, "Audio");
  const filtered3D = filterList(threeDPackages, "3D");

  const showActionBar =
    batch.length > 0 || !!progress || !!error || !!status;

  const gpuSummary = h?.gpus[0]?.name || "GPU unknown";
  const hardwareSummaryText = h
    ? `${gpuSummary} · ${formatBytes(h.memory)} RAM · ${formatBytes(h.free)} free`
    : error
      ? "System details unavailable"
      : "Checking hardware…";

  return (
    <main className="wrap models" hidden={!active}>
      <div className="row page-head">
        <div className="row">
          <h1>AI models</h1>
          {help}
        </div>
        <div className="row tools">
          <button
            type="button"
            disabled={busy || (!data && !error)}
            onClick={choose}
          >
            <FolderSearch size={16} aria-hidden="true" />
            Find existing
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={refreshAll}
          >
            <RefreshCw size={16} aria-hidden="true" />
            Refresh all
          </button>
        </div>
      </div>

      <details className="system-info hardware-strip">
        <summary className="hardware-strip-summary">
          <span>{hardwareSummaryText}</span>
          <span className="hardware-more">Details</span>
        </summary>
        {h && (
          <div className="hardware">
            <div>
              <Cpu size={18} aria-hidden="true" />
              <b>{h.threads} threads</b>
              <small>{h.cpu}</small>
            </div>
            <div>
              <MemoryStick size={18} aria-hidden="true" />
              <b>{formatBytes(h.memory)} RAM</b>
              <small>{formatBytes(h.available)} available</small>
            </div>
            <div>
              <Monitor size={18} aria-hidden="true" />
              <b>{h.gpus.map((g) => g.name).join(", ") || "GPU unknown"}</b>
              <small>
                {h.gpus
                  .map((g) => (g.memory ? formatBytes(g.memory) : "VRAM unknown"))
                  .join(", ")}{" "}
                · Vulkan loader {h.vulkan ? "found" : "missing"}
              </small>
            </div>
            <div>
              <HardDrive size={18} aria-hidden="true" />
              <b>{formatBytes(h.free)} free</b>
              <small>
                FFmpeg &amp; FFprobe {h.media ? "found" : "missing from PATH"}
              </small>
            </div>
          </div>
        )}
        <div className="hardware-roots">
          <div>
            <small>Audio and 3D downloads</small>
            <code>{data?.root}</code>
          </div>
          <div>
            <small>Canvas and Forge image models</small>
            <code>{data?.imageRoot}</code>
          </div>
        </div>
      </details>

      <div
        className="model-tabs"
        role="tablist"
        aria-label="AI model categories"
        onKeyDown={onTabKeyDown}
      >
        {MODEL_TABS.map((name) => {
          const selectedTab = tab === name;
          return (
            <button
              key={name}
              type="button"
              role="tab"
              id={`${uid}-tab-${name}`}
              aria-selected={selectedTab}
              tabIndex={selectedTab ? 0 : -1}
              ref={(el) => {
                tabRefs.current[name] = el;
              }}
              onClick={() => setTab(name)}
            >
              {name}
            </button>
          );
        })}
      </div>

      {/* Overview */}
      <div
        role="tabpanel"
        aria-labelledby={`${uid}-tab-Overview`}
        hidden={tab !== "Overview"}
      >
        <div className="panel-body">
          <div className="overview-grid">
            <article className="overview-card">
              <div className="overview-card-head">
                <Film size={20} aria-hidden="true" />
                <h2>Video · Motion</h2>
                <span className={`status-chip ${videoCardStatus.tone}`}>
                  {videoCardStatus.label}
                </span>
              </div>
              <p>MiniMax H3 native Vulkan video models, encoder, VAEs and FFmpeg tools.</p>
              <button type="button" onClick={() => setTab("Video")}>
                Open Video <ChevronRight size={15} aria-hidden="true" />
              </button>
            </article>

            <article className="overview-card">
              <div className="overview-card-head">
                <ImageIcon size={20} aria-hidden="true" />
                <h2>Image · Canvas</h2>
                <span className={`status-chip ${imageCardStatus.tone}`}>
                  {imageCardStatus.label}
                </span>
              </div>
              <p>MiniMax H3 Image, Ming 0.2 and {Math.max(0, imagePackages.length - 2)} optional image profiles.</p>
              <button type="button" onClick={() => setTab("Image")}>
                Open Image <ChevronRight size={15} aria-hidden="true" />
              </button>
            </article>

            <article className="overview-card">
              <div className="overview-card-head">
                <AudioLines size={20} aria-hidden="true" />
                <h2>Audio · Sound</h2>
                <span className={`status-chip ${audioCardStatus.tone}`}>
                  {audioCardStatus.label}
                </span>
              </div>
              <p>Speech, sound effects, transcription, alignment, translation and cleanup.</p>
              <button type="button" onClick={() => setTab("Audio")}>
                Open Audio <ChevronRight size={15} aria-hidden="true" />
              </button>
            </article>

            <article className="overview-card">
              <div className="overview-card-head">
                <Box size={20} aria-hidden="true" />
                <h2>3D · Forge</h2>
                <span className={`status-chip ${threeDCardStatus.tone}`}>
                  {threeDCardStatus.label}
                </span>
              </div>
              <p>Optional Hunyuan3D Shape, Paint PBR and DINOv2 Giant packages.</p>
              <button type="button" onClick={() => setTab("3D")}>
                Open 3D <ChevronRight size={15} aria-hidden="true" />
              </button>
            </article>

            <article className="overview-card overview-card-wide">
              <div className="overview-card-head">
                <Boxes size={20} aria-hidden="true" />
                <h2>Shared runtimes</h2>
                <span className={`status-chip ${runtimeCardStatus.tone}`}>
                  {runtimeCardStatus.label}
                </span>
              </div>
              <p>
                audio.cpp ({runtimePackage ? packageStatus(runtimePackage).label : "checking"})
                {" · "}Motion Vulkan &amp; FFmpeg ({motion.inventory ? (motionRuntimesReady ? "ready" : "missing") : "checking"})
                {" · "}Canvas Python 3.12 + Vulkan engine · Storage locations
              </p>
              <button type="button" onClick={() => setTab("Runtimes")}>
                Open Runtimes <ChevronRight size={15} aria-hidden="true" />
              </button>
            </article>
          </div>
        </div>
      </div>

      {/* Video */}
      <div
        role="tabpanel"
        aria-labelledby={`${uid}-tab-Video`}
        hidden={tab !== "Video"}
      >
        <div className="panel-body">
          <UpscaleSetup setup={upscale} />
          <MotionSetup motion={motion} />
        </div>
      </div>

      {/* Image */}
      <div
        role="tabpanel"
        aria-labelledby={`${uid}-tab-Image`}
        hidden={tab !== "Image"}
      >
        <div className="panel-body">
          <div className="category-banner">
            <strong>Shared Canvas runtime</strong>
            <p>
              Python 3.12 x64 + shared Vulkan engine prepared by Set up — Canvas 1.2+ required.
              {data?.imageRoot && (
                <>
                  {" "}Folder: <code>{data.imageRoot}</code>
                </>
              )}
            </p>
          </div>
          <UpscaleSetup setup={upscale} />
          <PackageToolbar
            uid={`${uid}-image`}
            label="image models"
            search={searches.Image}
            onSearch={(v) => setSearches((s) => ({ ...s, Image: v }))}
            filter={filters.Image}
            onFilter={(v) => setFilters((f) => ({ ...f, Image: v }))}
          />
          <fieldset className="packages">
            <legend className="sr-only">Image models</legend>
            {!data && !error && <p role="status">Checking image models…</p>}
            {data && filteredImage.length === 0 && (
              <p className="empty-state">No image models match your filter.</p>
            )}
            {filteredImage.map(renderPackageRow)}
          </fieldset>
        </div>
      </div>

      {/* Audio */}
      <div
        role="tabpanel"
        aria-labelledby={`${uid}-tab-Audio`}
        hidden={tab !== "Audio"}
      >
        <div className="panel-body">
          <PackageToolbar
            uid={`${uid}-audio`}
            label="audio models"
            search={searches.Audio}
            onSearch={(v) => setSearches((s) => ({ ...s, Audio: v }))}
            filter={filters.Audio}
            onFilter={(v) => setFilters((f) => ({ ...f, Audio: v }))}
            extra={
              <label className="profile-select">
                <span>Profile</span>
                <select
                  name="profile"
                  value={preset}
                  disabled={busy || !data}
                  onChange={(e) => selectProfile(e.target.value)}
                >
                  {["Minimal", "Recommended", "Complete", "Custom"].map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </label>
            }
          />
          <fieldset className="packages">
            <legend className="sr-only">Audio models</legend>
            {!data && !error && <p role="status">Checking audio models…</p>}
            {data && filteredAudio.length === 0 && (
              <p className="empty-state">No audio models match your filter.</p>
            )}
            {filteredAudio.map(renderPackageRow)}
          </fieldset>
        </div>
      </div>

      {/* 3D */}
      <div
        role="tabpanel"
        aria-labelledby={`${uid}-tab-3D`}
        hidden={tab !== "3D"}
      >
        <div className="panel-body">
          <div className="category-banner category-banner-warn">
            <strong>Forge runtime &amp; terms</strong>
            <p>
              Forge requires a separate PyTorch environment (Vulkan detection does not confirm
              ROCm support). Tencent Hunyuan3D excludes the EU, UK and South Korea (including
              outputs) and requires separate authorization above 1 million monthly active users.
              Review each package’s Details before downloading.
            </p>
          </div>
          <PackageToolbar
            uid={`${uid}-3d`}
            label="3D models"
            search={searches["3D"]}
            onSearch={(v) => setSearches((s) => ({ ...s, "3D": v }))}
            filter={filters["3D"]}
            onFilter={(v) => setFilters((f) => ({ ...f, "3D": v }))}
          />
          <fieldset className="packages">
            <legend className="sr-only">3D models</legend>
            {!data && !error && <p role="status">Checking 3D models…</p>}
            {data && filtered3D.length === 0 && (
              <p className="empty-state">No 3D models match your filter.</p>
            )}
            {filtered3D.map(renderPackageRow)}
          </fieldset>
        </div>
      </div>

      {/* LoRAs */}
      <div
        role="tabpanel"
        aria-labelledby={`${uid}-tab-LoRAs`}
        hidden={tab !== "LoRAs"}
      >
        <div className="panel-body lora-sections">
          <Adapters
            embedded
            active={active && !settings && tab === "LoRAs"}
            refreshSignal={loraRefresh}
          />

          <section className="motion-loras" aria-labelledby={`${uid}-video-loras`}>
            <div className="adapter-head">
              <div>
                <h2 id={`${uid}-video-loras`}>Video LoRAs (Motion · MiniMax H3)</h2>
                <small>Import, search, download and attach video LoRAs inside Veenara Motion.</small>
              </div>
              <button
                type="button"
                disabled={loraLoading}
                onClick={() => setLoraRefresh((n) => n + 1)}
              >
                <RefreshCw size={15} aria-hidden="true" />
                Refresh
              </button>
            </div>

            <div className="path-grid">
              <div className="path-item">
                <small>Manual folder</small>
                <CopyPath path={motionLorasDir} label="Video LoRAs manual folder" />
              </div>
              {motionLoras?.comfyFolder && (
                <div className="path-item">
                  <small>ComfyUI folder</small>
                  <CopyPath path={motionLoras.comfyFolder} label="Video LoRAs ComfyUI folder" />
                </div>
              )}
            </div>

            {loraError && <p role="alert">{loraError}</p>}
            {loraLoading && !motionLoras && <p role="status">Scanning video LoRA folders…</p>}
            {motionLoras && motionLoras.items.length === 0 && !loraError && (
              <p className="empty-state">No .safetensors video LoRAs found yet.</p>
            )}
            {motionLoras && motionLoras.items.length > 0 && (
              <ul className="lora-list">
                {motionLoras.items.map((item) => (
                  <li key={`${item.source}:${item.name}`} className="lora-item">
                    <span className="lora-name">{item.name}</span>
                    <span className="lora-badge">
                      {item.source === "manual" ? "Manual" : "ComfyUI"}
                    </span>
                    <span className="file-size">{formatBytes(item.size)}</span>
                  </li>
                ))}
              </ul>
            )}
            {motionLoras && motionLoras.skipped > 0 && (
              <small className="muted-note">
                Skipped {motionLoras.skipped}{" "}
                {motionLoras.skipped === 1 ? "file" : "files"} (unsupported extension, larger than 2.5 GiB, or linked).
              </small>
            )}
          </section>
        </div>
      </div>

      {/* Runtimes */}
      <div
        role="tabpanel"
        aria-labelledby={`${uid}-tab-Runtimes`}
        hidden={tab !== "Runtimes"}
      >
        <div className="panel-body runtime-sections">
          {runtimePackage && (
            <fieldset className="packages">
              <legend className="runtime-heading">Audio runtime</legend>
              {renderPackageRow(runtimePackage)}
            </fieldset>
          )}

          <div className="runtime-cards">
            <article className="runtime-card">
              <div className="overview-card-head">
                <Film size={18} aria-hidden="true" />
                <h3>Motion runtime</h3>
                <span
                  className={`status-chip ${
                    motion.inventory ? (motionRuntimesReady ? "ok" : "warn") : ""
                  }`}
                >
                  {motion.inventory
                    ? motionRuntimesReady
                      ? "Ready"
                      : "Needs attention"
                    : "Not checked"}
                </span>
              </div>
              <p>
                <code>sd-cli.exe 400a530</code> (Vulkan:{" "}
                {sdFile ? (sdFile.ready ? "ready" : "missing") : "unknown"}) ·{" "}
                <code>ffmpeg.exe / ffprobe.exe</code> (
                {ffFiles.length === 2
                  ? ffFiles.every((f) => f.ready)
                    ? "ready"
                    : "missing"
                  : "unknown"}
                )
              </p>
              <button type="button" onClick={() => setTab("Video")}>
                Manage in Video <ChevronRight size={15} aria-hidden="true" />
              </button>
            </article>

            <article className="runtime-card">
              <div className="overview-card-head">
                <ImageIcon size={18} aria-hidden="true" />
                <h3>Canvas runtime</h3>
                <span className="status-chip">Canvas 1.2+</span>
              </div>
              <p>
                Python 3.12 x64 + shared Vulkan engine, prepared automatically when you run Set up
                for any image model.
              </p>
              <button type="button" onClick={() => setTab("Image")}>
                Manage in Image <ChevronRight size={15} aria-hidden="true" />
              </button>
            </article>
          </div>

          <section className="storage-card" aria-labelledby={`${uid}-storage`}>
            <h2 id={`${uid}-storage`}>Storage locations</h2>
            <ul className="runtime-list">
              <li className="storage-row">
                <small>Audio &amp; 3D models</small>
                <CopyPath
                  path={data?.root}
                  label="Audio and 3D models path"
                  placeholder="Loading…"
                />
              </li>
              <li className="storage-row">
                <small>Image models (Canvas)</small>
                <CopyPath
                  path={data?.imageRoot}
                  label="Image models path"
                  placeholder="Loading…"
                />
              </li>
              <li className="storage-row">
                <small>Video models (Motion)</small>
                <CopyPath path={motionModelsDir} label="Video models path" />
              </li>
              <li className="storage-row">
                <small>Video runtimes (Motion)</small>
                <CopyPath path={motionRuntimesDir} label="Video runtimes path" />
              </li>
              <li className="storage-row">
                <small>Video LoRAs (Motion)</small>
                <CopyPath path={motionLorasDir} label="Video LoRAs path" />
              </li>
            </ul>
          </section>
        </div>
      </div>

      {/* Contextual sticky bottom action bar — completely hidden when idle & empty */}
      {showActionBar && (
        <div className="model-actionbar" role="region" aria-label="Selected model actions">
          <div className="model-actionbar-main">
            <small role="status">
              {batch.length > 0
                ? `${batch.length} selected · ${
                    total > 0 ? `${formatBytes(total)} to download` : "ready to verify"
                  }`
                : status || ""}
            </small>
            <div className="model-actionbar-buttons">
              {batch.length > 0 && !progress && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setSelected([]);
                    setPreset("Minimal");
                  }}
                >
                  Clear
                </button>
              )}
              {batch.length > 0 && !split && batch.every((p) => p.found) && (
                <button
                  type="button"
                  disabled={busy || !batch.length}
                  onClick={() => prepare(false)}
                >
                  <ShieldCheck size={15} aria-hidden="true" />
                  Verify offline
                </button>
              )}
              {batch.length > 0 && (batch.some((p) => p.image || !p.found) || split) && (
                <button
                  type="button"
                  className="primary"
                  disabled={busy || !batch.length || lowSpace}
                  onClick={() => prepare(true)}
                >
                  <Download size={15} aria-hidden="true" />
                  Set up
                </button>
              )}
              {batch.length === 0 && !progress && (error || status) && (
                <button
                  type="button"
                  className="icon-dismiss"
                  aria-label="Dismiss message"
                  onClick={() => {
                    setError("");
                    setStatus("");
                  }}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
          {lowSpace && (
            <p role="alert">
              Not enough free space. Free up disk space or choose fewer packages.
            </p>
          )}
          {split && (
            <p className="actionbar-note">
              Set up will copy existing transcription files into the new download folder so Sound
              can use them together.
            </p>
          )}
          {progress && (
            <div className="transfer">
              <div className="row">
                <p>
                  {progress.stage}
                  {progress.total > 0
                    ? ` · ${progress.file} · ${formatBytes(progress.bytes)} / ${formatBytes(progress.total)}`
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
                  <Pause size={15} aria-hidden="true" />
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
          {batch.length > 0 && status && <p role="status">{status}</p>}
        </div>
      )}
    </main>
  );
}

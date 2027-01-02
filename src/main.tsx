import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Channel, invoke } from "@tauri-apps/api/core";
import {
  ArrowUpRight,
  Boxes,
  ListOrdered,
  LayoutGrid,
  LibraryBig,
  NotebookPen,
  Settings,
  Download,
  Wrench,
  Trash2,
  History,
  ArrowUpCircle,
  HardDriveDownload,
  CloudDownload,
  BookOpen,
  PackageOpen,
  ShieldCheck,
  Info,
  RefreshCw,
  X,
} from "lucide-react";
import { version } from "../package.json";
import { Models, type ModelsTab } from "./Models";
import motionIcon from "./motion.svg";
import { Library } from "./Library";
import { PromptLibrary } from "./PromptLibrary";
import { useStudioUpdates } from "./StudioUpdates";
import { useStudioHelp } from "./Help";
import { EngineQueue, required } from "./EngineQueue";
import "./studio.css";
import "./help.css";

const products = {
  film: {
    name: "Veenara Film",
    icon: "/film.svg",
  },
  sound: {
    name: "Veenara Sound",
    icon: "/sound.png",
  },
  worlds: {
    name: "Veenara Worlds",
    icon: "/worlds.png",
  },
  forge: {
    name: "Veenara Forge",
    icon: "/forge.svg",
  },
  canvas: {
    name: "Veenara Canvas",
    icon: "/canvas.png",
  },
  motion: {
    name: "Veenara Motion",
    icon: motionIcon,
  },
};
type ProductId = keyof typeof products;
const operations = {
  Install: "Install",
  Update: "Update",
  Repair: "Repair",
  Download: "Save installer",
  Rollback: "Roll back",
  Uninstall: "Uninstall",
};
const operationIcons = {
  Install: Download,
  Update: ArrowUpCircle,
  Repair: Wrench,
  Download: HardDriveDownload,
  Rollback: History,
  Uninstall: Trash2,
};
type Plan = {
  action: keyof typeof operations;
  version: string;
  size: number;
  cached: boolean;
};
type Progress = { stage: string; bytes: number; total: number };
type Entry = {
  id: ProductId;
  installation: { name: string; path: string; version: string | null } | null;
  management:
    | { Ok: { latest: string | null; external: boolean; plans: Plan[] }; Err?: never }
    | { Err: string; Ok?: never };
};
type Request = { id: ProductId; plan: Plan };
const size = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MiB`;

function Confirmation({
  request: { id, plan },
  dismiss,
  accept,
}: {
  request: Request;
  dismiss: () => void;
  accept: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const { action, version, cached } = plan;
  const ActionIcon = operationIcons[action];
  const name = products[id].name;
  return (
    <dialog ref={ref} aria-labelledby="confirmation" onClose={dismiss}>
      <h1 id="confirmation">
        {action === "Download"
          ? "Save installer for"
          : action === "Rollback"
            ? "Roll back to"
            : operations[action]}{" "}
        {name} v{version}?
      </h1>
      {action === "Download" ? (
        <p>
          Save a verified copy for offline installation or repair. Setup won’t
          run.
        </p>
      ) : (
        <p>
          Save your work and close the editor first. Studio keeps projects,
          settings and model files in their existing locations.
        </p>
      )}
      {action !== "Uninstall" && required[id] !== undefined &&
        version.localeCompare(required[id], undefined, { numeric: true }) <
          0 && (
          <p className="notice">
            This version runs outside the shared queue. For one heavy task at a
            time, import the offline kit and install {name} {required[id]} or
            later.
          </p>
        )}
      {action === "Uninstall" && (
        <p>
          Only the application will be removed. You’ll need to reinstall it to
          open your work.
        </p>
      )}
      {action === "Rollback" && (
        <p>
          Studio will remove the current version and install the earlier one.
          Back up projects first: older editors may not read newer formats.
        </p>
      )}
      {action === "Repair" && (
        <p>
          Setup will reinstall the same version to replace missing or damaged
          application files.
        </p>
      )}
      {action !== "Uninstall" && (
        <p>
          {cached
            ? "Studio will verify the cached installer before use."
            : `Download ${size(plan.size)} from GitHub and verify the publisher manifest and SHA-256 checksum.`}
        </p>
      )}
      <form method="dialog" className="row">
        <button autoFocus>Cancel</button>
        <button
          type="button"
          className={action === "Uninstall" ? "danger" : "primary"}
          onClick={() => {
            ref.current?.close();
            accept();
          }}
        >
          <ActionIcon size={16} aria-hidden="true" />
          {operations[action]}
        </button>
      </form>
    </dialog>
  );
}

function Artwork({ id }: { id: ProductId }) {
  return (
    <div className="art" aria-hidden="true">
      <svg viewBox="0 0 460 145" preserveAspectRatio="xMidYMid slice">
        {id === "motion" ? (
          <>
            <defs>
              <linearGradient id="motion-glow" x2="1" y2="1">
                <stop stopColor="#201c49" />
                <stop offset=".55" stopColor="#5342a8" />
                <stop offset="1" stopColor="#126767" />
              </linearGradient>
            </defs>
            <rect width="460" height="145" fill="url(#motion-glow)" />
            {Array.from({ length: 9 }, (_, i) => (
              <path key={i} d="M0 22 Q0 12 10 18 L88 65 Q100 72 88 79 L10 126 Q0 132 0 122 Z"
                transform={`translate(${140 + i * 18} 0)`}
                stroke="#aaffe9" fill={i === 8 ? "#65e6ce" : "none"} opacity={(i + 1) / 9} />
            ))}
          </>
        ) : id === "canvas" ? (
          <image href="/canvas-landscape.webp" width="460" height="145" preserveAspectRatio="xMidYMid slice" />
        ) : id === "forge" ? (
          <>
            <defs>
              <linearGradient id="forge-glow" x2="1" y2="1">
                <stop stopColor="#261b38" />
                <stop offset="1" stopColor="#b34826" />
              </linearGradient>
              <pattern id="forge-grid" width="72" height="40" patternUnits="userSpaceOnUse">
                <path d="M0 0L72 40M0 40L72 0" stroke="#ffc17c" opacity=".25" />
              </pattern>
            </defs>
            <rect width="460" height="145" fill="url(#forge-glow)" />
            <rect width="460" height="145" fill="url(#forge-grid)" />
            <path d="M270 50l54-30 54 30-54 30z" fill="#ffdc8a" />
            <path d="M270 50l54 30v50l-54-30z" fill="#ff9151" />
            <path d="M378 50l-54 30v50l54-30z" fill="#d45134" />
          </>
        ) : id !== "sound" ? (
          <>
            <defs>
              <linearGradient id={`sky-${id}`} x2="0" y2="1">
                <stop stopColor="#392867" />
                <stop offset=".6" stopColor="#b176bd" />
                <stop offset="1" stopColor="#ffba83" />
              </linearGradient>
            </defs>
            <rect width="460" height="145" fill={`url(#sky-${id})`} />
            <circle cx="322" cy="78" r="44" fill="#ffda98" />
            <path
              fill="#885ba3"
              d="M0 68L77 48 100 65 124 61 202 100 246 70 290 99 360 74 390 80 460 43V145H0Z"
            />
            <path
              fill="#523b81"
              d="M0 80L146 48 182 72 195 70 240 103 301 118 397 62 425 69 460 48V145H0Z"
            />
            <path
              fill="#241f49"
              d="M0 58L70 71 87 67 175 103 257 129 304 128 360 111 389 89 405 91 460 68V145H0Z"
            />
            <path
              d="M237 44q7 -2 11 4q2 -7 10 -8m-44 14q4 -2 8 2q2 -5 7 -6"
              stroke="#302453"
              strokeWidth="2"
              fill="none"
            />
          </>
        ) : (
          <>
            <rect width="460" height="145" fill="#093e45" />
            {Array.from({ length: 32 }, (_, i) => (
              <path
                key={i}
                d={`M-10 ${68 + i} C100 ${-10 + i * 4} 160 ${185 - i * 4} 236 ${77 + i} S345 ${-46 + i * 5} 480 ${64 + i}`}
                fill="none"
                stroke={i < 16 ? "#50e3b7" : "#bbf9cb"}
                strokeWidth="1.1"
                opacity=".67"
              />
            ))}
            {Array.from({ length: 58 }, (_, i) => {
              const height =
                3 + 40 * Math.sin(i * 0.18) ** 2 * Math.cos(i * 1.2) ** 2;
              return (
                <path
                  key={i}
                  d={`M${112 + i * 6} ${73 - height}v${height * 2}`}
                  stroke="#ddffef"
                  opacity=".52"
                  strokeWidth="2"
                />
              );
            })}
          </>
        )}
      </svg>
      <span>
        <img src={products[id].icon} alt="" width={58} height={58} />
      </span>
    </div>
  );
}

function Studio() {
  const [collapsed, setCollapsed] = useState(() => {
    const saved = localStorage.getItem("sidebarCollapsed");
    return saved === null ? window.innerWidth < 990 : saved === "true";
  });
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";
  const [page, setPage] = useState<
    "Applications" | "AI models" | "Library" | "Prompt Library" | "Settings" | "Queue"
  >(() => {
    const saved = localStorage.getItem("startPage");
    return saved === "AI models" ||
      saved === "Library" ||
      saved === "Engine queue"
      ? saved === "Engine queue"
        ? "Queue"
        : saved
      : "Applications";
  });
  useEffect(() => {
    document.title = `${page} | Veenara Studio`;
    window.scrollTo(0, 0);
  }, [page]);
  const about = useRef<HTMLDialogElement>(null);
  const [modelsTab, setModelsTab] = useState<ModelsTab>("Overview");
  const help = useStudioHelp(page);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [busy, setBusy] = useState<string | null>("scan");
  const updates = useStudioUpdates(!!busy, setBusy);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [request, setRequest] = useState<Request | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [checks, setChecks] = useState<string[]>([]);
  const [offline, setOffline] = useState<string[]>([]);
  const [setup, setSetup] = useState(false);
  const [backup, setBackup] = useState(false);
  const working =
    busy === "models"
      ? "AI models"
      : busy === "library"
        ? "Library"
        : busy
          ? "Applications"
          : null;
  function navigate(next: typeof page) {
    setPage(next);
    setBackup(false);
    setSetup(false);
  }

  async function scan(online = false) {
    setOffline([]);
    setBusy(online ? "check" : "scan");
    setError("");
    setMessage("");
    setChecks([]);
    try {
      if (online) {
        const [editors] = await Promise.all([invoke<string[]>("check_updates"), updates.check()]);
        setChecks(editors);
      }
      const apps = await invoke<Entry[]>("inventory");
      setEntries(apps);
      if (online) setMessage("Update check complete");
    } catch (e) {
      setError(`Could not check installations. ${String(e)}`);
    } finally {
      setBusy(null);
    }
  }
  useEffect(() => {
    void scan();
  }, []);

  async function checkLocal(importKit: boolean) {
    setBusy(importKit ? "kit" : "offline");
    setError("");
    setChecks([]);
    setOffline([]);
    const progress = new Channel<Progress>();
    progress.onmessage = setProgress;
    try {
      const report = await invoke<string[]>("offline_setup", {
        importKit,
        progress,
      });
      if (!report.length) return;
      setOffline(report);
      setEntries(await invoke<Entry[]>("inventory"));
      setMessage(
        importKit
          ? "Kit ready. Install or update each editor below."
          : "Offline check complete · No downloads",
      );
    } catch (e) {
      setError(String(e));
    } finally {
      progress.onmessage = () => {};
      setProgress(null);
      setBusy(null);
    }
  }

  async function manage({ id, plan }: Request) {
    setOffline([]);
    setRequest(null);
    setBusy("manage");
    setError("");
    setChecks([]);
    setMessage(
      `${operations[plan.action]} · ${products[id].name} v${plan.version}`,
    );
    const channel = new Channel<Progress>();
    channel.onmessage = setProgress;
    try {
      setMessage(
        await invoke<string>("manage_app", { id, plan, progress: channel }),
      );
    } catch (e) {
      setMessage("");
      setError(String(e));
    } finally {
      channel.onmessage = () => {};
      setProgress(null);
      try {
        setEntries(await invoke<Entry[]>("inventory"));
      } catch (e) {
        setError((previous) => `${previous} Refresh failed: ${String(e)}`);
      }
      setBusy(null);
    }
  }

  async function open(id: ProductId) {
    setBusy(id);
    setError("");
    try {
      const name = await invoke<string>("launch", { id });
      setMessage(`Started ${name}`);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <nav
        className={collapsed ? "sidebar collapsed" : "sidebar"}
        aria-label="Studio"
      >
        <button
          className="brand"
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-expanded={!collapsed}
          onClick={() => {
            setCollapsed(!collapsed);
            localStorage.setItem("sidebarCollapsed", String(!collapsed));
          }}
        >
          <img src="/studio.svg" alt="" width="36" height="36" />
          {!collapsed && (
            <span>
              Veenara Studio<small>by OpenSchooler</small>
            </span>
          )}
        </button>
        {(
          [
            ["Applications", LayoutGrid],
            ["Library", LibraryBig],
            ["Prompt Library", NotebookPen],
            ["AI models", Boxes],
            ["Queue", ListOrdered],
            ["Settings", Settings],
          ] as const
        ).map(([name, Icon]) => (
          <button
            key={name}
            aria-label={name}
            title={collapsed ? name : undefined}
            className={name === "Settings" ? "preferences" : undefined}
            aria-current={page === name ? "page" : undefined}
            onClick={() => navigate(name)}
          >
            <Icon size={21} aria-hidden="true" />
            {!collapsed && name}
            {name === "Applications" && updates.ready && (
              <ArrowUpCircle size={16} aria-label="Studio update ready" />
            )}
            {working === name && (
              <span
                className="working"
                aria-label="In progress"
                role="status"
              />
            )}
          </button>
        ))}
        <button
          type="button"
          aria-label="Help"
          title={collapsed ? "Help" : undefined}
          aria-haspopup="dialog"
          onClick={help.open}
        >
          <BookOpen size={21} aria-hidden="true" /> {!collapsed && "Help"}
        </button>
        <button
          onClick={() => about.current?.showModal()}
          aria-label="About"
          title={collapsed ? "About" : undefined}
          aria-haspopup="dialog"
        >
          <Info size={21} aria-hidden="true" /> {!collapsed && "About"}
        </button>
      </nav>
      {page === "Queue" && (
        <EngineQueue
          help={help.icon("Queue")}
          updates={() => navigate("Applications")}
          editors={entries.map((e) => ({
            id: e.id,
            version: e.installation?.version,
          }))}
        />
      )}
      {page === "Prompt Library" && <PromptLibrary />}
      <Library
        active={page === "Library"}
        help={help.icon("Library")}
        backup={backup}
        waiting={!!busy && busy !== "library"}
        setBackup={setBackup}
        busy={!!busy}
        setBusy={setBusy}
      />
      <Models
        studioUpdates={updates.settings}
        tab={modelsTab}
        setTab={setModelsTab}
        active={page === "AI models" || page === "Settings"}
        help={help.icon(page)}
        goSetup={() => {
          navigate("Applications");
          setSetup(true);
        }}
        goBackup={() => {
          navigate("Library");
          setBackup(true);
        }}
        goModels={() => navigate("AI models")}
        goQueue={() => navigate("Queue")}
        settings={page === "Settings"}
        setBusy={setBusy}
        busy={!!busy}
        sound={entries.some((e) => e.id === "sound" && e.installation)}
      />
      <main className="wrap applications" hidden={page !== "Applications"}>
        <div className="row page-head">
          <div className="row">
            <h1>Applications</h1>
            {help.icon("Applications")}
            {!!entries.length && (
              <small>{entries.filter((entry) => entry.installation).length} of {Object.keys(products).length} installed</small>
            )}
          </div>
          <div className="row tools">
            <button
              className="icon"
              title="Refresh"
              aria-label="Refresh"
              disabled={!!busy}
              onClick={() => scan()}
            >
              <RefreshCw size={17} />
            </button>
            <button aria-expanded={setup} onClick={() => setSetup(!setup)}>
              <PackageOpen size={16} />
              Offline setup
            </button>
            <button disabled={!!busy} onClick={() => scan(true)}>
              <CloudDownload size={18} />
              {busy === "check" ? "Checking…" : "Check for updates"}
            </button>
          </div>
        </div>
        {updates.banner}
        {busy === "scan" && !entries.length ? (
          <p role="status">Checking installed editors…</p>
        ) : (
          message && <p role="status">{message}</p>
        )}
        {(setup || entries.some((e) => !e.installation)) && (
          <section className="offline-setup" aria-label="Offline setup">
            <div className="row">
              <div className="row">
                <button disabled={!!busy} onClick={() => checkLocal(true)}>
                  <PackageOpen size={16} />
                  Import offline kit
                </button>
                {setup && (
                  <button disabled={!!busy} onClick={() => checkLocal(false)}>
                    <ShieldCheck size={16} />
                    Check offline setup
                  </button>
                )}
              </div>
            </div>
            {offline.length > 0 && (
              <div className="notice" role="status">
                {offline.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            )}
          </section>
        )}
        {checks.length > 0 && (
          <p className="notice" role="status">
            GitHub · {checks.join(" · ")}
          </p>
        )}
        {progress && (
          <div className="notice">
            <span role="status">{progress.stage}</span>{" "}
            {progress.bytes > 0 && size(progress.bytes)}
            <progress
              aria-label={progress.stage}
              value={
                progress.stage === "Downloading" ||
                (busy === "kit" && progress.total > 0)
                  ? progress.bytes
                  : undefined
              }
              max={progress.total || 1}
            />
            <small>Keep Studio open until the operation finishes.</small>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        <ul>
          {entries.map(({ id, installation: app, management }) => {
            const { name } = products[id];
            const plans = management.Ok?.plans ?? [];
            const candidates = plans.filter(
              (p) => p.action === "Install" || p.action === "Update",
            );
            const preferred = candidates.find((p) => p.cached) ?? candidates[0];
            const button = (plan: Plan, primary = false) => {
              const label = operations[plan.action];
              const Icon = operationIcons[plan.action];
              const showVersion = [
                "Install",
                "Update",
                "Rollback",
                "Download",
              ].includes(plan.action);
              return (
                <button
                  key={`${plan.action}-${plan.version}`}
                  disabled={!!busy}
                  className={
                    primary
                      ? "primary"
                      : plan.action === "Uninstall"
                        ? "remove"
                        : ""
                  }
                  aria-label={`${label} ${name} v${plan.version}`}
                  onClick={() => setRequest({ id, plan })}
                >
                  <Icon size={16} aria-hidden="true" />
                  {label}
                  {showVersion &&
                    (plan.action !== "Install" || plan !== preferred) &&
                    ` v${plan.version}`}
                  {plan.cached &&
                    (plan.action === "Install" || plan.action === "Update") &&
                    " · Offline"}
                </button>
              );
            };
            return (
              <li key={id} className={id}>
                <Artwork id={id} />
                <div className="body">
                  <div className="row launch-row">
                    <div>
                      <h2>{name}</h2>
                      <span className={app ? "installed" : ""}>
                        {app
                          ? app.version
                            ? `v${app.version}`
                            : "Installed"
                          : "Not installed"}
                      </span>
                    </div>
                    {app && (
                      <button
                        className="primary"
                        disabled={!!busy}
                        aria-label={`Open ${app.name}`}
                        onClick={() => open(id)}
                      >
                        {busy === id ? "Starting…" : "Open"}{" "}
                        <ArrowUpRight size={18} />
                      </button>
                    )}
                    {!app && preferred && button(preferred, true)}
                  </div>
                  {app && preferred && (
                    <div className="updates">{button(preferred)}</div>
                  )}
                  {id === "canvas" && <>
                    <p>Set up image models and browse LoRAs from Hugging Face and Civitai Red.</p>
                    <button type="button" onClick={() => {
                      setModelsTab("Image");
                      navigate("AI models");
                    }}>
                      <Boxes size={16} /> Canvas model setup
                    </button>
                  </>}
                  {id === "motion" && <>
                    <p>Generate video from text, animate an image or use a video reference. Native Vulkan runs locally without ComfyUI.</p>
                    <button type="button" onClick={() => {
                      setModelsTab("Video");
                      navigate("AI models");
                    }}>
                      <Boxes size={16} /> Motion models &amp; tools
                    </button>
                  </>}
                  {management.Err && <p>{management.Err}</p>}
                  {management.Ok?.latest === null && (
                    <p>No signed installer found. Check for updates or import a kit that includes {name}.</p>
                  )}
                  {(app || plans.length > 0) && <details>
                    <summary>Manage</summary>
                    {app && (
                      <>
                        {app.name !== name && <p>Legacy edition: {app.name}</p>}
                        <code>{app.path}</code>
                      </>
                    )}
                    {management.Ok?.external ? (
                      <p>
                        Use Windows Settings → Apps → Installed apps to manage
                        this installation.
                      </p>
                    ) : (
                      <div className="row tools">
                        {plans
                          .filter(
                            (p) => p !== preferred && p.action !== "Uninstall",
                          )
                          .map((p) => button(p))}
                      </div>
                    )}
                    {plans.some((p) => p.cached) && (
                      <p>
                        Cached:{" "}
                        {[
                          ...new Set(
                            plans
                              .filter((p) => p.cached)
                              .map((p) => `v${p.version}`),
                          ),
                        ].join(", ")}{" "}
                        · Verified again before setup
                      </p>
                    )}
                    {app && (
                      <div className="uninstall">
                        {plans.some((p) => p.action === "Uninstall") ? (
                          plans
                            .filter((p) => p.action === "Uninstall")
                            .map((p) => button(p))
                        ) : (
                          <button
                            className="remove"
                            disabled={!!busy}
                            aria-label={`Uninstall ${app.name} in Windows Settings`}
                            onClick={() =>
                              invoke("windows_apps").catch((e) =>
                                setError(String(e)),
                              )
                            }
                          >
                            <Trash2 size={16} />
                            Uninstall in Windows
                          </button>
                        )}
                      </div>
                    )}
                  </details>}
                </div>
              </li>
            );
          })}
        </ul>
      </main>
      {request && (
        <Confirmation
          request={request}
          dismiss={() => setRequest(null)}
          accept={() => manage(request)}
        />
      )}
      <dialog ref={about} aria-labelledby="about-title">
        <div className="row">
          <h1 id="about-title">Veenara Studio · {version}</h1>
          {help.icon("About")}
          <button aria-label="Close" onClick={() => about.current?.close()}>
            <X size={20} />
          </button>
        </div>
        <p>
          OpenSchooler’s launcher for Film, Sound, Worlds, Forge, Canvas and Motion. Refresh checks this PC.
          Manage automatic Studio downloads in Settings. Check for updates contacts GitHub
          for Studio and its editors.
        </p>
        <hr />
        <strong lang="sa">॥ श्री सरस्वत्यै नमः ॥</strong>
        <p>
          Dedicated to Maa Saraswati, goddess of knowledge, wisdom, music and
          creative expression.
        </p>
      </dialog>
      {help.dialogs}
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Studio />);

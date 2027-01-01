import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Pause, Play, X } from "lucide-react";
import "./queue.css";

type Job = {
  id: number;
  app: string;
  engine: string;
  state: string;
  created: number;
  started: number | null;
  ended: number | null;
  progress: number | null;
};
type State = { engines: string[]; holds: string[]; jobs: Job[] };
const appName = (j: Job) =>
  j.app.replace("veenara-", "").replace(/^./, (c) => c.toUpperCase());
const time = (s: number) => new Date(s * 1000).toLocaleString();
export const required: Record<string, string> = {
  film: "0.96.1",
  sound: "0.16.1",
  worlds: "1.0.0",
  motion: "0.2.0",
};
export function EngineQueue({
  editors,
  help,
  updates,
}: {
  help: React.ReactNode;
  updates: () => void;
  editors: { id: string; version?: string | null }[];
}) {
  const [data, set] = useState<State>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const seq = useRef(0);
  async function refresh(action = "list", name?: string, id?: number) {
    const n = ++seq.current;
    if (action !== "list") {
      wait(true);
      fail("");
    }
    try {
      const result = await invoke<State>("engine_queue", { action, name, id });
      if (n === seq.current) set(result);
    } catch (e) {
      fail(String(e));
    } finally {
      if (action !== "list") wait(false);
    }
  }
  useEffect(() => {
    if (busy) return;
    let stopped = false;
    let timer: number;
    async function poll() {
      if (!document.hidden) await refresh();
      if (!stopped) timer = window.setTimeout(poll, 1500);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [busy]);
  const active = data?.jobs.filter((j) => !j.ended) ?? [];
  const history = data?.jobs.filter((j) => j.ended) ?? [];
  const paused = data?.holds.includes("*");
  const running = active.find((j) => j.state === "running");
  const older = editors.filter(
    (e) =>
      required[e.id] !== undefined && e.version !== undefined &&
      (!e.version ||
        e.version.localeCompare(required[e.id], undefined, { numeric: true }) <
          0),
  );
  function toggle(name: string) {
    const held = data?.holds.includes(name);
    const action = held ? "Resume" : "Pause";
    return (
      <button
        disabled={busy || !data}
        aria-label={`${action} ${name === "*" ? "queue" : name}`}
        onClick={() => refresh(held ? "resume" : "pause", name)}
      >
        {held ? <Play size={16} /> : <Pause size={16} />}
        {action}
        {name === "*" ? " queue" : ""}
      </button>
    );
  }
  return (
    <main className="wrap engines">
      <div className="row page-head">
        <div className="row">
          <h1>Queue</h1>
          {help}
        </div>
        {toggle("*")}
      </div>
      {older.length > 0 && (
        <div className="notice row">
          <span>
            Update{" "}
            {older
              .map(({ id }) => id[0].toUpperCase() + id.slice(1))
              .join(" and ")}{" "}
            to share the queue.
          </span>
          <button onClick={updates}>Applications</button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <section>
        <h2 role="status">
          {!data
            ? "Checking queue…"
            : paused
              ? "Queue paused"
              : running
                ? `${running.engine} running`
                : active.length
                  ? "Waiting for engines"
                  : "No jobs running"}
        </h2>
        {(paused || active.length > 0) && (
          <p>
            {paused
              ? "Active work can finish. Waiting jobs start after you resume."
              : active.length
                ? "Cancel active work in the editor that started it."
                : null}
          </p>
        )}
        {active.map((j) => (
          <div className="row task" key={j.id}>
            <div>
              <strong>
                #{j.id} · {j.engine}
              </strong>
              <small>
                {appName(j)} · {time(j.created)}
              </small>
            </div>
            {j.state === "running" ? (
              <span>{j.progress === null ? "Running" : `${j.progress}%`}</span>
            ) : (
              <>
                <span>
                  {paused || data?.holds.includes(j.engine)
                    ? "Paused"
                    : "Waiting"}
                </span>
                <button
                  disabled={busy}
                  aria-label={`Cancel job ${j.id}`}
                  onClick={() => refresh("cancel", undefined, j.id)}
                >
                  <X size={15} />
                  Cancel
                </button>
              </>
            )}
            {j.state === "running" && j.progress !== null && (
              <progress
                aria-label={`${j.engine} progress`}
                value={j.progress}
                max={100}
              />
            )}
          </div>
        ))}
      </section>
      <details>
        <summary>
          Manage engines{" "}
          {data?.holds.some((h) => h !== "*") &&
            ` · ${data.holds.filter((h) => h !== "*").length} paused`}
        </summary>
        <p>
          Pausing an engine holds its next tasks. Other engines can continue.
          {" "}Motion H3 covers native Vulkan jobs. ComfyUI has its own queue.
        </p>
        <div className="engine-list">
          {data?.engines.map((name) => (
            <div key={name} className="row task">
              <strong>{name}</strong>
              {toggle(name)}
            </div>
          ))}
        </div>
      </details>
      {["attention", "history"].map((group) => {
        const attention = group === "attention";
        const items = history.filter(
          (j) => ["failed", "interrupted"].includes(j.state) === attention,
        );
        if (!items.length) return null;
        return (
          <details key={group} open={attention}>
            <summary>
              {attention ? "Failed or interrupted" : "History"} · {items.length}
            </summary>
            {items.map((j) => (
              <div className="row task" key={j.id}>
                <div>
                  <strong>
                    #{j.id} · {j.engine}
                  </strong>
                  <small>
                    {appName(j)} · {time(j.ended!)}
                    {j.started !== null
                      ? ` · ${Math.max(0, j.ended! - j.started)}s`
                      : ""}
                  </small>
                </div>
                <span className={j.state}>{j.state}</span>
              </div>
            ))}
          </details>
        );
      })}
    </main>
  );
}

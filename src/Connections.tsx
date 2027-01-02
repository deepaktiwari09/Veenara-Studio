import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Copy, RefreshCw } from "lucide-react";

type State = {
  worlds: string;
  worldsInstalled: boolean;
  forge: string;
  forgeInstalled: boolean;
  canvas: string;
  canvasInstalled: boolean;
  motion: string;
  motionInstalled: boolean;
  film: boolean;
  projects: boolean;
  prompts: boolean;
  sound: boolean;
  background: boolean;
  filmStatus: string;
  soundStatus: string;
  config: string;
  warning?: string;
};
export function Connections({ busy }: { busy: boolean }) {
  const [data, set] = useState<State>();
  const [error, fail] = useState("");
  const [pending, wait] = useState(false);
  const [copied, copy] = useState(false);
  async function refresh(setting?: string, enabled?: boolean) {
    wait(true);
    fail("");
    try {
      set(await invoke<State>("connections", { setting, enabled }));
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    if (pending || busy) return;
    const update = () => void refresh();
    window.addEventListener("focus", update);
    return () => window.removeEventListener("focus", update);
  }, [pending, busy]);
  return (
    <div className="connections">
      <div className="row">
        <h2>Local MCP access</h2>
        <button disabled={pending || busy} onClick={() => refresh()}>
          <RefreshCw size={16} />
          Check status
        </button>
      </div>
      <p>
        Connect one local assistant to your editors. Studio’s window can stay
        closed.
      </p>
      {data && (
        <>
          {(["film", "sound", "background", "projects", "prompts"] as const).map((key) => {
            const status =
              key === "background" || key === "projects" || key === "prompts"
                ? ""
                : data[`${key}Status`];
            return (
              <label key={key}>
                <input
                  type="checkbox"
                  role="switch"
                  {...{ switch: "" }}
                  checked={data[key]}
                  disabled={
                    busy ||
                    pending ||
                    (!data[key] && status === "Not installed")
                  }
                  onChange={(e) => refresh(key, e.target.checked)}
                />
                <span>
                  {key === "film"
                    ? "Film live tools"
                    : key === "sound"
                      ? "Sound local clients"
                      : key === "projects"
                        ? "Approved project timing"
                        : key === "prompts" ? "Prompt Library" : "Launch editors minimized when needed"}
                  <small>
                    {key === "film"
                      ? "Connected clients can read and edit Film projects through Studio."
                      : key === "sound"
                        ? "Uses Sound’s own access switch. Existing job and microphone approvals apply."
                        : key === "projects"
                          ? "Share approved timing maps and asset references with local MCP clients. Drafts stay private."
                          : key === "prompts" ? "Allow local MCP clients to read prompts, presets and model cards and compose text without generating media." : "Reuse open editors. Restore a minimized editor from Applications to review jobs."}
                  </small>
                </span>
                {status && <small>{status}</small>}
              </label>
            );
          })}
          <label>
            <span>
              Worlds · standalone tools
              <small>
                {data.worldsInstalled
                  ? "Works with the editor closed. Editing allows validated changes to saved worlds."
                  : "Install Worlds 0.14 or later to connect."}
              </small>
            </span>
            <select
              aria-label="Worlds MCP access"
              disabled={pending || busy}
              value={data.worlds}
              onChange={(e) => refresh("worlds:" + e.target.value, true)}
            >
              <option value="off">Off</option>
              <option value="read">Inspect and preview</option>
              <option value="edit">Inspect and edit</option>
            </select>
          </label>
          <label htmlFor="forge-access">
            <span>
              <span id="forge-access-name">Forge · standalone tools</span>
              <small id="forge-access-hint">
                {data.forgeInstalled
                  ? "Read access shows capabilities, jobs and output paths. Edit access also allows starting and cancelling jobs with Forge closed."
                  : "Install Forge to connect."}
              </small>
            </span>
            <select
              id="forge-access"
              aria-labelledby="forge-access-name"
              aria-describedby="forge-access-hint"
              disabled={pending || busy}
              value={data.forge}
              onChange={(e) => refresh("forge:" + e.target.value, true)}
            >
              <option value="off">Off</option>
              <option value="read">Read only</option>
              <option value="edit">Read and edit</option>
            </select>
          </label>
          <label htmlFor="canvas-access">
            <span>
              <span id="canvas-access-name">Canvas · image tools</span>
              <small id="canvas-access-hint">
                {data.canvasInstalled
                  ? "Read includes images, prompts, drafts and installed LoRAs across projects. Edit allows online adapter searches and downloads, stack changes, draft changes, generation, cancellation, imports, exports and Forge handoff. Shared with Canvas → Connections."
                  : "Install Canvas and complete its runtime setup to connect."}
              </small>
            </span>
            <select
              id="canvas-access"
              aria-labelledby="canvas-access-name"
              aria-describedby="canvas-access-hint"
              disabled={pending || busy || (!data.canvasInstalled && data.canvas === "off")}
              value={data.canvas}
              onChange={(e) => refresh("canvas:" + e.target.value, true)}
            >
              <option value="off">Off</option>
              <option value="read">Read only</option>
              <option value="edit">Read and edit</option>
            </select>
          </label>
          <label htmlFor="motion-access">
            <span>
              <span id="motion-access-name">Motion · video tools</span>
              <small id="motion-access-hint">
                {data.motionInstalled
                  ? "Read includes capabilities, jobs, logs, output paths and installed video LoRAs. Edit also allows starting and canceling native H3 video jobs with Motion closed."
                  : "Install Motion 0.4.0 or later to connect."}
              </small>
            </span>
            <select
              id="motion-access"
              aria-labelledby="motion-access-name"
              aria-describedby="motion-access-hint"
              disabled={pending || busy || (!data.motionInstalled && data.motion === "off")}
              value={data.motion}
              onChange={(e) => refresh("motion:" + e.target.value, true)}
            >
              <option value="off">Off</option>
              <option value="read">Read only</option>
              <option value="edit">Read and edit</option>
            </select>
          </label>
          <details>
            <summary>Connect your assistant</summary>
            <p>
              Merge this entry into your client’s MCP configuration. Reconnect
              after changing access to refresh its tool list.
            </p>
            <textarea
              aria-label="MCP configuration"
              readOnly
              rows={9}
              value={data.config}
              onFocus={(e) => e.target.select()}
            />
            <button
              onClick={() =>
                navigator.clipboard
                  .writeText(data.config)
                  .then(() => copy(true))
                  .catch(() =>
                    fail("Select the configuration and press Ctrl+C."),
                  )
              }
            >
              <Copy size={16} />
              {copied ? "Copied" : "Copy configuration"}
            </button>
          </details>
        </>
      )}
      {(error || data?.warning) && <p role="alert">{error || data?.warning}</p>}
    </div>
  );
}

import { useRef, useState, type FormEvent, type RefObject } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";

type Action = "inventory" | "verify" | "setup";
type Inventory = {
  ready: boolean;
  root: string;
  files: { name: string; ready: boolean; size: number }[];
  message: string;
};

// Models stays mounted when Settings replaces the panel.
export function useMotionSetup(busy: boolean, setBusy: (value: string | null) => void) {
  const [inventory, setInventory] = useState<Inventory>();
  const [action, setAction] = useState<Action>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [stopping, setStopping] = useState(false);
  const current = useRef<Channel<{ message: string }> | null>(null);

  async function run(next: Action) {
    if (current.current || (busy && next !== "inventory")) return;
    if (next !== "inventory") setBusy("models");
    setAction(next);
    setError("");
    setMessage("");
    try {
      const progress = new Channel<{ message: string }>();
      current.current = progress;
      progress.onmessage = (event) => {
        if (current.current === progress) setMessage(event.message);
      };
      const result = await invoke<Inventory>("motion_setup", { action: next, progress });
      setInventory(result);
      setMessage(result.message);
    } catch (e) {
      setError(String(e));
      setMessage("");
      setInventory(undefined);
    } finally {
      current.current = null;
      setStopping(false);
      setAction(undefined);
      if (next !== "inventory") setBusy(null);
    }
  }

  async function cancel() {
    const job = current.current;
    if (!job || stopping) return;
    setStopping(true);
    setError("");
    try {
      await invoke("stop_motion_setup");
    } catch (e) {
      if (current.current === job) {
        setError(`Could not cancel: ${String(e)}`);
        setStopping(false);
      }
    }
  }

  return { inventory, action, message, error, stopping, busy, run, cancel };
}

export function MotionSetup({ panel, motion }: {
  panel: RefObject<HTMLDetailsElement | null>;
  motion: ReturnType<typeof useMotionSetup>;
}) {
  const { inventory, action, message, error, stopping, busy, run, cancel } = motion;
  const working = action === "verify" || action === "setup";
  const [expanded, setExpanded] = useState(working);
  const summary = stopping ? "Canceling…" : action === "verify" ? "Verifying…" :
    action === "setup" ? "Setting up…" : action ? "Checking files…" :
    inventory ? (inventory.ready ? "Ready" : "Needs attention") : "MiniMax H3";

  return (
    <details className="motion-native" ref={panel} open={expanded}
      onToggle={(event) => {
        setExpanded(event.currentTarget.open);
        if (event.currentTarget.open && !inventory && !error) void run("inventory");
      }}>
      <summary id="motion-title">Motion models &amp; tools · {summary}</summary>
      <p>Motion 0.2.0 uses native Vulkan by default. No ComfyUI server is needed.
        Describe a shot in text, animate a still image or guide a new shot with a reference video.
        Track native jobs in Queue under Motion H3.</p>
      <p>Models: <code>{`${inventory?.root || "C:\\AI-Models"}\\Video\\MiniMax-H3`}</code>
        {" · "}Vulkan and FFmpeg: <code>{`${inventory?.root || "C:\\AI-Models"}\\Runtimes`}</code></p>
      {inventory && (
        <ul className="motion-files">
          {inventory.files.map(({ name, ready, size }) => (
            <li key={name}>
              <code>{name}</code>
              <span>{ready ? "Ready" : "Missing or incomplete"} · {size.toLocaleString()} bytes</span>
            </li>
          ))}
        </ul>
      )}
      <p>Verify checks local files without downloading. Set up downloads the required models and tools.
        {" "}<a href="https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE"
          target="_blank" rel="noopener noreferrer">Read the MiniMax H3 license</a>.</p>
      <form aria-labelledby="motion-title" onSubmit={(event) => {
        event.preventDefault();
        if (busy || action || !event.currentTarget.reportValidity()) return;
        event.currentTarget.reset();
        void run("setup");
      }}>
        <div className="motion-consent">
          <input id="motion-terms" name="terms" type="checkbox" required disabled={busy || !!action} />
          <label htmlFor="motion-terms">I accept the MiniMax H3 terms and authorize the model and tool downloads (required for setup).</label>
        </div>
        <div className="row">
          <button type="submit" disabled={busy || !!action}>Set up Motion</button>
          <button type="button" disabled={busy || !!action} onClick={() => run("verify")}>Verify Motion files</button>
          <button type="button" disabled={!!action} onClick={() => run("inventory")}>Refresh file list</button>
          {working && <button type="button" disabled={stopping} onClick={cancel}>
            {stopping ? "Canceling…" : "Cancel"}
          </button>}
        </div>
      </form>
      {working && <p>{message}</p>}
      <div role="status">{!action && message}</div>
      {error && <p role="alert">{error}</p>}
      <ComfyReadiness />
    </details>
  );
}

type Readiness = {
  fl2va: boolean;
  ref2va: boolean;
  encoder: boolean;
  videoVae: boolean;
  audioVae: boolean;
  missingNodes: string[];
  busy: boolean;
};

const files = [
  ["encoder", "Text encoder", "text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors"],
  ["videoVae", "Video VAE", "vae/minimax_h3_video_vae_int8_convrot.safetensors"],
  ["audioVae", "Audio VAE", "vae/minimax_h3_audio_vae_fp32.safetensors"],
  ["fl2va", "Text and Frames", "diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors"],
  ["ref2va", "References", "diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors"],
] as const;

function status(result: Readiness) {
  if (result.missingNodes.length) {
    return `Update ComfyUI and restart it. Missing nodes: ${result.missingNodes.join(", ")}.`;
  }
  if (!result.encoder || !result.videoVae || !result.audioVae || !(result.fl2va || result.ref2va)) {
    return "No mode is available yet. Check the missing files below.";
  }
  if (!result.fl2va) return "References only. Add FL2VA for Text and Frames.";
  if (!result.ref2va) return "Text and Frames only. Add REF2VA for References.";
  return "All three modes detected.";
}

function ComfyReadiness() {
  const [port, setPort] = useState(() => localStorage.getItem("motion.port") || "8188");
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<Readiness | null>(null);
  const [error, setError] = useState("");

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setChecking(true);
    setResult(null);
    setError("");
    try {
      localStorage.setItem("motion.port", port);
      setResult(await invoke<Readiness>("motion_readiness", { port: Number(port) }));
    } catch (e) {
      setError(`ComfyUI offline on port ${port}. Start the local server or check its port. ${String(e)}`);
    } finally {
      setChecking(false);
    }
  }

  return (
      <details className="motion-setup">
        <summary id="motion-setup-title">Advanced · Optional ComfyUI readiness</summary>
        <p>Install or update ComfyUI with native H3 video nodes from:</p>
        <code>https://github.com/Comfy-Org/ComfyUI</code>
        <p>Download the encoder, both VAEs and a model for your mode from:</p>
        <code>https://huggingface.co/Comfy-Org/MiniMax-H3</code>
        <p>Keep the filenames shown below under ComfyUI/models. Restart ComfyUI and use the same port here and in Motion.</p>
        <form aria-labelledby="motion-setup-title" onSubmit={check}>
          <label htmlFor="motion-port">Local port (required, 1–65535)</label>
          <div className="row">
            <input id="motion-port" name="port" type="number" min={1} max={65535}
              required value={port} disabled={checking}
              onChange={(event) => {
                setPort(event.target.value);
                setResult(null);
                setError("");
              }} />
            <button type="submit" disabled={checking}>Check readiness</button>
          </div>
        </form>
        <div role="status">
          {checking && <p>Checking ComfyUI…</p>}
          {error && <p className="remove">{error}</p>}
          {result && (
            <div className="notice">
              <strong>{result.busy ? "ComfyUI is busy. Wait for the queue to clear." : "ComfyUI connected · Idle"}</strong>
              <p>{status(result)}</p>
            </div>
          )}
        </div>
        {files.map(([key, label, path]) => (
          <div key={key}>
            <b>{label}</b>
            {result && (result[key] ? " · Found" : " · Missing")}
            <code>{path}</code>
          </div>
        ))}
      </details>
  );
}

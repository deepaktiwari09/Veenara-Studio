import { useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";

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

export function MotionSetup() {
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
    <>
      <p>Generate video with synchronized audio using MiniMax H3 and local ComfyUI.</p>
      <details className="motion-setup">
        <summary id="motion-setup-title">Motion model setup</summary>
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
    </>
  );
}

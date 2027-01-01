import { useEffect, useId, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CopyPath, formatBytes } from "./CopyPath";

const choices = [
  ["realesr-animevideov3", "Anime Video v3 · 2×, 3×, 4×"],
  ["realesrgan-x4plus", "Photos · x4plus · 4×"],
  ["realesrgan-x4plus-anime", "Illustrations · x4plus anime · 4×"],
];
const messages = {
  status: "Checking files…",
  install: "Downloading and verifying Real-ESRGAN…",
  select: "Saving model…",
  remove: "Removing shared upscaler…",
};
type Action = keyof typeof messages;
type Inventory = {
  selected: string;
  folder: string;
  bytes: number;
  present: boolean;
  verified: boolean;
};

export function useUpscaleSetup(active: boolean, busy: boolean, setBusy: (key: string | null) => void) {
  const [info, setInfo] = useState<Inventory>();
  const [action, setAction] = useState<Action>();
  const [error, setError] = useState("");
  const pending = useRef(false);

  async function run(task: Action, model?: string) {
    if (pending.current) return;
    pending.current = true;
    setAction(task);
    setError("");
    if (task !== "status") setBusy("models");
    try {
      setInfo(await invoke<Inventory>("upscale_setup", { action: task, model }));
    } catch (e) {
      setError(String(e));
      setInfo(undefined);
    } finally {
      pending.current = false;
      setAction(undefined);
      if (task !== "status") setBusy(null);
    }
  }

  useEffect(() => {
    if (active) void run("status");
  }, [active]);
  return { info, action, error, run, disabled: busy || !!action };
}

export function UpscaleSetup({ setup }: { setup: ReturnType<typeof useUpscaleSetup> }) {
  const uid = useId();
  const { info, action, error, run, disabled } = setup;
  const [confirm, setConfirm] = useState(false);
  const [choice, setChoice] = useState("");
  useEffect(() => {
    setChoice(info?.selected ?? "");
    setConfirm(false);
  }, [info]);

  return (
    <section className="category-banner upscale-setup" aria-labelledby={uid}>
      <strong id={uid}>AI upscaler · Real-ESRGAN</strong>
      <p>One model for Canvas and Motion. Runs locally on a Vulkan GPU.</p>
      <p role="status">
        {action ? messages[action] : info?.verified ? `Verified · ${info.selected}` :
          info?.present ? "Incomplete or damaged · repair required" : info ? "Not installed" : ""}
      </p>
      {error && <p role="alert">{error}</p>}
      {info && (
        <>
          <CopyPath path={info.folder} label="shared upscaler folder" />
          <form onSubmit={(event) => {
            event.preventDefault();
            void run(info.verified ? "select" : "install", choice);
          }}>
            <fieldset disabled={disabled || confirm}>
              <legend>Shared model</legend>
              {choices.map(([value, label]) => (
                <span key={value}>
                  <input id={`${uid}-${value}`} name="model" type="radio" value={value}
                    checked={choice === value} onChange={() => setChoice(value)} />
                  <label htmlFor={`${uid}-${value}`}>{label}</label>
                </span>
              ))}
            </fieldset>
            <div className="row">
              {confirm ? (
                <>
                  <span>Remove all three models from Canvas and Motion?</span>
                  <button type="button" disabled={disabled} onClick={() => void run("remove")}>Confirm removal</button>
                  <button type="button" disabled={disabled} onClick={() => setConfirm(false)}>Cancel</button>
                </>
              ) : (
                <>
                  <button className="primary" type="submit"
                    disabled={disabled || !choice || (info.verified && choice === info.selected)}>
                    {info.verified ? "Apply model" : `${info.present ? "Repair" : "Install"} · ${formatBytes(info.bytes)}`}
                  </button>
                  {info.present && <button type="button" disabled={disabled} onClick={() => setConfirm(true)}>Remove</button>}
                </>
              )}
            </div>
          </form>
        </>
      )}
      {error && <button type="button" disabled={disabled} onClick={() => void run("status")}>Check again</button>}
    </section>
  );
}

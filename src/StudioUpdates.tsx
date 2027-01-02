import { useCallback, useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { ArrowUpCircle } from "lucide-react";
import { version } from "../package.json";

const preference = "studioAutoUpdate";

export function useStudioUpdates(busy: boolean, setBusy: (value: string | null) => void) {
  const [auto, setAuto] = useState(() => localStorage.getItem(preference) !== "off");
  const [ready, setReady] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [percent, setPercent] = useState<number>();
  const [status, setStatus] = useState("");
  const [manual, setManual] = useState(false);
  const running = useRef<Promise<void> | null>(null);

  const check = useCallback((online: boolean, requested = false) => {
    if (requested) setManual(true);
    if (running.current) return running.current;
    const progress = new Channel<number>();
    progress.onmessage = setPercent;
    setChecking(true);
    setStatus("");
    const request = (network: boolean) =>
      invoke<string | null>("studio_update", { online: network, progress });
    running.current = (async () => {
      try {
        const target = await request(online);
        setReady(target);
        if (online && !target) setStatus(`Studio ${version} is up to date.`);
      } catch (error) {
        if (online) {
          setReady(await request(false).catch(() => null));
          setStatus(`Could not check or download the Studio update. ${String(error)}`);
        }
      } finally {
        progress.onmessage = () => {};
        setChecking(false);
        setPercent(undefined);
        running.current = null;
      }
    })();
    return running.current;
  }, []);

  useEffect(() => {
    void check(auto);
    if (!auto) return;
    const timer = window.setInterval(() => void check(true), 6 * 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [auto, check]);

  async function restart() {
    if (!ready || busy || checking) return;
    setBusy("studio-update");
    setStatus("Starting the Studio installer…");
    try {
      await invoke("install_studio_update", { version: ready });
    } catch (error) {
      setStatus(String(error));
      setBusy(null);
    }
  }
  const info = (
    <div className="studio-update-info">
      <div role="status">
        {checking
          ? percent === undefined ? "Checking for Studio updates…" : `Downloading and verifying Studio · ${percent}%`
          : ready && <strong>Studio {ready} is ready to install.</strong>}
        {status && <div>{status}</div>}
      </div>
      {checking && <progress aria-label="Studio update" max={100} value={percent} />}
      {ready && !checking && (
        <button disabled={busy} onClick={restart}><ArrowUpCircle size={16} /> Restart to update</button>
      )}
    </div>
  );
  return {
    check: () => check(true, true),
    ready,
    banner: (ready || manual || percent !== undefined) && (
      <div className="notice">{info}</div>
    ),
    settings: (
      <section>
        <label className="ios-row">
          <ArrowUpCircle />
          Automatically download Studio updates
          <input type="checkbox" role="switch" checked={auto} disabled={checking}
            style={{ marginLeft: "auto" }}
            onChange={(event) => {
              const enabled = event.target.checked;
              localStorage.setItem(preference, enabled ? "on" : "off");
              setManual(false);
              setAuto(enabled);
            }} />
        </label>
        <div className="studio-update-options">
          <p>Studio {version} · {auto ? "Checks GitHub at startup and every six hours." : "Manual checks only."} You choose when to restart.</p>
          {info}
          <button disabled={checking || busy} onClick={() => check(true, true)}>Check Studio now</button>
        </div>
      </section>
    ),
  };
}

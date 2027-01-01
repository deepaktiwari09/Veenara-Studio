import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

let lastCopyMessage = "";

export function formatBytes(n: number): string {
  if (n === 0) return "0 B";
  if (n >= 2 ** 30) return `${(n / 2 ** 30).toFixed(2)} GiB`;
  if (n >= 2 ** 20) return `${(n / 2 ** 20).toFixed(1)} MiB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${n} B`;
}

export function CopyPath({
  path,
  label,
  placeholder = "Unavailable",
}: {
  path?: string;
  label: string;
  placeholder?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const [message, setMessage] = useState("");
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (timer.current !== undefined) window.clearTimeout(timer.current);
    };
  }, []);

  async function copy() {
    if (!path) return;
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    let ok = false;
    try {
      await navigator.clipboard.writeText(path);
      ok = true;
    } catch {
      ok = false;
    }
    let next = ok ? "Copied" : "Copy failed";
    if (next === lastCopyMessage) next += "\u00A0";
    lastCopyMessage = next;
    setState(ok ? "copied" : "failed");
    setMessage("");
    requestAnimationFrame(() => setMessage(next));
    timer.current = window.setTimeout(() => {
      setState("idle");
      setMessage("");
      timer.current = undefined;
    }, 2000);
  }

  return (
    <span className="copy-path">
      <code>{path || placeholder}</code>
      {path && (
        <span className="copy-control">
          <button
            type="button"
            className="copy-button"
            aria-label={`Copy ${label}`}
            data-copied={state === "copied" ? "" : undefined}
            data-failed={state === "failed" ? "" : undefined}
            onClick={copy}
          >
            {state === "copied" ? (
              <Check size={15} aria-hidden="true" />
            ) : (
              <Copy size={15} aria-hidden="true" />
            )}
          </button>
          <span
            className="copy-tip"
            role="status"
            data-visible={message ? "" : undefined}
          >
            {message}
          </span>
        </span>
      )}
    </span>
  );
}

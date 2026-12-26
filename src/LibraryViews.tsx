import { useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  FolderOpen,
  Grid2X2,
  List,
  X,
} from "lucide-react";

type Media = { id: string; hash: string; name: string; size: number };
export const previewable = (a: Media) =>
  a.size <= 24 * 1024 ** 2 &&
  /\.(png|jpe?g|webp|gif|bmp|avif|mp4|webm|mov)$/i.test(a.name);
const cache = new Map<string, string>();
let queue = Promise.resolve();

async function poster(file: Blob) {
  const video = document.createElement("video");
  video.muted = true;
  const url = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(reject, 5000);
      video.onerror = () => {
        clearTimeout(timeout);
        reject();
      };
      video.onloadeddata = () => {
        clearTimeout(timeout);
        resolve();
      };
      video.src = url;
    });
    return await createImageBitmap(video);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
async function thumbnail(workspace: string, asset: Media) {
  const existing = cache.get(asset.hash);
  if (existing) return existing;
  const bytes = await invoke<ArrayBuffer>("preview_media", {
    workspace,
    asset: asset.id,
  });
  const file = new Blob([bytes]);
  const bitmap = await (/\.(mov|mp4|webm)$/i.test(asset.name)
    ? poster(file)
    : createImageBitmap(file));
  try {
    const canvas = document.createElement("canvas");
    const ratio = Math.min(1, 480 / bitmap.width, 320 / bitmap.height);
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    canvas
      .getContext("2d")!
      .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const src = canvas.toDataURL("image/webp", 0.82);
    if (cache.size >= 100) cache.delete(cache.keys().next().value!);
    cache.set(asset.hash, src);
    return src;
  } finally {
    bitmap.close();
  }
}
export function Thumb({
  workspace,
  media,
  name,
  project = false,
}: {
  workspace: string;
  media?: Media;
  name: string;
  project?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [result, setResult] = useState<{ hash: string; src: string }>();
  useEffect(() => {
    if (!media || !previewable(media)) return;
    let cancelled = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      queue = queue
        .then(async () => {
          if (cancelled) return;
          const src = await thumbnail(workspace, media);
          if (!cancelled) setResult({ hash: media.hash, src });
        })
        .catch(() => {
          /* Unsupported codecs keep the file-type cover. */
        });
    });
    observer.observe(ref.current!);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [workspace, media?.hash, media?.id]);
  const src = media && result?.hash === media.hash ? result.src : undefined;
  const Icon = project
    ? FolderOpen
    : /\.(wav|mp3|ogg|flac|aac|m4a|opus)$/i.test(name)
      ? FileAudio
      : /\.(mp4|mov|webm|mkv|avi)$/i.test(name)
        ? FileVideo
        : /\.(png|jpe?g|webp|svg|gif|tiff?|exr|bmp|avif)$/i.test(name)
          ? FileImage
          : FileText;
  const hue = Array.from(name).reduce(
    (h, c) => (h * 31 + c.charCodeAt(0)) % 360,
    210,
  );
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className="thumbnail"
      style={{
        background: `linear-gradient(135deg,hsl(${hue} 64% 91%),hsl(${hue + 40} 65% 81%))`,
        color: `hsl(${hue} 47% 31%)`,
      }}
    >
      {src ? (
        <img src={src} alt="" />
      ) : (
        <>
          <Icon size={32} />
          <b>
            {project
              ? name.slice(0, 2).toUpperCase()
              : name.includes(".")
                ? name.split(".").pop()?.slice(0, 6).toUpperCase()
                : "FILE"}
          </b>
        </>
      )}
    </span>
  );
}
export function useLayout(key: string) {
  const [layout, set] = useState(() =>
    localStorage.getItem(key) === "list" ? "list" : "cards",
  );
  return {
    layout,
    buttons: (
      <div className="view-picker" role="group" aria-label="Display">
        {(["cards", "list"] as const).map((v) => {
          const title = v === "cards" ? "Card view" : "List view";
          return (
            <button
              key={v}
              title={title}
              aria-label={title}
              aria-pressed={layout === v}
              onClick={() => {
                set(v);
                localStorage.setItem(key, v);
              }}
            >
              {v === "cards" ? <Grid2X2 size={17} /> : <List size={18} />}
            </button>
          );
        })}
      </div>
    ),
  };
}

export function Inspector({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [compact, setCompact] = useState(
    () => matchMedia("(max-width: 960px)").matches,
  );
  useEffect(() => {
    const query = matchMedia("(max-width: 960px)");
    const resize = () => setCompact(query.matches);
    query.addEventListener("change", resize);
    return () => query.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    if (compact) ref.current?.showModal();
  }, [compact]);
  const contents = (
    <>
      <div className="row">
        <h2>{title}</h2>
        <button
          aria-label="Close details"
          title="Close details"
          onClick={close}
        >
          <X size={18} />
        </button>
      </div>
      {children}
    </>
  );
  return compact ? (
    <dialog ref={ref} className="inspector" aria-label={title} onCancel={close}>
      {contents}
    </dialog>
  ) : (
    <aside className="inspector" aria-label={title}>
      {contents}
    </aside>
  );
}

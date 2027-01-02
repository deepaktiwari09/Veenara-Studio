import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

const families = {
  h3: "MiniMax H3 Image", krea2: "Krea 2", anima: "Anima", qwen: "Qwen Image",
  flux2: "FLUX.2", ming: "Ming", moss_image: "MOSS Image",
};
type Item = { id: string; name: string; title?: string; model: string; fileStamp?: string };
type Inventory = { items?: Item[]; baseModels?: Record<string, Item[]> };
type PosterProgress = { done: number; total: number; cached: number; failed: number };
const inventory = (tool: string) => invoke<Inventory>("prompt_inventory", { tool });
const asset = (media: string, model: string, assetType: string, title: string, key?: string, fileStamp?: string) =>
  ({ id: [media, assetType, model, key].filter(Boolean).join(":"), title, media, model, assetType, fileStamp });

export function PromptLibrary() {
  const host = useRef<HTMLDivElement>(null);
  const [partial, setPartial] = useState(false);
  useEffect(() => {
    const node = host.current!;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    async function assets() {
      const entries = Object.entries(families).map(([k,v]) => asset("image", k, "family", v));
      entries.push(asset("video", "h3", "family", "MiniMax H3 Video"));
      const results = await Promise.allSettled([
        inventory("canvas.get_capabilities"),
        invoke<Inventory>("canvas_adapters", { name: "list_adapters", args: {} }),
        inventory("motion.list_base_models"), inventory("motion.list_loras"),
      ]);
      setPartial(results.some(r => r.status === "rejected"));
      const [canvas, adapters, bases, loras] = results.map(r => r.status === "fulfilled" ? r.value : {});
      for (const [model, items] of Object.entries(canvas.baseModels ?? {}))
        for (const item of items)
          entries.push(asset("image", model, "base", item.title || item.id, item.id, item.fileStamp));
      for (const item of adapters.items ?? [])
        entries.push(asset("image", item.model, "lora", item.title || item.name, item.id));
      for (const item of bases.items ?? [])
        entries.push(asset("video", "h3", "base", item.title || item.name, item.name, item.fileStamp));
      for (const item of loras.items ?? [])
        entries.push(asset("video", "h3", "lora", item.title || item.name, item.id));
      return entries;
    }
    const listeners = new Set<(p: PosterProgress) => void>();
    listen<PosterProgress>("prompt-posters-progress", e => {
      for (const fn of listeners) fn(e.payload);
    }).then(fn => {
      if (disposed) fn();
      else unlisten = fn;
    }).catch(() => {});
    const kit = (window as unknown as { PromptKit: {
      mount(node: HTMLElement, options: object): { destroy?: () => void } | undefined;
    }}).PromptKit;
    const panel = kit.mount(node, {
      media: "both", assets, getContext: () => ({ model: "", mode: "", settings: {} }),
      invoke: (request: unknown) => invoke("prompt_catalog", { request }),
      downloadPosters: (ids: string[] | null) => invoke("prompt_download_posters", { ids }),
      cancelPosters: () => invoke("prompt_cancel_posters"),
      onPosterProgress: (fn: (p: PosterProgress) => void) => {
        listeners.add(fn);
        return () => { listeners.delete(fn); };
      },
    });
    return () => {
      disposed = true;
      unlisten?.();
      listeners.clear();
      panel?.destroy?.();
      node.replaceChildren();
    };
  }, []);
  return <main style={{paddingInline: "clamp(1rem, 3vw, 2.5rem)"}}>
    <h1>Prompt Library</h1>
    <p>Save a look in Canvas, reuse it in Motion, or build a template for both.</p>
    {partial && <p role="status">Some installed models couldn’t be listed. Open their editor to add a card, or check editor read access in Connections.</p>}
    <div ref={host} style={{marginTop: "1.25rem"}} />
  </main>;
}

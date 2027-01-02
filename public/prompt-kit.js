(() => {
  "use strict";
  const categories = {
    style: "Style", camera: "Lens", movement: "Movement", lighting: "Lighting",
    composition: "Composition", angle: "Angle", editing: "Editing", sound: "Sound", continuity: "Continuity"
  };
  const icons = {
    sound: "M3 10h4l5-5v14l-5-5H3ZM16 8q4 4 0 8M19 5q7 7 0 14",
    continuity: "M8 8H6a4 4 0 0 0 0 8h4l4-8h4a4 4 0 0 1 0 8h-2",
    style: "M12 3a9 9 0 1 0 0 18c4 0-2-6 4-6 7 0 6-12-4-12ZM7 12h1m1-4h1m4 0h1m1 3h1",
    camera: "M3 7h5l2-3h4l2 3h5v12H3ZM16 13a4 4 0 1 0-8 0 4 4 0 1 0 8 0",
    movement: "M3 12h18m-6-6 6 6-6 6M3 7h6M3 17h6",
    lighting: "M17 12a5 5 0 1 0-10 0 5 5 0 0 0 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
    composition: "M3 4h18v16H3ZM9 4v16m6-16v16M3 10h18M3 15h18",
    angle: "M20 5 3 19h18M10 13q3 2 3 6", editing: "M3 4h18v16H3ZM7 4v16M17 4v16M3 9h4m10 0h4M3 15h4m10 0h4",
    film: "M3 5h18v14H3ZM7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4M10 9.5l5 2.5-5 2.5Z",
    custom: "M4 6h16M4 12h10M4 18h16M18 10v6M15 13h6",
    library: "M4 4v16M9 4v16m5-15 6 14", save: "M5 3h14v18l-7-5-7 5Z",
    undo: "M9 14 4 9l5-5M4 9h10a6 6 0 1 1 0 12h-3",
    preview: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"
  };
  const media = {both: "Image & video", image: "Image", video: "Video"};
  const kinds = {prompt: "Prompts", preset: "Presets", card: "Model cards"};
  const sources = {topview: "TopView", builtin: "Built-in", personal: "Personal"};
  const mounted = new WeakMap();
  const thumbCache = new Map();
  const missingThumbs = new Set();
  const unique = values => [...new Set(values.filter(Boolean))];
  const words = value => unique(String(value || "").split(",").map(s => s.trim()));
  const builtin = x => x.builtin || x.builtIn || /^builtin[:/.-]/.test(x.id);
  const fits = (x, m) => !x.media || m === "both" || x.media === "both" || x.media === m;
  const slotsIn = text => unique(Array.from(String(text).matchAll(/\[([^\[\]\n]+)\]/g), m => m[1].trim()));
  const imageData = src => typeof src === "string" && /^data:image\/(?:png|jpeg|webp);base64,/.test(src);
  const validThumbKey = key => typeof key === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{4,127}$/.test(key) &&
    !key.includes("..") && /\.(webp|jpe?g|png)$/i.test(key);
  const hasPhoto = x => Boolean(validThumbKey(x.thumbKey) || imageData(x.thumbnail));
  const sourceOf = x => builtin(x) ? "builtin" : x.sourcePack === "topview" ? "topview" : "personal";
  const remotePoster = x => !builtin(x) && !x.archived && typeof x.sourceInfo?.poster === "string" &&
    x.sourceInfo.poster.startsWith("https://");
  const changed = detail => {
    missingThumbs.clear();
    window.dispatchEvent(new CustomEvent("prompt-catalog-change", {detail}));
  };
  const recent = new Map();
  const stars = new Set();
  try {
    for (const id of JSON.parse(localStorage.getItem("pk-stars") || "[]")) stars.add(id);
    for (const pair of JSON.parse(localStorage.getItem("pk-recent") || "[]")) recent.set(...pair);
  } catch { /* Storage is optional in embedded views. */ }
  function remember(key, values) {
    try { localStorage.setItem(key, JSON.stringify([...values])); } catch {}
  }
  function el(tag, cls, ...children) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.append(...children);
    return node;
  }
  const row = (...children) => el("div", "pk-row", ...children);
  const note = text => el("div", "pk-note", text);
  const named = (node, name) => {
    node.setAttribute("aria-label", name);
    return node;
  };
  const validCatId = key => typeof key === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(key);
  const humanize = key => String(key || "").replace(/[_-]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
  const localLabel = labels => {
    if (!labels || typeof labels !== "object") return "";
    const lang = navigator.language || "en";
    return labels[lang] || labels[lang.split("-")[0]] || labels.en || "";
  };
  const iconKey = key => Object.hasOwn(icons, key) ? key : /film|genre|cinema/i.test(String(key)) ? "film" : "custom";
  function collectCategories(items, mediaScope = "both") {
    const out = {...categories};
    const extras = new Map();
    for (const x of items || []) {
      if (!x || x.kind !== "preset" || x.archived || !validCatId(x.category) || Object.hasOwn(categories, x.category)) continue;
      if (!fits(x, mediaScope)) continue;
      const existing = extras.get(x.category);
      const label = localLabel(x.sourceInfo?.category) || x.categoryLabel || humanize(x.category);
      const order = Number.isFinite(x.sourceInfo?.categoryOrder) ? x.sourceInfo.categoryOrder : 99999;
      if (!existing) extras.set(x.category, {key: x.category, label, order});
      else {
        if (order < existing.order) existing.order = order;
        if (!existing.label && label) existing.label = label;
      }
    }
    for (const entry of [...extras.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))) {
      out[entry.key] = entry.label;
    }
    return out;
  }
  function icon(key) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", icons[iconKey(key)] || icons.custom);
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.append(path);
    return svg;
  }
  function fail(node, error) {
    const box = node.closest(".pk")?.querySelector(".pk-error");
    if (box) box.textContent = error?.message || String(error);
    else window.alert(error?.message || String(error));
  }
  function button(text, action, cls = "", hint = "") {
    const b = el("button", cls, text);
    b.type = "button";
    if (hint) b.title = hint;
    b.addEventListener("click", async () => {
      try {
        const pending = action(b);
        if (pending?.then) {
          b.disabled = true;
          try { await pending; } finally { b.disabled = false; }
        }
      } catch (error) { fail(b, error); }
    });
    return b;
  }
  function toggle(text, on, action) {
    const b = button(text, action);
    b.setAttribute("aria-pressed", String(!!on));
    return b;
  }
  function field(value = "", rows = 0) {
    const n = el(rows ? "textarea" : "input");
    if (rows) n.rows = rows;
    n.value = Array.isArray(value) ? value.join(", ") : value ?? "";
    return n;
  }
  function select(name, entries, value, action) {
    const n = named(el("select"), name);
    for (const [key, label] of Object.entries(entries)) n.add(new Option(label, key));
    n.value = value || "";
    if (action) n.addEventListener("change", () => action(n.value));
    return n;
  }
  function check(label, checked) {
    const n = el("input");
    n.type = "checkbox";
    n.checked = !!checked;
    return el("label", "pk-check", n, label);
  }
  const label = (text, input) => el("label", "pk-field", text, input);
  function errors() {
    const n = el("div", "pk-error");
    n.setAttribute("role", "alert");
    return n;
  }
  let serial = 0;
  function modal(title, cls = "") {
    const heading = el("h1", "", title);
    heading.id = `pk-${++serial}`;
    const dialog = el("dialog", `pk ${cls}`);
    const body = el("div", "pk-body"), actions = row();
    actions.classList.add("pk-actions");
    const close = () => dialog.close();
    dialog.setAttribute("aria-labelledby", heading.id);
    dialog.append(row(heading, named(button("×", close, "pk-close"), "Close")), body, errors(), actions);
    dialog.addEventListener("close", () => dialog.remove(), {once: true});
    document.body.append(dialog);
    return {dialog, body, actions, close, show: () => dialog.showModal()};
  }
  async function save(o, item) {
    const result = await o.invoke({action: "save", item});
    changed(result);
    return result;
  }
  function copy(item) {
    const {id, rev, builtin, builtIn, sourcePack, archived, ...rest} = item;
    if (!imageData(rest.thumbnail)) delete rest.thumbnail;
    if (!validThumbKey(rest.thumbKey)) delete rest.thumbKey;
    return {...rest, title: `${item.title} · Copy`};
  }
  function image(src) {
    return Object.assign(el("img"), {alt: "", width: 240, height: 128, loading: "lazy", src});
  }
  async function loadThumbs(o, items, signal, grid) {
    const keys = unique(items.map(x => validThumbKey(x.thumbKey) ? x.thumbKey : "")
      .filter(k => k && !thumbCache.has(k) && !missingThumbs.has(k)));
    if (!keys.length) return;
    for (let i = 0; i < keys.length; i += 64) {
      if (signal.aborted) return;
      const chunk = keys.slice(i, i + 64);
      let loaded = {};
      try {
        loaded = await o.invoke({action: "thumbs", keys: chunk}) || {};
      } catch {
        return;
      }
      if (signal.aborted) return;
      for (const key of chunk) {
        const src = loaded[key];
        if (imageData(src)) {
          thumbCache.set(key, src);
          for (const slot of grid.querySelectorAll(`[data-thumb-key="${CSS.escape(key)}"]`)) {
            slot.replaceWith(image(src));
          }
        } else {
          missingThumbs.add(key);
          for (const slot of grid.querySelectorAll(`[data-thumb-key="${CSS.escape(key)}"]`)) {
            slot.remove();
          }
        }
      }
    }
  }
  async function resize(file) {
    const bitmap = await createImageBitmap(file);
    const canvas = el("canvas");
    const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL("image/jpeg", .84);
  }
  function edit(o, original, asset, catMap = categories) {
    const item = {...original};
    const card = item.kind === "card", preset = item.kind === "preset";
    const m = modal(card ? "Model card" : `${item.id ? "Edit" : "Save"} ${item.kind}`);
    const form = el("div", "pk-form");
    const fields = new Map();
    function add(key, text, control = field(item[key]), wide = false) {
      fields.set(key, control);
      const box = label(text, control);
      if (wide) box.classList.add("pk-wide");
      form.append(box);
      return control;
    }
    const title = add("title", "Name", field(item.title), card);
    title.required = title.autofocus = true;
    if (card) {
      if (asset?.fileStamp && item.fileStamp && asset.fileStamp !== item.fileStamp) {
        m.body.append(note("File changed. Review the old guidance before saving to link this card to the replacement."));
      }
      if (asset?.fileStamp) item.fileStamp = asset.fileStamp;
      m.body.append(note([asset?.title, item.assetType, item.model, media[item.media]].filter(Boolean).join("  ·  ")));
      add("description", "Description", field(item.description, 2), true);
      if (item.assetType === "lora") {
        add("triggers", "Trigger phrases, comma separated");
        const strength = add("strength", "Recommended strength");
        strength.type = "number";
        strength.step = "any";
        add("range", "Strength range");
        add("effect", "Visible effect");
        add("bases", "Suitable bases");
        add("conflicts", "Conflicts");
      } else if (item.assetType === "base") {
        add("differences", "Differences from stock");
        add("recommendedSettings", "Recommended settings");
        add("strengths", "Strengths");
        add("compatibleLoras", "Compatible LoRAs");
      } else {
        add("tasks", "Supported tasks");
        add("structure", "Prompt structure");
      }
      add("bestUses", "Best uses");
      add("limitations", "Limitations");
      add("examples", "Example prompts by mode", field(item.examples, 3), true);
      add("source", "Source");
      add("notes", "Notes");
    } else {
      add("media", "Available for", select("Available for", media, item.media || o.media));
      if (preset) {
        const opts = {...catMap};
        if (validCatId(item.category) && !Object.hasOwn(opts, item.category)) {
          opts[item.category] = localLabel(item.sourceInfo?.category) || humanize(item.category);
        }
        add("category", "Category", select("Category", opts, item.category || "style"));
        add("subcategory", "Subcategory");
      }
      const text = add("text", "Prompt · use [subject] for a template field", field(item.text, 5), true);
      text.required = true;
      add("model", "Model (optional)", field(item.model), true);
    }
    add("tags", "Tags, comma separated");
    add("collection", "Collection");
    const favorite = check("Favorite", item.favorite);
    const cover = el("div", "pk-cover");
    const paint = () => {
      const src = imageData(item.thumbnail) ? item.thumbnail : (validThumbKey(item.thumbKey) ? thumbCache.get(item.thumbKey) : null);
      cover.replaceChildren(src ? image(src) : note(validThumbKey(item.thumbKey) ? "Cached preview" : "No cover"));
    };
    paint();
    const file = el("input");
    file.type = "file";
    file.accept = "image/jpeg,image/png,image/webp,image/gif";
    file.hidden = true;
    const upload = button("Upload thumbnail", () => file.click());
    const tools = row(file, upload);
    if (o.capture) tools.append(button("Use current frame", async () => {
      const src = await o.capture();
      if (!imageData(src)) throw Error("No frame available.");
      item.thumbnail = src;
      delete item.thumbKey;
      paint();
    }));
    tools.append(button("Remove", () => { delete item.thumbnail; delete item.thumbKey; paint(); }));
    m.body.append(form, favorite, row(cover, tools));
    const recipe = item.settings && !card && !preset ? check("Include generation settings", !!item.id) : null;
    if (recipe) m.body.append(recipe, note(JSON.stringify(item.settings)));
    async function submit(asCopy) {
      for (const [key, n] of fields) {
        n.setCustomValidity(n.required && !n.value.trim() ? "Please fill in this field." : "");
        if (!n.reportValidity()) return;
        if (key === "tags" || key === "triggers") item[key] = words(n.value);
        else if (key === "strength") item[key] = n.value ? Number(n.value) : undefined;
        else item[key] = n.value;
      }
      item.favorite = favorite.firstChild.checked;
      if (recipe) item.settings = recipe.firstChild.checked ? original.settings : undefined;
      if (item.text !== original.text) delete item.composition;
      if (item.sourcePack) item.personalEdit = true;
      delete item.installed;
      await save(o, asCopy ? copy(item) : item);
      m.close();
    }
    const commit = button("Save", () => submit(false), "pk-primary");
    file.addEventListener("change", async () => {
      if (!file.files[0]) return;
      commit.disabled = upload.disabled = true;
      try { item.thumbnail = await resize(file.files[0]); delete item.thumbKey; paint(); }
      catch (e) { fail(file, e); }
      finally { file.value = ""; commit.disabled = upload.disabled = false; }
    });
    if (item.id && !card) m.actions.append(button("Save a copy", () => submit(true)));
    m.actions.append(button("Cancel", m.close), commit);
    m.show();
  }
  async function card(o, asset) {
    const cards = await o.invoke({action: "list", kind: "card"});
    const stored = cards.find(x => x.id === asset.id);
    edit(o, {title: asset.title, ...stored, kind: "card", id: asset.id, model: asset.model,
      assetType: asset.assetType, media: asset.media}, asset);
  }

  // Source URLs are saved as metadata; Studio can optionally cache them locally into PromptLibrary/thumbs.
  function topView(data, issues) {
    const map = new Map();
    for (const c of data.categories) {
      map.set(c.id, c);
      for (const sub of c.children || []) map.set(sub.id, sub);
    }
    const language = navigator.language;
    const name = obj => obj?.labels?.[language] || obj?.labels?.[language.split("-")[0]] || obj?.labels?.en;
    return data.presets.flatMap(p => {
      const c = map.get(p.categoryId), sub = map.get(p.subCategoryId);
      if (!c || !validCatId(c.id)) {
        issues.add(`Unknown category: ${p.categoryId}`);
        return [];
      }
      if (!name(p)) issues.add(`Missing label: ${p.id}`);
      if (p.subCategoryId && !sub) issues.add(`Unknown subcategory: ${p.subCategoryId}`);
      for (const key of slotsIn(p.prompt)) {
        if (!/^(subject|object a|object b)$/i.test(key)) issues.add(`Check field: [${key}]`);
      }
      const mediaScope = Object.hasOwn(media, c.mediaScope) ? c.mediaScope : "both";
      return [{
        id: `topview:${p.id}`, kind: "preset", title: name(p) || p.id, text: p.prompt,
        category: c.id, subcategory: name(sub) || "", media: mediaScope, sort: p.sort,
        status: p.status, archived: p.status === "disabled", sourcePack: "topview",
        sourceInfo: {id: p.id, labels: p.labels, category: c.labels, subcategory: sub?.labels,
          subCategoryId: p.subCategoryId, parentId: sub?.parentId, categoryOrder: c.sort,
          subcategoryOrder: sub?.sort, poster: p.posterUrl || p.poster, video: p.videoUrl || p.video}
      }];
    });
  }
  async function importPack(o, file, catalog) {
    const json = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
    const issues = new Set();
    const data = json[0]?.result?.data || json.result?.data;
    const raw = data?.categories && data.presets ? topView(data, issues) : json.items || json;
    if (!Array.isArray(raw) || json.version && json.version !== 1) throw Error("Unsupported prompt pack.");
    const known = new Map(catalog.map(x => [x.id, x]));
    const seen = new Set();
    const items = raw.filter(x => {
      if (!x || !Object.hasOwn(kinds, x.kind) || typeof x.title !== "string" ||
          !Object.hasOwn(media, x.media) || (x.kind === "card" ? !x.id : typeof x.text !== "string") ||
          (x.id && (typeof x.id !== "string" || seen.has(x.id))) || builtin(x)) return false;
      seen.add(x.id);
      return true;
    });
    const duplicate = items.filter(x => known.has(x.id));
    const hasPosters = items.some(remotePoster);
    const m = modal("Import preview");
    const policy = select("Duplicates", {skip: "Skip existing", update: "Update existing", copy: "Make copies (skip cards)"}, data ? "update" : "skip");
    const fetchPosters = hasPosters && o.downloadPosters
      ? check("Download preview images locally for offline use", true)
      : null;
    m.body.append(el("strong", "", `${items.length} entries · ${duplicate.length} existing · ${raw.length - items.length} skipped`),
      note(Object.entries(media).map(([key, title]) => `${title}: ${items.filter(x => x.media === key).length}`).join("  ·  ")),
      label("Duplicates", policy), note("Built-ins and personal edits to source packs are protected."));
    if (fetchPosters) m.body.append(fetchPosters);
    else if (hasPosters) m.body.append(note("To download preview images for offline use in all apps, open Studio → Prompt Library and click Download previews."));
    if (issues.size) m.body.append(note([...issues].join(" · ")));
    m.body.append(note(items.slice(0, 12).map(x => x.title).join(" · ")));
    const progress = note("");
    m.body.append(progress);
    let downloading = false;
    const stopDownload = () => { if (downloading) o.cancelPosters?.(); };
    m.dialog.addEventListener("close", stopDownload, {once: true});
    const start = button("Import", async () => {
      let count = 0;
      const savedIds = [];
      const choice = policy.value;
      start.hidden = true;
      policy.disabled = true;
      if (fetchPosters) fetchPosters.firstChild.disabled = true;
      let off;
      try {
        for (const entry of items) {
          if (!m.dialog.open) break;
          const existing = known.get(entry.id);
          let item = {...entry};
          delete item.rev;
          delete item.installed;
          if (!imageData(item.thumbnail)) delete item.thumbnail;
          if (!validThumbKey(item.thumbKey)) delete item.thumbKey;
          if (existing) {
            if (choice === "skip" || builtin(existing)) continue;
            if (choice === "copy") {
              if (item.kind === "card") continue;
              item = copy(item);
            } else {
              if (existing.kind !== item.kind || existing.personalEdit ||
                  (data && existing.sourcePack !== "topview")) continue;
              if (data) item = {...existing, ...item};
              item.rev = existing.rev;
            }
          }
          const saved = await o.invoke({action: "save", item});
          if (saved?.id && remotePoster(saved)) savedIds.push(saved.id);
          progress.textContent = `Imported ${++count} entries`;
        }
        if (m.dialog.open && fetchPosters?.firstChild.checked && savedIds.length) {
          downloading = true;
          progress.textContent = `Imported ${count} · Downloading preview images…`;
          off = o.onPosterProgress?.(p => {
            if (!m.dialog.open) return;
            progress.textContent = `Imported ${count} · Previews ${p.done} / ${p.total} (${p.cached} saved${p.failed ? `, ${p.failed} failed` : ""})`;
          });
          const summary = await o.downloadPosters(savedIds);
          downloading = false;
          progress.textContent = `Imported ${count} · Previews ${summary.cached}/${summary.total} saved${summary.failed ? `, ${summary.failed} failed` : ""}${summary.canceled ? " (canceled)" : ""}`;
        } else {
          progress.textContent = `Imported ${count} · Skipped ${items.length - count}`;
        }
      } finally {
        downloading = false;
        off?.();
        if (count) changed();
      }
    }, "pk-primary");
    m.actions.append(button("Close", m.close), start);
    m.show();
  }
  function exportPack(items) {
    const pack = {version: 1, items: items.filter(x => !builtin(x) && !x.unsaved)};
    if (!pack.items.length) throw Error("No saved personal entries in this view.");
    const link = el("a");
    link.download = "veenara-prompts.json";
    link.href = URL.createObjectURL(new Blob([JSON.stringify(pack)], {type: "application/json"}));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  function browser(o, root, signal, choose, category, selected = []) {
    let kind = category ? "preset" : "prompt";
    let catalog = [], inventory = [], filtered = [], generation = 0, limit = 48;
    let filters = {}, sub = "", downloading = false;
    const tabs = row(), tools = row(), count = note("Loading…"), posterStatus = note("");
    const search = named(field(), "Search library");
    search.type = "search";
    search.placeholder = "Search names, text, tags…";
    search.autofocus = !!choose;
    const controls = el("search", "pk-row pk-filters");
    const groups = row(), grid = el("div", "pk-grid");
    groups.classList.add("pk-groups");
    let catMap = {...categories};
    const file = el("input");
    file.type = "file";
    file.accept = ".json,.md,application/json";
    file.hidden = true;
    file.addEventListener("change", async () => {
      try { if (file.files[0]) await importPack(o, file.files[0], catalog); }
      catch (e) { fail(root, e); }
      finally { file.value = ""; }
    });
    const favorite = x => builtin(x) ? stars.has(x.id) : !!x.favorite;
    const records = () => {
      const list = catalog.filter(x => x.kind === kind && fits(x, o.media) && (!category || x.category === category));
      if (kind !== "card") return list;
      const byId = new Map(list.map(x => [x.id, x]));
      for (const a of inventory.filter(a => fits(a, o.media))) {
        if (!byId.has(a.id)) byId.set(a.id, {id: a.id, title: a.title, model: a.model, media: a.media, assetType: a.assetType, kind, unsaved: true});
      }
      return [...byId.values()];
    };
    const installed = x => inventory.some(a => a.id === x.id && a.installed !== false);
    async function downloadMissing() {
      if (downloading || !o.downloadPosters) return;
      downloading = true;
      posterStatus.textContent = "Downloading preview images…";
      build();
      const off = o.onPosterProgress?.(p => {
        if (!signal.aborted) {
          posterStatus.textContent = `Downloading previews: ${p.done} / ${p.total} (${p.cached} saved${p.failed ? `, ${p.failed} failed` : ""})`;
        }
      });
      try {
        const summary = await o.downloadPosters(null);
        if (!signal.aborted) {
          posterStatus.textContent = `Previews: ${summary.cached}/${summary.total} saved${summary.failed ? `, ${summary.failed} failed` : ""}${summary.canceled ? " (canceled)" : ""}.`;
        }
        changed();
      } catch (e) {
        fail(root, e);
        posterStatus.textContent = "";
      } finally {
        downloading = false;
        off?.();
        if (!signal.aborted) build();
      }
    }
    function build() {
      tabs.replaceChildren();
      tools.replaceChildren();
      if (!category) {
        for (const [key, text] of Object.entries(kinds)) {
          tabs.append(toggle(text, key === kind, () => {
            kind = key;
            filters = {};
            sub = search.value = "";
            build();
            if (kind === "card") refresh();
            search.focus();
          }));
        }
        tools.append(file, button("Import", () => file.click(), "", "Local prompt pack or TopView JSON"),
          button("Export", () => exportPack(filtered), "", "Export saved entries matching these filters"));
      }
      if (kind === "preset" && o.downloadPosters) {
        const missing = catalog.filter(x => x.kind === "preset" && remotePoster(x) && !validThumbKey(x.thumbKey)).length;
        if (downloading) {
          tools.append(button("Cancel previews", () => o.cancelPosters?.()));
        } else if (missing > 0) {
          tools.append(button(`Download previews (${missing})`, downloadMissing, "", "Download preview images from imported preset URLs for offline use"));
        }
      }
      if (kind !== "card") tools.append(button(`+ New ${kind}`, () => edit(o, {kind, category, media: o.media}, undefined, catMap), "pk-primary"));
      controls.replaceChildren(search);
      catMap = collectCategories(catalog, o.media);
      const list = records();
      function filter(key, title, entries) {
        if (!Object.hasOwn(entries, filters[key])) filters[key] = "";
        controls.append(select(title, {"": title, ...entries}, filters[key], value => {
          filters[key] = value;
          if (key === "category") {
            filters.subcategory = "";
            build();
          } else {
            render();
          }
        }));
      }
      const distinct = (key, src = list) => Object.fromEntries(unique(src.map(x => x[key])).sort().map(v => [v, v]));
      if (!category && o.media === "both") filter("media", "All media", media);
      if (!category && kind === "preset") {
        filter("category", "All categories", catMap);
        const subSrc = filters.category ? list.filter(x => x.category === filters.category) : list;
        if (subSrc.some(x => x.subcategory)) filter("subcategory", "Subcategories", distinct("subcategory", subSrc));
      }
      if (kind === "preset") filter("source", "All sources", sources);
      if (!category && list.some(x => x.model)) filter("model", "All models", distinct("model"));
      if (list.some(x => x.collection)) filter("collection", "Collections", distinct("collection"));
      if (kind === "card") {
        filter("assetType", "All types", {family: "Families", base: "Base models", lora: "LoRAs"});
        filter("status", "Any status", {installed: "Installed", missing: "Missing", description: "No description", preview: "No preview"});
      }
      filter("view", "All active", {favorite: "Favorites", recent: "Recently used", archived: "Archived"});
      groups.replaceChildren();
      if (category) {
        const subOrder = new Map();
        for (const x of list) {
          if (!x.subcategory) continue;
          const ord = Number.isFinite(x.sourceInfo?.subcategoryOrder) ? x.sourceInfo.subcategoryOrder : 99999;
          if (!subOrder.has(x.subcategory) || ord < subOrder.get(x.subcategory)) subOrder.set(x.subcategory, ord);
        }
        const names = [...subOrder.keys()].sort((a, b) => subOrder.get(a) - subOrder.get(b) || a.localeCompare(b));
        if (names.length) for (const name of ["", ...names]) {
          groups.append(toggle(name || "All", name === sub, () => { sub = name; build(); }));
        }
        if (selected.some(x => x.category === category)) groups.append(button("Clear selection", () => choose(null)));
      }
      render();
    }
    function tile(x) {
      const active = selected.some(p => p.id === x.id);
      const text = x.text || x.description || "Add a description";
      const srcLabel = builtin(x) ? "Built-in" : x.sourcePack === "topview" ? "TopView" : null;
      const catLabel = catMap[x.category] || localLabel(x.sourceInfo?.category) || (x.category ? humanize(x.category) : "");
      const meta = unique([x.assetType, catLabel, x.subcategory, media[x.media], x.model,
        x.collection, srcLabel, kind === "card" && (installed(x) ? "Installed" : "Missing")]);
      const asset = inventory.find(a => a.id === x.id);
      const open = () => {
        if (kind === "card") {
          const {unsaved, ...item} = x;
          edit(o, asset ? {...item, model: asset.model, media: asset.media, assetType: asset.assetType} : item, asset, catMap);
        } else if (choose && !x.archived) choose(x);
        else edit(o, builtin(x) ? copy(x) : x, undefined, catMap);
      };
      const main = button("", open, "pk-main", text);
      if (imageData(x.thumbnail)) {
        main.append(image(x.thumbnail));
      } else if (validThumbKey(x.thumbKey)) {
        if (thumbCache.has(x.thumbKey)) main.append(image(thumbCache.get(x.thumbKey)));
        else if (!missingThumbs.has(x.thumbKey)) {
          const placeholder = el("span", "pk-thumb-slot");
          placeholder.dataset.thumbKey = x.thumbKey;
          placeholder.setAttribute("aria-hidden", "true");
          main.append(placeholder);
        }
      } else if (x.builtin && x.thumbnail?.startsWith("data:image/svg+xml;base64,")) {
        main.append(image(x.thumbnail));
      }
      main.append(el("strong", "", (active ? "✓ " : "") + x.title), note(meta.join(" · ")), el("span", "pk-excerpt", text));
      const star = toggle(favorite(x) ? "★" : "☆", favorite(x), async () => {
        if (builtin(x)) {
          if (stars.has(x.id)) stars.delete(x.id); else stars.add(x.id);
          remember("pk-stars", stars);
          render();
        } else {
          const {unsaved, ...item} = x;
          await save(o, {...item, favorite: !x.favorite});
        }
      });
      named(star, `Favorite ${x.title}`);
      const actions = row(star);
      if (kind !== "card") {
        if (choose && !builtin(x)) actions.append(button("Edit", () => edit(o, x, undefined, catMap)));
        actions.append(button("Duplicate", () => edit(o, copy(x), undefined, catMap)));
      } else actions.append(button("Edit card", open));
      if (!builtin(x) && !x.unsaved) {
        actions.append(button(x.archived ? "Restore" : "Archive", () => save(o, {...x, archived: !x.archived})));
        if (x.archived) actions.append(button("Delete", async () => {
          if (!window.confirm(`Permanently delete “${x.title}”?`)) return;
          await o.invoke({action: "delete", id: x.id, rev: x.rev});
          changed();
        }, "pk-danger"));
      }
      if (/^data:video\/(mp4|webm);base64,/.test(x.video || "")) actions.append(button("Preview", () => {
        const m = modal(x.title);
        m.body.append(Object.assign(el("video"), {src: x.video, muted: true, controls: true}), note(text));
        m.show();
      }));
      return el("article", `pk-tile${active ? " pk-active" : ""}`, main, actions);
    }
    function render(more = false) {
      if (!more) limit = 48;
      const query = search.value.toLowerCase().trim().split(/\s+/);
      filtered = records().filter(x => {
        if (!!x.archived !== (filters.view === "archived") || sub && sub !== x.subcategory) return false;
        if (filters.view === "favorite" && !favorite(x) || filters.view === "recent" && !recent.has(x.id)) return false;
        if (filters.source && sourceOf(x) !== filters.source) return false;
        if (filters.status === "installed" && !installed(x) || filters.status === "missing" && installed(x) ||
            filters.status === "description" && x.description || filters.status === "preview" && hasPhoto(x)) return false;
        if (["media", "model", "category", "subcategory", "collection", "assetType"].some(key => filters[key] && filters[key] !== x[key])) return false;
        const haystack = [x.title, x.text, x.description, x.tags, x.collection, x.triggers, x.model, x.subcategory, x.category].join(" ").toLowerCase();
        return query.every(q => haystack.includes(q));
      });
      if (filters.view === "recent") filtered.sort((a,b) => recent.get(b.id) - recent.get(a.id));
      else if (kind === "preset") {
        filtered.sort((a, b) =>
          Number(hasPhoto(b)) - Number(hasPhoto(a)) ||
          (a.sort ?? 999999) - (b.sort ?? 999999) ||
          String(a.title || "").localeCompare(String(b.title || ""))
        );
      }
      const visible = filtered.slice(0, limit);
      count.textContent = `${filtered.length} ${filtered.length === 1 ? "entry" : "entries"}`;
      grid.replaceChildren(...visible.map(tile));
      if (!filtered.length) grid.append(el("div", "pk-empty", "No matching entries. Try another filter or add a new entry."));
      if (filtered.length > limit) grid.append(button("Show more", () => { limit += 48; render(true); }));
      void loadThumbs(o, visible, signal, grid);
    }
    async function refresh() {
      const version = ++generation;
      try {
        const [items, assets] = await Promise.all([o.invoke({action: "list"}),
          kind === "card" && o.assets ? o.assets() : inventory]);
        if (signal.aborted || version !== generation) return;
        catalog = items;
        inventory = assets;
        build();
      } catch (e) { fail(root, e); }
    }
    search.addEventListener("input", () => render());
    root.append(row(tabs, tools), posterStatus, controls, groups, count, grid);
    controls.append(search);
    window.addEventListener("focus", refresh, {signal});
    window.addEventListener("prompt-catalog-change", refresh, {signal});
    refresh();
    return refresh;
  }

  function wireToolbarFocus(bar, signal) {
    if ("focusGroup" in HTMLElement.prototype) return;
    const controls = () => Array.from(bar.querySelectorAll("button")).filter(b => !b.hidden && !b.disabled);
    const items = controls();
    items.forEach((b, i) => { b.tabIndex = i ? -1 : 0; });
    bar.addEventListener("focusin", ({target}) => {
      const list = controls();
      if (list.includes(target)) list.forEach(b => { b.tabIndex = b === target ? 0 : -1; });
    }, {signal});
    bar.addEventListener("keydown", e => {
      const list = controls();
      const idx = list.indexOf(document.activeElement);
      if (idx < 0 || !list.length) return;
      const rtl = getComputedStyle(bar).direction === "rtl";
      const delta = e.key === "ArrowRight" ? (rtl ? -1 : 1) : e.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
      let next = -1;
      if (delta) next = (idx + delta + list.length) % list.length;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = list.length - 1;
      if (next >= 0) {
        e.preventDefault();
        list.forEach((b, i) => { b.tabIndex = i === next ? 0 : -1; });
        list[next].focus();
      }
    }, {signal});
  }

  // Unified prompt box: preset chips live inside the box above the textarea,
  // while input.value stays purely the user's own prompt text.
  function composer(o, root, signal) {
    const {input} = o;
    const origRequired = input.required;
    const origParent = input.parentNode;
    const origNext = input.nextSibling;
    const history = [];
    let state = {presets: [], slots: {}, manual: false};
    const head = row(), tags = el("div", "pk-tags"), slotHint = el("button", "pk-slots-hint");
    slotHint.type = "button";
    slotHint.hidden = true;
    const toolbar = el("div", "pk-toolbar");
    toolbar.setAttribute("role", "toolbar");
    toolbar.setAttribute("focusgroup", "toolbar wrap");
    toolbar.setAttribute("aria-label", "Prompt presets");
    if (input.id) toolbar.setAttribute("aria-controls", input.id);
    const catGroup = el("div", "pk-tool-group");
    catGroup.setAttribute("role", "group");
    catGroup.setAttribute("aria-label", "Preset categories");
    const endGroup = el("div", "pk-tool-end");
    toolbar.append(catGroup, endGroup);
    const editor = el("div", "pk-editor", tags, slotHint, input, toolbar);
    head.classList.add("pk-head");
    const catButtons = new Map();
    let catMap = {...categories};
    let catKey = "";

    function currentSnapshot(finalOverride) {
      return {
        text: input.value,
        final: typeof finalOverride === "string" ? finalOverride : input.value.trim(),
        presets: structuredClone(state.presets),
        slots: structuredClone(state.slots),
        manual: false
      };
    }
    function pushHistory() {
      history.push(currentSnapshot());
      if (history.length > 30) history.shift();
    }
    function setText(next) {
      input.value = next;
      input.dispatchEvent(new Event("input", {bubbles: true}));
      input.dispatchEvent(new Event("change", {bubbles: true}));
    }
    function applyState(nextText, nextPresets, nextSlots = {}, push = true) {
      if (push) pushHistory();
      state = {
        presets: structuredClone(nextPresets || []),
        slots: structuredClone(nextSlots || {}),
        manual: false
      };
      if (nextText !== input.value) setText(nextText);
      draw();
    }
    function isInactive(preset, context) {
      return !fits(preset, o.media) ||
        Boolean(preset.model && preset.model !== context.model) ||
        Boolean(preset.mode && preset.mode !== context.mode);
    }
    function missingSlots() {
      const all = unique([
        ...slotsIn(input.value),
        ...state.presets.flatMap(p => slotsIn(p.text || ""))
      ]);
      return all.filter(k => !String(state.slots[k] ?? "").trim());
    }
    function draw() {
      const context = o.getContext?.() || {};
      input.required = origRequired && state.presets.length === 0;
      tags.replaceChildren();
      const activeCats = new Set();
      for (const preset of state.presets) {
        const inactive = isInactive(preset, context);
        if (!inactive) activeCats.add(preset.category);
        const hintParts = [preset.title];
        if (inactive) hintParts.push(`Inactive for ${context.model || o.media}${context.mode ? ` (${context.mode})` : ""}`);
        if (preset.text) hintParts.push(preset.text);
        const chip = el("span", `pk-chip${inactive ? " pk-inactive" : ""}`);
        const main = el("button", "pk-chip-main");
        main.type = "button";
        main.title = hintParts.join("\n");
        const titleSpan = el("span", "", preset.title);
        main.append(icon(preset.category), titleSpan);
        if (inactive) main.setAttribute("aria-label", `${preset.title} (inactive)`);
        main.addEventListener("click", () => library(preset.category));
        const removeBtn = el("button", "pk-chip-remove", "×");
        removeBtn.type = "button";
        named(removeBtn, `Remove ${preset.title}`);
        removeBtn.title = `Remove ${preset.title}`;
        removeBtn.addEventListener("click", () => {
          applyState(input.value, state.presets.filter(p => p.id !== preset.id), state.slots, true);
          input.focus();
        });
        chip.append(main, removeBtn);
        tags.append(chip);
      }
      for (const [key, b] of catButtons) {
        b.setAttribute("aria-pressed", String(activeCats.has(key)));
      }
      const missing = missingSlots();
      slotHint.hidden = missing.length === 0;
      if (missing.length) {
        slotHint.textContent = `Fill ${missing.length} template field${missing.length === 1 ? "" : "s"} (${missing.join(", ")}) in Preview`;
      }
      undoBtn.hidden = history.length === 0;
    }
    async function compose(override) {
      const text = override ? override.text : input.value;
      const presets = override ? override.presets : state.presets;
      const slots = override ? override.slots : state.slots;
      if (!presets.length && !slotsIn(text).length) {
        return {text: text.trim(), unresolved: [], warnings: []};
      }
      const context = o.getContext?.() || {};
      const result = await o.invoke({
        action: "compose", media: o.media, model: context.model, mode: context.mode,
        text, presetIds: presets.map(p => p.id), slots
      });
      return {
        text: String(result.text || ""),
        unresolved: Array.isArray(result.unresolved) ? result.unresolved : [],
        warnings: Array.isArray(result.warnings) ? result.warnings : []
      };
    }
    function preview(source, entry, done) {
      const draft = structuredClone({
        text: input.value,
        presets: state.presets,
        slots: state.slots,
        ...source
      });
      const m = modal("Composed prompt");
      const base = field(draft.text, 3), final = field("", 5);
      const fields = el("div", "pk-form"), warnings = note(""), summary = note("");
      const tagList = row(...draft.presets.map(p => {
        const chip = el("span", "pk-chip");
        chip.append(icon(p.category), el("span", "", p.title));
        return chip;
      }));
      let manual = false, version = 0;
      const context = o.getContext?.() || {};
      const settings = entry?.settings;
      const compatible = settings && o.applySettings && (!entry.model || entry.model === context.model) &&
        (!entry.mode || entry.mode === context.mode) && (!entry.settingsMedia || entry.settingsMedia === o.media);
      const submit = async withSettings => {
        if (!final.value.trim() || slotsIn(final.value).length) {
          throw Error("Fill every template field before applying.");
        }
        if (withSettings) await o.applySettings(settings);
        if (manual) {
          applyState(final.value, [], {}, true);
        } else {
          applyState(base.value, draft.presets, draft.slots, true);
        }
        if (entry) {
          recent.set(entry.id, Date.now());
          remember("pk-recent", recent);
        }
        m.close();
        done?.();
      };
      const use = button("Apply", () => submit(false), "pk-primary");
      const both = button("Apply with settings", () => submit(true));
      m.actions.append(button("Cancel", m.close));
      if (compatible) m.actions.append(both);
      m.actions.append(use);
      function validate(unresolved = []) {
        const missing = unique([...slotsIn(final.value), ...unresolved]);
        use.disabled = both.disabled = !!missing.length || !final.value.trim();
        use.textContent = manual ? "Apply as plain text" : "Apply";
        summary.textContent = missing.length ? `Required: ${missing.join(", ")}` :
          `${manual ? "Manual edit (tags will flatten)" : "Composed from tags"} · ${final.value.length} characters`;
      }
      const controls = new Map();
      function addSlot(key) {
        if (!key || controls.has(key)) return;
        const control = field(Object.hasOwn(draft.slots, key) ? draft.slots[key] : "");
        controls.set(key, control);
        control.required = true;
        fields.append(label(key, control));
        control.addEventListener("input", () => {
          draft.slots = {...draft.slots, [key]: control.value};
          if (!manual) runCompose();
        });
      }
      async function runCompose() {
        const token = ++version;
        use.disabled = both.disabled = true;
        const keys = slotsIn([base.value, ...draft.presets.map(p => p.text || "")].join("\n"));
        for (const [key, control] of controls) if (!keys.includes(key)) {
          control.parentNode.remove();
          controls.delete(key);
        }
        keys.forEach(addSlot);
        try {
          const result = await compose({text: base.value, presets: draft.presets, slots: draft.slots});
          if (token !== version || !m.dialog.open) return;
          warnings.textContent = result.warnings.join(" · ");
          result.unresolved.forEach(key => addSlot(key.replace(/^\[|\]$/g, "")));
          if (!manual) final.value = result.text;
          validate(manual ? [] : result.unresolved);
        } catch (e) { if (token === version) fail(m.body, e); }
      }
      base.addEventListener("input", () => { if (!manual) runCompose(); });
      final.addEventListener("input", () => { version++; manual = true; validate(); });
      const rebuildBtn = button("Rebuild from tags", () => {
        if (manual && !window.confirm("Replace your manual edit with a fresh composition from tags?")) return;
        manual = false;
        return runCompose();
      });
      const flattenBtn = draft.presets.length ? button("Flatten to plain text", () => {
        applyState(final.value, [], {}, true);
        m.close();
        done?.();
      }) : null;
      const foot = row(summary, rebuildBtn);
      if (flattenBtn) foot.append(flattenBtn);
      m.body.append(label("Prompt text (stays clean in box)", base), tagList, fields, warnings,
        label("Composed output sent to model · editable", final), foot);
      if (settings) m.body.append(note(compatible ? `Optional settings: ${JSON.stringify(settings)}` : "Saved settings unavailable for this model or mode."));
      if (entry?.composition && entry.text) m.body.append(button("Use saved text without tags", () => {
        m.close();
        preview({text: entry.text, presets: [], slots: {}}, {...entry, composition: undefined}, done);
      }));
      m.show();
      void runCompose();
    }
    function library(category) {
      const m = modal(category ? (catMap[category] || humanize(category)) : "Prompt library", category ? "pk-side" : "pk-library");
      const controller = new AbortController();
      m.dialog.addEventListener("close", () => controller.abort(), {once: true});
      browser(o, m.body, controller.signal, x => {
        if (category || !x || x.kind === "preset") {
          if (!x) {
            applyState(input.value, state.presets.filter(p => p.category !== category), state.slots, true);
            m.close();
            input.focus();
            return;
          }
          const exists = state.presets.some(p => p.id === x.id);
          let nextPresets;
          if (exists) {
            nextPresets = state.presets.filter(p => p.id !== x.id);
          } else {
            const {id, title, rev, category: cat, text, media: mScope, model, mode} = x;
            nextPresets = [
              ...state.presets.filter(p => p.category !== (cat || category)),
              {id, title, rev, category: cat || category, text, media: mScope, model, mode}
            ];
          }
          recent.set(x.id, Date.now());
          remember("pk-recent", recent);
          applyState(input.value, nextPresets, state.slots, true);
          m.close();
          input.focus();
        } else {
          const c = x.composition;
          const valid = c && typeof c.text === "string" && Array.isArray(c.presets) &&
            c.presets.every(p => p && typeof p.id === "string") && c.slots && typeof c.slots === "object" && !c.manual;
          const nextDraft = valid ? {text: c.text, presets: c.presets, slots: c.slots} : {text: x.text, presets: [], slots: {}};
          const hasSlots = unique([...slotsIn(nextDraft.text), ...nextDraft.presets.flatMap(p => slotsIn(p.text || ""))]).length > 0;
          if (x.settings || hasSlots) {
            preview(nextDraft, x, m.close);
          } else {
            recent.set(x.id, Date.now());
            remember("pk-recent", recent);
            applyState(nextDraft.text, nextDraft.presets, nextDraft.slots, true);
            m.close();
            input.focus();
          }
        }
      }, category, state.presets);
      m.show();
    }
    async function savePrompt() {
      const composed = await compose().catch(() => ({text: input.value.trim()}));
      const {model, mode, settings} = o.getContext?.() || {};
      edit(o, {
        kind: "prompt", text: composed.text || input.value, media: o.media, model, mode,
        settings, settingsMedia: o.media, composition: currentSnapshot(composed.text)
      });
    }
    function headBtn(key, title, action, hint) {
      const b = button(title, action, "pk-ghost", hint);
      b.prepend(icon(key));
      return b;
    }
    const undoBtn = headBtn("undo", "Undo", () => {
      const prev = history.pop();
      if (prev) applyState(prev.text, prev.presets, prev.slots, false);
    }, "Undo last prompt tag change");
    head.append(
      headBtn("library", "Library", () => library(), "Search saved prompts and presets ( / )"),
      headBtn("save", "Save", savePrompt, "Save as a prompt or template"),
      undoBtn
    );
    function renderCategoryButtons() {
      const sig = Object.entries(catMap).map(([k, v]) => `${k}=${v}`).join("\n");
      if (sig === catKey) return;
      catKey = sig;
      catButtons.clear();
      catGroup.replaceChildren();
      for (const [key, title] of Object.entries(catMap)) {
        if (o.media === "image" && ["movement", "editing", "sound", "continuity"].includes(key)) continue;
        const b = el("button", "pk-icon-btn");
        b.type = "button";
        b.setAttribute("aria-label", `${title} presets`);
        b.setAttribute("aria-pressed", "false");
        b.title = title;
        b.append(icon(key));
        b.addEventListener("click", () => library(key));
        if (!("focusGroup" in HTMLElement.prototype)) b.tabIndex = catButtons.size ? -1 : 0;
        catButtons.set(key, b);
        catGroup.append(b);
      }
      draw();
    }
    async function syncCategories() {
      try {
        const items = await o.invoke({action: "list", kind: "preset"});
        if (signal.aborted) return;
        catMap = collectCategories(items, o.media);
        renderCategoryButtons();
      } catch { /* Keep built-in categories if catalog is busy. */ }
    }
    renderCategoryButtons();
    const previewBtn = button("Preview", () => preview({}), "pk-preview-btn", "Inspect the composed prompt sent to the model");
    previewBtn.prepend(icon("preview"));
    endGroup.append(previewBtn);
    slotHint.addEventListener("click", () => preview({}));
    editor.addEventListener("click", e => {
      if (e.target === editor || e.target === tags) input.focus();
    });
    input.addEventListener("keydown", e => {
      if (e.key === "/" && !e.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey &&
          (!input.selectionStart || /\s/.test(input.value[input.selectionStart - 1]))) {
        e.preventDefault();
        library();
      }
    }, {signal});
    input.addEventListener("input", draw, {signal});
    window.addEventListener("focus", () => { draw(); void syncCategories(); }, {signal});
    window.addEventListener("prompt-catalog-change", () => { void syncCategories(); }, {signal});
    wireToolbarFocus(toolbar, signal);
    root.append(head, editor);
    draw();
    void syncCategories();
    return {
      refresh: draw,
      compose: () => compose(),
      hasPresets: () => state.presets.length > 0,
      snapshot: finalOverride => currentSnapshot(finalOverride),
      restore: snapshot => {
        if (typeof snapshot === "string") {
          applyState(snapshot, [], {}, false);
        } else if (snapshot && typeof snapshot.text === "string" && Array.isArray(snapshot.presets) && !snapshot.manual) {
          applyState(snapshot.text, snapshot.presets, snapshot.slots || {}, false);
        } else {
          applyState(String(snapshot?.final ?? snapshot?.text ?? ""), [], {}, false);
        }
      },
      _unwrap: () => {
        input.required = origRequired;
        if (origParent) origParent.insertBefore(input, origNext && origNext.parentNode === origParent ? origNext : null);
      }
    };
  }

  function mount(host, options) {
    mounted.get(host)?.destroy();
    const controller = new AbortController();
    const studio = options.media === "both";
    const root = el("div", `pk ${studio ? "pk-studio" : "pk-composer"}`, errors());
    host.replaceChildren(root);
    const api = studio ? {refresh: browser(options, root, controller.signal)} : composer(options, root, controller.signal);
    api.destroy = () => {
      controller.abort();
      api._unwrap?.();
      root.remove();
      if (mounted.get(host) === api) mounted.delete(host);
    };
    mounted.set(host, api);
    return api;
  }
  window.PromptKit = {mount, card};
})();

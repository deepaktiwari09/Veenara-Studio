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
    library: "M4 4v16M9 4v16m5-15 6 14", save: "M5 3h14v18l-7-5-7 5Z"
  };
  const media = {both: "Image & video", image: "Image", video: "Video"};
  const kinds = {prompt: "Prompts", preset: "Presets", card: "Model cards"};
  const mounted = new WeakMap();
  const unique = values => [...new Set(values.filter(Boolean))];
  const words = value => unique(String(value || "").split(",").map(s => s.trim()));
  const builtin = x => x.builtin || x.builtIn || /^builtin[:/.-]/.test(x.id);
  const fits = (x, m) => !x.media || m === "both" || x.media === "both" || x.media === m;
  const slotsIn = text => unique(Array.from(String(text).matchAll(/\[([^\[\]\n]+)\]/g), m => m[1].trim()));
  const changed = detail => window.dispatchEvent(new CustomEvent("prompt-catalog-change", {detail}));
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
  function icon(key) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", icons[key]);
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
    return {...rest, title: `${item.title} · Copy`};
  }
  const imageData = src => typeof src === "string" && /^data:image\/(?:png|jpeg|webp);base64,/.test(src);
  function image(src) {
    return Object.assign(el("img"), {alt: "", width: 240, height: 128, loading: "lazy", src});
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
  function edit(o, original, asset) {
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
        add("category", "Category", select("Category", categories, item.category || "style"));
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
    const paint = () => cover.replaceChildren(imageData(item.thumbnail) ? image(item.thumbnail) : note("No cover"));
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
      paint();
    }));
    tools.append(button("Remove", () => { delete item.thumbnail; paint(); }));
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
      try { item.thumbnail = await resize(file.files[0]); paint(); }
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

  // Source URLs are metadata only. Never request remote artwork from an imported pack.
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
      if (!c || !Object.hasOwn(categories, c.id)) {
        issues.add(`Unknown category: ${p.categoryId}`);
        return [];
      }
      if (!name(p)) issues.add(`Missing label: ${p.id}`);
      if (p.subCategoryId && !sub) issues.add(`Unknown subcategory: ${p.subCategoryId}`);
      for (const key of slotsIn(p.prompt)) {
        if (!/^(subject|object a|object b)$/i.test(key)) issues.add(`Check field: [${key}]`);
      }
      return [{
        id: `topview:${p.id}`, kind: "preset", title: name(p) || p.id, text: p.prompt,
        category: c.id, subcategory: name(sub) || "", media: c.mediaScope, sort: p.sort,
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
    const m = modal("Import preview");
    const policy = select("Duplicates", {skip: "Skip existing", update: "Update existing", copy: "Make copies (skip cards)"}, data ? "update" : "skip");
    m.body.append(el("strong", "", `${items.length} entries · ${duplicate.length} existing · ${raw.length - items.length} skipped`),
      note(Object.entries(media).map(([key, title]) => `${title}: ${items.filter(x => x.media === key).length}`).join("  ·  ")),
      label("Duplicates", policy), note("Built-ins and personal edits to source packs are protected."),
      note([...issues].join(" · ")), note(items.slice(0, 12).map(x => x.title).join(" · ")));
    const progress = note("");
    m.body.append(progress);
    const start = button("Import", async () => {
      let count = 0;
      const choice = policy.value;
      start.hidden = true;
      policy.disabled = true;
      try {
        for (const entry of items) {
          if (!m.dialog.open) break;
          const existing = known.get(entry.id);
          let item = {...entry};
          delete item.rev;
          delete item.installed;
          if (!imageData(item.thumbnail)) delete item.thumbnail;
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
          await o.invoke({action: "save", item});
          progress.textContent = `Imported ${++count} entries`;
        }
        progress.textContent = `Imported ${count} · Skipped ${items.length - count}`;
      } finally { if (count) changed(); }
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
    let filters = {}, sub = "";
    const tabs = row(), tools = row(), count = note("Loading…");
    const search = named(field(), "Search library");
    search.type = "search";
    search.placeholder = "Search names, text, tags…";
    search.autofocus = !!choose;
    const controls = el("search", "pk-row pk-filters");
    const groups = row(), grid = el("div", "pk-grid");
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
      if (kind !== "card") tools.append(button(`+ New ${kind}`, () => edit(o, {kind, category, media: o.media}), "pk-primary"));
      controls.replaceChildren(search);
      const list = records();
      function filter(key, title, entries) {
        if (!Object.hasOwn(entries, filters[key])) filters[key] = "";
        controls.append(select(title, {"": title, ...entries}, filters[key], value => {
          filters[key] = value;
          render();
        }));
      }
      const distinct = key => Object.fromEntries(unique(list.map(x => x[key])).sort().map(v => [v, v]));
      if (!category && o.media === "both") filter("media", "All media", media);
      if (!category && kind === "preset") filter("category", "All categories", categories);
      if (!category && list.some(x => x.model)) filter("model", "All models", distinct("model"));
      if (list.some(x => x.collection)) filter("collection", "Collections", distinct("collection"));
      if (kind === "card") {
        filter("assetType", "All types", {family: "Families", base: "Base models", lora: "LoRAs"});
        filter("status", "Any status", {installed: "Installed", missing: "Missing", description: "No description", preview: "No preview"});
      }
      filter("view", "All active", {favorite: "Favorites", recent: "Recently used", archived: "Archived"});
      groups.replaceChildren();
      if (category) {
        const names = unique(list.map(x => x.subcategory));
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
      const meta = [x.assetType, categories[x.category], x.subcategory, media[x.media], x.model,
        x.collection, builtin(x) && "Built-in", kind === "card" && (installed(x) ? "Installed" : "Missing")].filter(Boolean);
      const asset = inventory.find(a => a.id === x.id);
      const open = () => {
        if (kind === "card") {
          const {unsaved, ...item} = x;
          edit(o, asset ? {...item, model: asset.model, media: asset.media, assetType: asset.assetType} : item, asset);
        } else if (choose && !x.archived) choose(x);
        else edit(o, builtin(x) ? copy(x) : x);
      };
      const main = button("", open, "pk-main", text);
      if (imageData(x.thumbnail) || (x.builtin && x.thumbnail?.startsWith("data:image/svg+xml;base64,"))) main.append(image(x.thumbnail));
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
        if (choose && !builtin(x)) actions.append(button("Edit", () => edit(o, x)));
        actions.append(button("Duplicate", () => edit(o, copy(x))));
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
        if (filters.status === "installed" && !installed(x) || filters.status === "missing" && installed(x) ||
            filters.status === "description" && x.description || filters.status === "preview" && imageData(x.thumbnail)) return false;
        if (["media", "model", "category", "collection", "assetType"].some(key => filters[key] && filters[key] !== x[key])) return false;
        const haystack = [x.title, x.text, x.description, x.tags, x.collection, x.triggers, x.model, x.subcategory, x.category].join(" ").toLowerCase();
        return query.every(q => haystack.includes(q));
      });
      if (filters.view === "recent") filtered.sort((a,b) => recent.get(b.id) - recent.get(a.id));
      else if (category) filtered.sort((a,b) => (a.sort ?? -1) - (b.sort ?? -1));
      count.textContent = `${filtered.length} ${filtered.length === 1 ? "entry" : "entries"}`;
      grid.replaceChildren(...filtered.slice(0, limit).map(tile));
      if (!filtered.length) grid.append(el("div", "pk-empty", "No matching entries. Try another filter or add a new entry."));
      if (filtered.length > limit) grid.append(button("Show more", () => { limit += 48; render(true); }));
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
    root.append(row(tabs, tools), controls, groups, count, grid);
    controls.append(search);
    window.addEventListener("focus", refresh, {signal});
    window.addEventListener("prompt-catalog-change", refresh, {signal});
    refresh();
    return refresh;
  }

  // Keep the host textarea generation-ready. Composition is transactional until Apply.
  function composer(o, root, signal) {
    const {input} = o;
    const history = [];
    const plain = text => ({text, final: text, presets: [], slots: {}, manual: false});
    let state = plain(input.value);
    const toolbar = row(), chips = row(), status = note("");
    toolbar.classList.add("pk-toolbar");
    function sync() {
      if (input.value !== state.final) {
        state = state.presets.length || slotsIn(state.text).length
          ? {...state, manual: true, final: input.value} : plain(input.value);
      }
    }
    function draw() {
      sync();
      const context = o.getContext?.() || {};
      chips.replaceChildren();
      for (const preset of state.presets) {
        const inactive = !fits(preset, o.media) || preset.model && preset.model !== context.model ||
          preset.mode && preset.mode !== context.mode;
        const b = button(`${preset.title}${inactive ? " · inactive" : ""} ×`, () => remove(preset.category),
          "pk-chip", `Remove ${preset.title}`);
        chips.append(b);
      }
      if (state.presets.length || state.manual || slotsIn(state.text).length) {
        chips.append(button("Plain text", () => apply(plain(input.value)), "", "Keep the current text and detach presets"));
      }
      if (history.length) chips.append(button("Undo", () => apply(history.pop(), false)));
      status.textContent = state.manual ? "Manual edit · preview before rebuilding from presets." : "";
    }
    function apply(next, push = true) {
      sync();
      if (push) {
        history.push(state);
        if (history.length > 30) history.shift();
      }
      state = next;
      input.value = next.final;
      input.dispatchEvent(new Event("input", {bubbles: true}));
      input.dispatchEvent(new Event("change", {bubbles: true}));
      draw();
    }
    function remove(category) {
      sync();
      preview({...state, presets: state.presets.filter(p => p.category !== category)}, null, true);
    }
    function preview(source, entry, rebuild = false, done) {
      const draft = structuredClone({slots: {}, presets: [], ...source});
      if (rebuild && draft.manual && !window.confirm("Rebuild from the original text and presets? This replaces your manual edits when applied.")) return;
      const m = modal("Final prompt");
      const base = field(draft.text, 3), final = field(draft.final, 5);
      const fields = el("div", "pk-form"), warnings = note(""), summary = note("");
      const tags = row(...draft.presets.map(p => el("span", "pk-chip", p.title)));
      let manual = draft.manual && !rebuild, version = 0;
      const context = o.getContext?.() || {};
      const settings = entry?.settings;
      const compatible = settings && o.applySettings && (!entry.model || entry.model === context.model) &&
        (!entry.mode || entry.mode === context.mode) && (!entry.settingsMedia || entry.settingsMedia === o.media);
      const submit = async withSettings => {
        if (!final.value.trim() || slotsIn(final.value).length) throw Error("Fill every template field before applying.");
        if (withSettings) await o.applySettings(settings);
        apply({...draft, text: base.value, final: final.value, manual});
        if (entry) {
          recent.set(entry.id, Date.now());
          remember("pk-recent", recent);
        }
        m.close();
        done?.();
      };
      const use = button("Apply text only", () => submit(false), "pk-primary");
      const both = button("Apply with settings", () => submit(true));
      m.actions.append(button("Cancel", m.close));
      if (compatible) m.actions.append(both);
      m.actions.append(use);
      function validate(unresolved = []) {
        const missing = unique([...slotsIn(final.value), ...unresolved]);
        use.disabled = both.disabled = !!missing.length || !final.value.trim();
        summary.textContent = missing.length ? `Required: ${missing.join(", ")}` :
          `${manual ? "Manual edit" : "Composed"} · ${final.value.length} characters`;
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
          if (!manual) compose();
        });
      }
      async function compose() {
        const token = ++version;
        use.disabled = both.disabled = true;
        const keys = slotsIn([base.value, ...draft.presets.map(p => p.text)].join("\n"));
        for (const [key, control] of controls) if (!keys.includes(key)) {
          control.parentNode.remove();
          controls.delete(key);
        }
        keys.forEach(addSlot);
        try {
          const result = await o.invoke({action: "compose", media: o.media, model: context.model,
            mode: context.mode, text: base.value, presetIds: draft.presets.map(p => p.id), slots: draft.slots});
          if (token !== version || !m.dialog.open) return;
          warnings.textContent = result.warnings.join(" · ");
          result.unresolved.forEach(key => addSlot(key.replace(/^\[|\]$/g, "")));
          if (!manual) final.value = result.text;
          validate(manual ? [] : result.unresolved);
        } catch (e) { if (token === version) fail(m.body, e); }
      }
      base.addEventListener("input", () => { if (!manual) compose(); });
      final.addEventListener("input", () => { version++; manual = true; validate(); });
      const regenerate = button("Rebuild from fields", () => {
        if (manual && !window.confirm("Replace the edited final text with a fresh expansion?")) return;
        manual = false;
        return compose();
      });
      m.body.append(label("Free text", base), tags, fields, warnings, label("Final text · editable", final), row(summary, regenerate));
      if (settings) m.body.append(note(compatible ? `Optional settings: ${JSON.stringify(settings)}` : "Saved settings unavailable for this model or mode."));
      if (entry?.composition && entry.text) m.body.append(button("Use saved text without presets", () => {
        m.close();
        preview(plain(entry.text), {...entry, composition: undefined}, false, done);
      }));
      m.show();
      compose();
    }
    function library(category) {
      sync();
      const m = modal(category ? categories[category] : "Prompt library", category ? "pk-side" : "pk-library");
      const controller = new AbortController();
      m.dialog.addEventListener("close", () => controller.abort(), {once: true});
      browser(o, m.body, controller.signal, x => {
        if (!x || x.kind === "preset") {
          const presets = state.presets.filter(p => p.category !== (x?.category || category));
          if (x) {
            const {id, title, rev, category, text, media, model, mode} = x;
            presets.push({id, title, rev, category, text, media, model, mode});
          }
          preview({...state, presets}, x, true, m.close);
        } else {
          const c = x.composition;
          const valid = c && typeof c.text === "string" && Array.isArray(c.presets) &&
            c.presets.every(p => p && typeof p.id === "string") && c.slots && typeof c.slots === "object";
          preview(valid ? {...c, final: x.text} : plain(x.text), x, false, m.close);
        }
      }, category, state.presets);
      m.show();
    }
    function savePrompt() {
      sync();
      const {model, mode, settings} = o.getContext?.() || {};
      edit(o, {kind: "prompt", text: state.final, media: o.media, model, mode, settings,
        settingsMedia: o.media, composition: structuredClone(state)});
    }
    function tool(key, title, action, hint) {
      const b = button(title, action, "", hint);
      b.prepend(icon(key));
      toolbar.append(b);
    }
    tool("library", "Library", () => library(), "Search prompts and presets ( / )");
    tool("save", "Save", savePrompt, "Save as a new prompt or template");
    for (const [key, title] of Object.entries(categories)) {
      if (o.media === "image" && ["movement", "editing", "sound", "continuity"].includes(key)) continue;
      tool(key, title, () => library(key), `Choose ${title.toLowerCase()} preset`);
    }
    toolbar.append(button("Preview", () => { sync(); preview(state); }, "pk-primary"));
    input.addEventListener("keydown", e => {
      if (e.key === "/" && !e.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey &&
          (!input.selectionStart || /\s/.test(input.value[input.selectionStart - 1]))) {
        e.preventDefault();
        library();
      }
    }, {signal});
    input.addEventListener("input", draw, {signal});
    window.addEventListener("focus", draw, {signal});
    root.append(toolbar, chips, status);
    draw();
    return {refresh: draw, snapshot: () => { sync(); return structuredClone(state); },
      restore: snapshot => apply(typeof snapshot === "string" ? plain(snapshot) : structuredClone(snapshot))};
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
      root.remove();
      if (mounted.get(host) === api) mounted.delete(host);
    };
    mounted.set(host, api);
    return api;
  }
  window.PromptKit = {mount, card};
})();

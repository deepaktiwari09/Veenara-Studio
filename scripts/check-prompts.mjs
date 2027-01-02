// Run with node scripts/check-prompts.mjs from a checkout beside Canvas and Motion.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const workspace = fileURLToPath(new URL("../../", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "veenara-prompts-"));
const profile = resolve(root, "profile");
try {
  mkdirSync(profile);
  for (const app of ["Canvas", "Motion", "Studio"]) {
    const src = join(workspace, `Veenara-${app}`, "src-tauri", "src");
    const dest = join(root, "src", app.toLowerCase());
    mkdirSync(dest, { recursive: true });
    const rust = readFileSync(join(src, "prompts.rs"), "utf8");
    const attribute = "#[tauri::command]";
    assert.ok(rust.includes(attribute), `${app}: missing Tauri command`);
    writeFileSync(join(dest, "mod.rs"), rust.replace(attribute, ""));
    copyFileSync(join(src, "presets.json"), join(dest, "presets.json"));
  }
  writeFileSync(join(root, "Cargo.toml"), `
[package]
name = "prompt-smoke"
version = "0.0.0"
edition = "2021"

[workspace]

[dependencies]
rusqlite = { version = "0.37", features = ["bundled"] }
serde_json = "1"

[dev-dependencies]
tempfile = "3"
`);
  writeFileSync(join(root, "src", "lib.rs"), String.raw`
mod canvas;
mod motion;
mod studio;

use serde_json::{json, Value};
use std::{env, path::PathBuf};

#[test]
fn cross_app() -> Result<(), String> {
    let profile = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("profile");
    assert_eq!(env::var_os("LOCALAPPDATA").as_deref(), Some(profile.as_os_str()));
    let db = profile.join("OpenSchooler/Veenara/PromptLibrary/catalog.sqlite");
    assert!(!db.exists());
    let canvas = canvas::prompt_catalog;
    let motion = motion::prompt_catalog;
    let studio = studio::prompt_catalog;
    let presets = json!({"action":"list","kind":"preset"});
    let pack = canvas(presets.clone())?;
    assert!(db.is_file());
    for other in [motion(presets.clone())?, studio(presets)?] {
        assert!(other == pack, "built-in packs differ across apps");
    }
    let items = pack.as_array().unwrap();
    println!("{} matching built-in presets", items.len());
    let find = |category: &str| items.iter().find(|p| p["category"] == category && p["builtin"] == true).unwrap();
    let lens = find("camera");
    let movement = find("movement");
    assert!(studio(json!({"action":"delete","id":lens["id"],"rev":lens["rev"]})).is_err());

    let save = |item: &Value| json!({"action":"save","item":item});
    let prompts = json!({"action":"list","kind":"prompt"});
    let cards = json!({"action":"list","kind":"card"});
    let prompt = canvas(save(&json!({
        "kind":"prompt","title":"Station","media":"both","text":"[Subject] waits at Zürich.",
        "presetIds":[lens["id"],movement["id"]],"settings":{"seed":123}
    })))?;
    assert!(!prompt["id"].as_str().unwrap().is_empty());
    assert_eq!(prompt["rev"], 1);
    let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    let card = canvas(save(&json!({
        "kind":"card","id":"canvas:h3:base:test","title":"Test model","thumbnail":png,
        "guidance":{"tags":["portrait"],"strength":0.75}
    })))?;
    assert_eq!(card["id"], "canvas:h3:base:test");
    assert_eq!(card["thumbnail"], png);
    let loaded = motion(prompts.clone())?;
    assert_eq!(loaded, json!([prompt]));
    assert_eq!(motion(cards.clone())?, json!([card]));

    let mut draft = json!({"action":"compose","text":loaded[0]["text"],
        "presetIds":loaded[0]["presetIds"],"model":"h3","media":"image","mode":"generate","slots":{}});
    let image = studio(draft.clone())?;
    assert_eq!(image["unresolved"], json!(["Subject"]));
    assert!(!image["warnings"].as_array().unwrap().is_empty());
    assert_eq!(image["text"], format!("{}\n{}", prompt["text"].as_str().unwrap(), lens["text"].as_str().unwrap()));
    draft["media"] = json!("video");
    draft["mode"] = json!("extend");
    draft["slots"] = json!({"Subject":"A courier"});
    let video = studio(draft.clone())?;
    assert_eq!(video, json!({"text":format!("A courier waits at Zürich.\n{}\n{}",
        movement["text"].as_str().unwrap(),lens["text"].as_str().unwrap()),"warnings":[],"unresolved":[]}));
    assert_eq!(motion(draft.clone())?, video);
    assert_eq!(canvas(draft)?, video);

    let mut edit = studio(prompts.clone())?[0].clone();
    edit["text"] = video["text"].clone();
    let saved = studio(save(&edit))?;
    assert_eq!(saved["rev"], 2);
    assert_eq!(saved["settings"]["seed"], 123);
    assert!(motion(save(&loaded[0])).unwrap_err().to_lowercase().contains("conflict"));
    let delete = |entry: &Value| json!({"action":"delete","id":entry["id"],"rev":entry["rev"]});
    assert!(canvas(delete(&prompt)).is_err());
    assert_eq!(motion(prompts.clone())?, json!([saved]));
    assert_eq!(canvas(delete(&saved))?, true);
    assert_eq!(studio(prompts)?, json!([]));

    for invalid in ["https://example.invalid/image.png".to_owned(),
                    format!("data:image/png;base64,{}", "A".repeat(1024 * 1024))] {
        let mut bad = card.clone();
        bad["thumbnail"] = json!(invalid);
        assert!(motion(save(&bad)).is_err(), "invalid thumbnail accepted");
    }
    assert_eq!(studio(cards)?, json!([card]));
    Ok(())
}
`);
  // Keep Cargo's normal offline cache, but isolate all outputs and the runtime catalog.
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === "LOCALAPPDATA") delete env[key];
  }
  env.LOCALAPPDATA = profile;
  // Windows installations can default to GNU Rust without a MinGW C compiler.
  if (process.platform === "win32" && !env.RUSTUP_TOOLCHAIN && !env.CC &&
      spawnSync("where.exe", ["gcc.exe"]).status !== 0) {
    const installed = spawnSync("rustup", ["toolchain", "list"], { encoding: "utf8" });
    const msvc = installed.stdout?.match(/^\S+-pc-windows-msvc\b/m);
    if (msvc) env.RUSTUP_TOOLCHAIN = msvc[0];
  }
  execFileSync("cargo", ["test", "--offline", "--lib", "--target-dir", join(root, "target"), "--", "--nocapture"], {
    cwd: root, env, stdio: "inherit",
  });
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

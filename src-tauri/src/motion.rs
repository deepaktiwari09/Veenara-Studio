//! Read-only probes for Motion's ComfyUI workflows and local video LoRAs.
use crate::local::{blocking, plain};
use anyhow::{ensure, Result};
use reqwest::{redirect::Policy, Client};
use serde_json::{json, Value};
use std::{
    env, fs,
    path::{Path, PathBuf},
    time::Duration,
};

const MAX_LORA_BYTES: u64 = 2 * 1024 * 1024 * 1024 + 512 * 1024 * 1024;

const NODES: &[&str] = &[
    "MiniMaxH3ImageToVideo",
    "MiniMaxH3ReferenceToVideo",
    "UNETLoader",
    "CLIPLoader",
    "VAELoader",
    "LoadImage",
    "BasicGuider",
    "BasicScheduler",
    "KSamplerSelect",
    "RandomNoise",
    "SamplerCustomAdvanced",
    "VAEDecode",
    "VAEDecodeAudio",
    "CreateVideo",
    "SaveVideo",
    "LoraLoaderModelOnly",
];

fn has(files: &Value, family: &str) -> bool {
    files
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .any(|file| {
            let file = file.to_ascii_lowercase();
            file.ends_with(".safetensors") && file.contains("h3") && file.contains(family)
        })
}

#[tauri::command]
pub async fn motion_readiness(port: u16) -> Result<Value, String> {
    if port == 0 {
        return Err("Enter the port shown by ComfyUI.".into());
    }
    let client = Client::builder()
        .redirect(Policy::none())
        .no_proxy()
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|e| e.to_string())?;
    let get = |route: String| {
        let request = client.get(format!("http://127.0.0.1:{port}/{route}"));
        async move {
            let response = request
                .send()
                .await
                .and_then(|r| r.error_for_status())
                .map_err(|_| {
                    format!("Start ComfyUI and check port {port}. Could not read {route}.")
                })?;
            let bytes = response.bytes().await.map_err(|e| e.to_string())?;
            serde_json::from_slice::<Value>(&bytes)
                .map_err(|_| "Expected a ComfyUI API response.".to_string())
        }
    };
    let models = get("models/diffusion_models".into()).await?;
    let encoders = get("models/text_encoders".into()).await?;
    let vaes = get("models/vae".into()).await?;
    let mut missing = Vec::new();
    for &name in NODES {
        if get(format!("object_info/{name}")).await?[name].is_null() {
            missing.push(name);
        }
    }
    let queue = get("queue".into()).await?;
    Ok(json!({
        "fl2va":has(&models,"fl2va"),"ref2va":has(&models,"ref2va"),
        "encoder":has(&encoders,""),"videoVae":has(&vaes,"video"),"audioVae":has(&vaes,"audio"),
        "missingNodes":missing,
        "busy":queue["queue_running"].as_array().is_some_and(|jobs|!jobs.is_empty())
    }))
}

fn lora_eligible(name: &Path, size: u64, is_plain_file: bool) -> bool {
    is_plain_file
        && size <= MAX_LORA_BYTES
        && name
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("safetensors"))
}

fn plain_existing_dir(root: &Path, relative: &[&str]) -> Option<PathBuf> {
    if !plain(root) || !fs::symlink_metadata(root).is_ok_and(|m| m.is_dir()) {
        return None;
    }
    let mut dir = root.to_owned();
    for part in relative {
        dir.push(part);
        let meta = fs::symlink_metadata(&dir).ok()?;
        if !plain(&dir) || !meta.is_dir() {
            return None;
        }
    }
    Some(dir)
}

fn scan_motion_loras(root: &Path) -> Value {
    let manual_rel = ["LoRA", "MiniMax-H3-Video"];
    let comfy_rel = ["Video", "MiniMax-H3", "ComfyUI", "loras"];
    let manual_folder = manual_rel.iter().fold(root.to_owned(), |p, s| p.join(s));
    let comfy_folder = comfy_rel.iter().fold(root.to_owned(), |p, s| p.join(s));
    let mut items = Vec::new();
    let mut skipped: u64 = 0;

    for (rel, source) in [(&manual_rel[..], "manual"), (&comfy_rel[..], "comfy")] {
        let Some(dir) = plain_existing_dir(root, rel) else {
            continue;
        };
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries {
            let Ok(entry) = entry else {
                skipped += 1;
                continue;
            };
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else {
                skipped += 1;
                continue;
            };
            let is_plain_file = plain(&path) && meta.is_file();
            if !lora_eligible(&path, meta.len(), is_plain_file) {
                skipped += 1;
                continue;
            }
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                items.push(json!({
                    "name": name,
                    "size": meta.len(),
                    "source": source,
                }));
            } else {
                skipped += 1;
            }
        }
    }
    items.sort_by(|a, b| {
        a["source"]
            .as_str()
            .cmp(&b["source"].as_str())
            .then_with(|| {
                a["name"]
                    .as_str()
                    .unwrap_or_default()
                    .to_ascii_lowercase()
                    .cmp(&b["name"].as_str().unwrap_or_default().to_ascii_lowercase())
            })
    });
    json!({
        "manualFolder": manual_folder,
        "comfyFolder": comfy_folder,
        "items": items,
        "skipped": skipped,
    })
}

#[tauri::command]
pub async fn list_motion_loras() -> Result<Value, String> {
    blocking(move || -> Result<Value> {
        let root = env::var_os("VEENARA_MOTION_ROOT")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\AI-Models"));
        ensure!(root.is_absolute(), "Motion root must be an absolute path");
        Ok(scan_motion_loras(&root))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn image_and_gguf_files_do_not_enable_video() {
        let files = json!([
            "h3_fl2va.gguf",
            "h3_image.safetensors",
            "video/H3_REF2VA.safetensors"
        ]);
        assert!(!has(&files, "fl2va"));
        assert!(has(&files, "ref2va"));
    }

    #[test]
    fn lora_scan_reads_manual_and_comfy_folders_and_skips_invalid_entries() {
        let root = tempfile::tempdir().unwrap();
        let empty = scan_motion_loras(root.path());
        assert_eq!(empty["items"], json!([]));
        assert_eq!(empty["skipped"], 0);

        let manual = root.path().join("LoRA").join("MiniMax-H3-Video");
        let comfy = root
            .path()
            .join("Video")
            .join("MiniMax-H3")
            .join("ComfyUI")
            .join("loras");
        fs::create_dir_all(&manual).unwrap();
        fs::create_dir_all(&comfy).unwrap();
        fs::write(manual.join("beta.safetensors"), b"12345").unwrap();
        fs::write(manual.join("alpha.SAFETENSORS"), b"12").unwrap();
        fs::write(manual.join("notes.txt"), b"ignore").unwrap();
        fs::write(comfy.join("motion.safetensors"), b"123456").unwrap();
        fs::write(comfy.join("model.gguf"), b"123").unwrap();
        fs::create_dir(comfy.join("nested.safetensors")).unwrap();

        let result = scan_motion_loras(root.path());
        assert_eq!(result["skipped"], 3);
        assert_eq!(
            result["items"],
            json!([
                {"name": "motion.safetensors", "size": 6, "source": "comfy"},
                {"name": "alpha.SAFETENSORS", "size": 2, "source": "manual"},
                {"name": "beta.safetensors", "size": 5, "source": "manual"},
            ])
        );
        assert!(lora_eligible(Path::new("ok.safetensors"), MAX_LORA_BYTES, true));
        assert!(!lora_eligible(
            Path::new("huge.safetensors"),
            MAX_LORA_BYTES + 1,
            true
        ));
        assert!(!lora_eligible(Path::new("link.safetensors"), 10, false));
        assert!(!lora_eligible(Path::new("bad.bin"), 10, true));
    }

    #[test]
    #[ignore = "requires local H3 fixture on 18376"]
    fn live_motion_readiness() {
        let result = tauri::async_runtime::block_on(motion_readiness(18376)).unwrap();
        assert_eq!(
            result,
            json!({"fl2va":true,"ref2va":true,"encoder":true,"videoVae":true,
            "audioVae":true,"missingNodes":[],"busy":false})
        );
    }
}

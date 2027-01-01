//! Read-only probe for Motion's native ComfyUI workflows. Never submits a prompt.
use reqwest::{redirect::Policy, Client};
use serde_json::{json, Value};
use std::time::Duration;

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

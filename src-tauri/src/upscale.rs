//! Shared Canvas + Motion Real-ESRGAN runtime. Only install/repair uses the network.
use crate::local::{blocking, home, plain};
use anyhow::{ensure, Context, Result};
use ring::digest::{digest, SHA256};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Cursor, Read, Write},
    path::Path,
    sync::Mutex,
    time::Duration,
};
use tempfile::NamedTempFile;

static BUSY: Mutex<()> = Mutex::new(());
const URL: &str = "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip";
const BYTES: u64 = 45_474_481;
const ZIP_HASH: &str = "abc02804e17982a3be33675e4d471e91ea374e65b70167abc09e31acb412802d";
const MODELS: [&str; 3] = [
    "realesr-animevideov3",
    "realesrgan-x4plus",
    "realesrgan-x4plus-anime",
];
const SELECTION: &str = "selected.txt";
const VIDEO: &str = "548a36f9c3f4ab8da56cd3b13badf23968bee207b396dad14d04b830e5f2ab2d";
// Fixed destinations, independent of ZIP paths. Publish the executable last.
const FILES: &[(&str, &str)] = &[
    ("models/realesr-animevideov3-x2.bin", VIDEO),
    (
        "models/realesr-animevideov3-x2.param",
        "b88ff4f00ebf019a7fdac17fdd45a7fd3665d37509efc5baf2e4da2e24420a04",
    ),
    ("models/realesr-animevideov3-x3.bin", VIDEO),
    (
        "models/realesr-animevideov3-x3.param",
        "d1a5755008791d09b57e3425fc9dd0bd26b00fdf79c606210bc0e693f8230881",
    ),
    ("models/realesr-animevideov3-x4.bin", VIDEO),
    (
        "models/realesr-animevideov3-x4.param",
        "850a248e7c14c27e5bd8cf7265113a9441036a7db63963bb8aa5169d788a435e",
    ),
    (
        "models/realesrgan-x4plus-anime.bin",
        "fe01c269cfd10cdef8e018ab66ebe750cf79c7af4d1f9c16c737e1295229bacc",
    ),
    (
        "models/realesrgan-x4plus-anime.param",
        "2b8fb6e0ae4d2d85704ca08c119a2f5ea40add4f2ecd512eb7f4cd44b6127ed4",
    ),
    (
        "models/realesrgan-x4plus.bin",
        "713ee713b0353afaa27976f0563a64a5043bd70b9bd8936c2e26e25ebcdbcddf",
    ),
    (
        "models/realesrgan-x4plus.param",
        "35330ececcea33b6c397a72548e788d5d53becee4734c50b7fada36e89f10a86",
    ),
    (
        "vcomp140.dll",
        "8f72ef2e483465444b2059fc6744d6cb22cd8d8a27f6fa56befd2a42dcd0f78b",
    ),
    (
        "vcomp140d.dll",
        "34980f5a28002967d4f2659b10a417b1b9a242e240195947c89195083d146c53",
    ),
    (
        "realesrgan-ncnn-vulkan.exe",
        "07e49f7cbb4ede01ae4dd4c399d3a7e5846e3d2085c3128eff881e55cb7b1a0c",
    ),
];

fn matches(bytes: &[u8], expected: &str) -> bool {
    let hash: String = digest(&SHA256, bytes)
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    hash == expected
}

fn check_paths(root: &Path) -> Result<()> {
    for path in root
        .ancestors()
        .take(3)
        .chain([root.join("models").as_path()])
    {
        if fs::symlink_metadata(path).is_ok() {
            ensure!(
                plain(path) && path.is_dir(),
                "Unsafe folder: {}",
                path.display()
            );
        }
    }
    for name in FILES.iter().map(|f| f.0).chain([SELECTION]) {
        let path = root.join(name);
        if fs::symlink_metadata(&path).is_ok() {
            ensure!(plain(&path) && path.is_file(), "Unsafe file: {name}");
        }
    }
    Ok(())
}

fn save(root: &Path, model: &str) -> Result<()> {
    ensure!(MODELS.contains(&model), "Unknown upscaler model");
    let mut file = NamedTempFile::new_in(root)?;
    file.write_all(model.as_bytes())?;
    file.persist(root.join(SELECTION))?;
    Ok(())
}

fn install(root: &Path, bytes: &[u8], model: &str) -> Result<()> {
    ensure!(
        bytes.len() as u64 == BYTES && matches(bytes, ZIP_HASH),
        "Real-ESRGAN download failed SHA-256 verification"
    );
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))?;
    check_paths(root)?;
    fs::create_dir_all(root.join("models"))?;
    let stage = tempfile::tempdir_in(root)?;
    for &(name, expected) in FILES {
        let entry = archive.by_name(name)?;
        let mut contents = Vec::new();
        entry.take(34_000_001).read_to_end(&mut contents)?;
        ensure!(matches(&contents, expected), "Verification failed: {name}");
        fs::write(
            stage.path().join(Path::new(name).file_name().unwrap()),
            contents,
        )?;
    }
    check_paths(root)?;
    for &(name, _) in FILES {
        let source = stage.path().join(Path::new(name).file_name().unwrap());
        fs::rename(source, root.join(name))
            .with_context(|| format!("Close any active upscaler and retry replacing {name}"))?;
    }
    save(root, model)
}

fn verified(root: &Path) -> bool {
    FILES.iter().all(|&(name, hash)| {
        let path = root.join(name);
        path.metadata().is_ok_and(|m| m.len() <= 34_000_000)
            && fs::read(path).is_ok_and(|bytes| matches(&bytes, hash))
    })
}

fn manage(root: &Path, action: &str, model: Option<&str>) -> Result<Value> {
    check_paths(root)?;
    let selection = root.join(SELECTION);
    let saved = selection
        .metadata()
        .ok()
        .filter(|m| m.len() < 64)
        .and_then(|_| fs::read_to_string(&selection).ok())
        .filter(|s| MODELS.contains(&s.as_str()));
    let choice = model.or(saved.as_deref()).unwrap_or(MODELS[0]);
    ensure!(MODELS.contains(&choice), "Unknown upscaler model");
    match action {
        "status" => (),
        "install" => {
            let mut bytes = Vec::with_capacity(BYTES as usize);
            reqwest::blocking::Client::builder()
                .https_only(true)
                .timeout(Duration::from_secs(600))
                .build()?
                .get(URL)
                .send()?
                .error_for_status()?
                .take(BYTES + 1)
                .read_to_end(&mut bytes)?;
            install(root, &bytes, choice)?;
        }
        "select" => {
            ensure!(verified(root), "Repair Real-ESRGAN before changing models");
            save(root, choice)?;
        }
        "remove" => {
            for name in FILES.iter().rev().map(|f| f.0).chain([SELECTION]) {
                let path = root.join(name);
                if path.try_exists()? {
                    fs::remove_file(path).with_context(|| format!("Could not remove {name}"))?;
                }
            }
        }
        _ => anyhow::bail!("Unknown upscaler action"),
    }
    let present = selection.exists() || FILES.iter().any(|f| root.join(f.0).exists());
    let valid = match action {
        "status" => saved.is_some() && verified(root),
        "remove" => false,
        _ => true,
    };
    Ok(json!({"folder":root, "present":present, "verified":valid,
        "selected":if present {choice} else {MODELS[0]}, "bytes":BYTES}))
}

#[tauri::command]
pub async fn upscale_setup(action: String, model: Option<String>) -> Result<Value, String> {
    blocking(move || {
        let _guard = BUSY
            .try_lock()
            .map_err(|_| anyhow::anyhow!("Upscaler setup in progress"))?;
        manage(&home()?.join("Upscale"), &action, model.as_deref())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_bad_download_and_selection() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let root = temp.path().join("Upscale");
        assert!(install(&root, b"invalid", MODELS[0]).is_err());
        assert!(manage(&root, "select", Some("../bad")).is_err());
        assert!(!root.exists());
        Ok(())
    }

    #[test]
    #[ignore = "downloads official Windows package and runs Vulkan inference"]
    fn official_package() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let root = temp.path().join("Upscale");
        manage(&root, "install", None)?;
        assert_eq!(fs::read_to_string(root.join(SELECTION))?, MODELS[0]);
        assert_eq!(manage(&root, "status", None)?["verified"], true);
        assert!(!root.join("input.jpg").exists());
        for (i, model) in MODELS.iter().enumerate() {
            manage(&root, "select", Some(model))?;
            assert_eq!(fs::read_to_string(root.join(SELECTION))?, *model);
            let scale = if i == 0 { "2" } else { "4" };
            let status = std::process::Command::new(root.join("realesrgan-ncnn-vulkan.exe"))
                .current_dir(&root)
                .args([
                    "-i",
                    concat!(env!("CARGO_MANIFEST_DIR"), "/icons/icon.png"),
                    "-o",
                    "result.png",
                    "-n",
                    model,
                    "-s",
                    scale,
                ])
                .status()?;
            assert!(status.success());
            let png = fs::read(root.join("result.png"))?;
            let side = (512 * scale.parse::<u32>()?).to_be_bytes();
            assert_eq!(&png[16..24], [side, side].concat());
            fs::remove_file(root.join("result.png"))?;
        }
        fs::write(root.join(FILES[0].0), b"damaged")?;
        assert_eq!(manage(&root, "status", None)?["verified"], false);
        fs::write(root.join("keep.txt"), "user file")?;
        assert_eq!(manage(&root, "remove", None)?["present"], false);
        assert!(root.join("keep.txt").exists());
        Ok(())
    }
}

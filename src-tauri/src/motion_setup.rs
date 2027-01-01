//! Explicit Motion setup. Inventory checks sizes only; verify never uses the network.
use crate::local::{blocking, plain};
use anyhow::{ensure, Context, Result};
use ring::digest::{Context as Hash, SHA256};
use serde_json::{json, Value};
use std::{
    env,
    fs::{self, File},
    io::{Read, Write},
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::ipc::Channel;

static BUSY: Mutex<()> = Mutex::new(());
static STOP: AtomicBool = AtomicBool::new(false);
const HF: &str = "https://huggingface.co/unsloth/MiniMax-H3-GGUF/resolve/babc040eff0084465460ead58fdb8ec44296f8dd/";
const SD: &str = "stable-diffusion.cpp-400a530-windows-vulkan";
// Canvas setup-canvas.ps1: SHA256 of sorted (filename || raw SHA256) pairs.
const SD_HASH: &str = "e4c115cdfe16dcd2a7537fa598b7124225de9c6d91a43dfda424b4ecb6ddf962";
const SD_BYTES: u64 = 61_387_776;
const SD_WXA8: &str = "stable-diffusion.cpp-400a530-wxa8-windows-vulkan";
const SD_WXA8_HASH: &str = "bb58741b9a399d490f23c0a3375c5179004cf3e25de55ea970ac02122b8d151d";
const SD_WXA8_BYTES: u64 = 60_472_320;

#[derive(Clone, Copy)]
struct Asset {
    source: &'static str,
    size: u64,
    sha: &'static str,
}

impl Asset {
    const fn new(source: &'static str, size: u64, sha: &'static str) -> Self {
        Self { source, size, sha }
    }
    fn name(self) -> &'static str {
        self.source.rsplit('/').next().unwrap()
    }
}

const MODELS: [Asset; 5] = [
    Asset::new(
        "minimax_h3_fl2va_pruned-Q6_K.gguf",
        16586784864,
        "cf9453a5654833fbf4e432d71ae53ad2f58ff8f735aa64d4770f1e182c0a5868",
    ),
    Asset::new(
        "minimax_h3_ref2va_pruned-Q6_K.gguf",
        16554313824,
        "4a7a3b9103844ceec6d1d47c9c099f896770130201ea41d9f5d53bbbf274d0d4",
    ),
    Asset::new(
        "qwen3vl_32b_minimax_h3-Q4_K_M.gguf",
        18218065024,
        "11e6efe70a57ce7f4838c47bdbd1a1c4b8ce10e2b7747f1b065990b70f4b05fc",
    ),
    Asset::new(
        "vae/minimax_h3_video_vae_fp16.safetensors",
        5207808496,
        "7c1f131492e7eddacaac9069a61b81bdd39de5cc96561e677c5eab1cdce5e522",
    ),
    Asset::new(
        "vae/minimax_h3_audio_vae_fp32.safetensors",
        605254808,
        "8e505d95dd1561d47abd43d4238fd40d9bb1ae9e147ed0a4cba778d76ae4db48",
    ),
];
const SD_ZIP: Asset = Asset::new(
    "https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1352-400a530/sd-master-400a530-bin-win-vulkan-x64.zip",
    23999917, "8deed846e8ca3d3aff009f64bbde37b23719b9484e8fd091382640bfecce694a");
const SD_WXA8_ZIP: Asset = Asset::new(
    "https://github.com/deepaktiwari09/Veenara-Studio/releases/download/v1.9.3/sd-400a530-wxa8-bin-win-vulkan-x64.zip",
    23249794, "445638b7852c296aa030e38e7c49ae49d9ce2ee97106c3fb268bd2423a4d5c57");
const FF_ZIP: Asset = Asset::new(
    "https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip",
    119467219,
    "b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd",
);
const ESSENTIALS: [Asset; 2] = [
    Asset::new(
        "ffmpeg.exe",
        110590976,
        "ed8f66cb877087a96f5bbb40a2944f0e764f2ad8870d5cb647360d912e62bc07",
    ),
    Asset::new(
        "ffprobe.exe",
        110374912,
        "df0199f606faa88e9ad192732a7c3987acfb647663534c297772e17730611a08",
    ),
];
const FULL: [Asset; 2] = [
    Asset::new(
        "ffmpeg.exe",
        231078400,
        "3ab4a9c404504ebff6662d6a48661db952f88ee7fb7d5949a711cad7a763b2cf",
    ),
    Asset::new(
        "ffprobe.exe",
        230862848,
        "ff181a5b52664aae7a9f673c3a718440706b33511e8a3e38064ff4f21f1a7bed",
    ),
];

fn cancelled() -> bool {
    STOP.load(Ordering::Relaxed)
}
fn active() -> Result<()> {
    ensure!(
        !cancelled(),
        "Motion setup stopped. Set up again to resume."
    );
    Ok(())
}
fn report(channel: &Channel<Value>, message: impl AsRef<str>) {
    let _ = channel.send(json!({"message":message.as_ref()}));
}
fn hex(hash: ring::digest::Digest) -> String {
    hash.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

fn stream(
    mut input: impl Read,
    mut write: impl FnMut(&[u8]) -> std::io::Result<()>,
    mut done: u64,
    size: u64,
    label: &str,
    channel: &Channel<Value>,
) -> Result<()> {
    let mut buf = vec![0; 1024 * 1024];
    let mut tick = Instant::now();
    report(channel, label);
    while done < size {
        active()?;
        let n = input.read(&mut buf)?;
        ensure!(
            n > 0 && done + n as u64 <= size,
            "Unexpected length: {label}"
        );
        write(&buf[..n])?;
        done += n as u64;
        if tick.elapsed() >= Duration::from_millis(250) {
            report(channel, format!("{label} — {}%", 100 * done / size));
            tick = Instant::now();
        }
    }
    active()
}

fn digest(file: &mut File, name: &str, channel: &Channel<Value>) -> Result<ring::digest::Digest> {
    let mut hash = Hash::new(&SHA256);
    let size = file.metadata()?.len();
    stream(
        file,
        |bytes| {
            hash.update(bytes);
            Ok(())
        },
        0,
        size,
        &format!("Verifying {name}"),
        channel,
    )?;
    Ok(hash.finish())
}

fn matches(path: &Path, asset: Asset, deep: bool, channel: &Channel<Value>) -> Result<bool> {
    if deep {
        active()?;
    }
    if !plain(path)
        || !path
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() == asset.size)
    {
        return Ok(false);
    }
    if !deep {
        return Ok(true);
    }
    let mut f = File::options().read(true).share_mode(1).open(path)?;
    Ok(hex(digest(&mut f, asset.name(), channel)?) == asset.sha)
}

// Never follow a junction to write outside the selected model library.
fn folder(root: &Path, relative: &str, create: bool) -> Result<PathBuf> {
    let mut dir = root.to_owned();
    for part in std::iter::once("").chain(relative.split('/')) {
        dir.push(part);
        if create && !dir.try_exists()? {
            fs::create_dir_all(&dir)?;
        }
        ensure!(
            !dir.try_exists()? || (plain(&dir) && dir.is_dir()),
            "Invalid Motion directory: {}",
            dir.display()
        );
    }
    Ok(dir)
}

// Preserve unrecognized data alongside the replacement, including on a failed swap.
fn publish(stage: &Path, dest: &Path, channel: &Channel<Value>) -> Result<()> {
    active()?;
    if !dest.try_exists()? {
        return Ok(fs::rename(stage, dest)?);
    }
    ensure!(
        plain(dest) && dest.is_file() == stage.is_file(),
        "Unsafe replacement: {}",
        dest.display()
    );
    let backup = tempfile::Builder::new()
        .prefix("motion-backup-")
        .tempdir_in(dest.parent().unwrap())?;
    let saved = backup.keep().join(dest.file_name().unwrap());
    fs::rename(dest, &saved)?;
    if let Err(e) = fs::rename(stage, dest) {
        fs::rename(&saved, dest)
            .with_context(|| format!("Original retained at {}", saved.display()))?;
        return Err(e.into());
    }
    report(
        channel,
        format!("Previous copy saved at {}", saved.display()),
    );
    Ok(())
}

fn download(dir: &Path, a: Asset, channel: &Channel<Value>) -> Result<()> {
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };
    let dest = dir.join(a.name());
    let part = dir.join(format!("{}.motion-part", a.name()));
    ensure!(
        !part.try_exists()? || (plain(&part) && part.is_file()),
        "Invalid partial download"
    );
    let mut out = File::options()
        .create(true)
        .append(true)
        .share_mode(0)
        .open(&part)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: out owns this handle for the call and info is writable.
    let ok = unsafe { GetFileInformationByHandle(out.as_raw_handle(), &mut info) };
    ensure!(
        ok != 0 && info.nNumberOfLinks == 1,
        "Refusing linked partial download"
    );
    let offset = out.metadata()?.len();
    if offset < a.size {
        active()?;
        ensure!(
            fs2::available_space(dir)? >= a.size - offset,
            "Insufficient disk space for {}",
            a.name()
        );
        let url = if a.source.starts_with("https://") {
            a.source.to_owned()
        } else {
            format!("{HF}{}", a.source)
        };
        let label = format!("Downloading {}", a.name());
        report(channel, &label);
        let client = reqwest::blocking::Client::builder()
            .https_only(true)
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(6 * 3600))
            .user_agent("Veenara-Studio")
            .build()?;
        let mut req = client.get(url);
        if offset > 0 {
            req = req.header("Range", format!("bytes={offset}-"));
        }
        let response = req
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(|e| e.without_url())?;
        let expected = format!("bytes {offset}-{}/{}", a.size - 1, a.size);
        ensure!(
            (offset == 0 && response.status() == 200)
                || (response.status() == 206
                    && response
                        .headers()
                        .get("content-range")
                        .and_then(|h| h.to_str().ok())
                        == Some(expected.as_str())),
            "Unexpected server range for {}",
            a.name()
        );
        stream(
            response,
            |b| out.write_all(b),
            offset,
            a.size,
            &label,
            channel,
        )?;
        out.sync_all()?;
    }
    drop(out);
    if !matches(&part, a, true, channel)? {
        fs::remove_file(part)?;
        anyhow::bail!(
            "Size or SHA-256 mismatch for {}. Set up again to retry.",
            a.name()
        );
    }
    publish(&part, &dest, channel)
}

fn sd_ready(
    dir: &Path,
    expected_bytes: u64,
    expected_hash: &str,
    deep: bool,
    channel: &Channel<Value>,
) -> Result<bool> {
    if !dir.is_dir() || !plain(&dir.join("sd-cli.exe")) {
        return Ok(false);
    }
    let mut files = Vec::new();
    let mut bytes = 0;
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("dll"))
            || path.ends_with("sd-cli.exe")
        {
            if !plain(&path) || !path.is_file() {
                return Ok(false);
            }
            bytes += path.metadata()?.len();
            files.push(path);
        }
    }
    if bytes != expected_bytes || files.len() != 14 {
        return Ok(false);
    }
    if !deep {
        return Ok(true);
    }
    files.sort_by(|a, b| a.file_name().cmp(&b.file_name()));
    let mut hash = Hash::new(&SHA256);
    for path in files {
        let name = path.file_name().unwrap().to_string_lossy();
        hash.update(name.as_bytes());
        hash.update(digest(&mut File::open(&path)?, &name, channel)?.as_ref());
    }
    Ok(hex(hash.finish()) == expected_hash)
}

fn unpack(root: &Path, archive: Asset, stage: &Path, channel: &Channel<Value>) -> Result<()> {
    let cache = folder(root, "Runtimes/Downloads", true)?;
    let path = cache.join(archive.name());
    if !matches(&path, archive, true, channel)? {
        download(&cache, archive, channel)?;
    }
    let mut zip = zip::ZipArchive::new(File::open(path)?)?;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i)?;
        if !entry.is_file() {
            continue;
        }
        let path = entry.enclosed_name().context("Invalid runtime ZIP path")?;
        let name = path
            .file_name()
            .context("Missing runtime filename")?
            .to_string_lossy();
        let target = if archive.name() == SD_ZIP.name() || archive.name() == SD_WXA8_ZIP.name() {
            if path.components().count() != 1 {
                continue;
            }
            stage.join(name.as_ref())
        } else if ESSENTIALS.iter().any(|a| a.name() == name)
            && path.ends_with(Path::new("bin").join(name.as_ref()))
        {
            stage.join(name.as_ref())
        } else if (name.eq_ignore_ascii_case("LICENSE") || name.eq_ignore_ascii_case("LICENSE.txt"))
            && path.components().count() <= 2
            && !stage.join("LICENSE.txt").exists()
        {
            stage.join("LICENSE.txt")
        } else {
            continue;
        };
        let size = entry.size();
        let mut out = File::create_new(target)?;
        stream(
            &mut entry,
            |b| out.write_all(b),
            0,
            size,
            &format!("Installing {name}"),
            channel,
        )?;
    }
    Ok(())
}

fn ff_status(dir: &Path, deep: bool, channel: &Channel<Value>) -> Result<[(bool, u64); 2]> {
    let mut result = [(false, 0); 2];
    for i in 0..2 {
        let path = dir.join(ESSENTIALS[i].name());
        let a = if path.metadata().is_ok_and(|m| m.len() == FULL[i].size) {
            FULL[i]
        } else {
            ESSENTIALS[i]
        };
        result[i] = (matches(&path, a, deep, channel)?, a.size);
    }
    Ok(result)
}

fn install_ff(dir: &Path, root: &Path, channel: &Channel<Value>) -> Result<()> {
    let stage = tempfile::tempdir_in(dir.parent().unwrap())?;
    let mut copied = false;
    for bin in
        env::split_paths(&env::var_os("PATH").unwrap_or_default()).filter(|p| p.is_absolute())
    {
        if ff_status(&bin, true, channel)?.iter().all(|s| s.0) {
            for a in ESSENTIALS {
                active()?;
                fs::copy(bin.join(a.name()), stage.path().join(a.name()))?;
            }
            copied = true;
            break;
        }
    }
    if !copied {
        unpack(root, FF_ZIP, stage.path(), channel)?;
    }
    ensure!(
        ff_status(stage.path(), true, channel)?.iter().all(|s| s.0),
        "FFmpeg verification failed"
    );
    publish(stage.path(), dir, channel)
}

fn run(action: &str, channel: &Channel<Value>) -> Result<Value> {
    let root = env::var_os("VEENARA_MOTION_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\AI-Models"));
    ensure!(root.is_absolute(), "Motion root must be an absolute path");
    let setup = action == "setup";
    let deep = action != "inventory";
    let mut files = Vec::new();
    let models = folder(&root, "Video/MiniMax-H3", setup)?;
    for a in MODELS {
        let mut ready = matches(&models.join(a.name()), a, deep, channel)?;
        if setup && !ready {
            download(&models, a, channel).with_context(|| format!("Installing {}", a.name()))?;
            ready = true;
        }
        files.push(json!({"name":a.name(),"size":a.size,"ready":ready}));
    }
    let runtimes = folder(&root, "Runtimes", setup)?;
    for (dir_name, label, expected_bytes, expected_hash, zip) in [
        (SD, "sd-cli.exe", SD_BYTES, SD_HASH, SD_ZIP),
        (
            SD_WXA8,
            "sd-cli.exe (W3/W5/W6)",
            SD_WXA8_BYTES,
            SD_WXA8_HASH,
            SD_WXA8_ZIP,
        ),
    ] {
        let sd = folder(&root, &format!("Runtimes/{dir_name}"), false)?;
        let mut ready = sd_ready(&sd, expected_bytes, expected_hash, deep, channel)?;
        if setup && !ready {
            let stage = tempfile::tempdir_in(&runtimes)?;
            unpack(&root, zip, stage.path(), channel)?;
            ensure!(
                sd_ready(stage.path(), expected_bytes, expected_hash, true, channel)?,
                "Vulkan runtime verification failed ({dir_name})"
            );
            publish(stage.path(), &sd, channel)?;
            ready = true;
        }
        files.push(json!({"name":label,"size":expected_bytes,"ready":ready}));
    }
    folder(&root, "Runtimes/ffmpeg", setup)?;
    let bin = folder(&root, "Runtimes/ffmpeg/bin", false)?;
    let mut status = ff_status(&bin, deep, channel)?;
    if setup && status.iter().any(|s| !s.0) {
        install_ff(&bin, &root, channel)?;
        status = ff_status(&bin, false, channel)?;
    }
    for (a, (ready, size)) in ESSENTIALS.into_iter().zip(status) {
        files.push(json!({"name":a.name(),"size":size,"ready":ready}));
    }
    let ready = files.iter().all(|f| f["ready"] == true);
    let message = match (ready, deep) {
        (true, true) => "Motion models and runtimes verified. Ready for offline use.",
        (true, false) => "All expected file sizes match. Verify to check SHA-256.",
        _ => "Motion files are missing or damaged. Set up to install or repair them.",
    };
    Ok(json!({"root":root,"files":files,"ready":ready,"message":message}))
}

#[tauri::command]
pub async fn motion_setup(action: String, progress: Channel<Value>) -> Result<Value, String> {
    blocking(move || {
        if action == "inventory" {
            return run(&action, &progress);
        }
        ensure!(
            matches!(action.as_str(), "verify" | "setup"),
            "Unknown Motion setup action"
        );
        let _guard = BUSY
            .try_lock()
            .map_err(|_| anyhow::anyhow!("Motion setup is already running"))?;
        STOP.store(false, Ordering::Relaxed);
        let mut ticket = crate::engine::Ticket::new("Model setup").map_err(anyhow::Error::msg)?;
        report(&progress, "Waiting for the engine queue");
        ticket.wait(cancelled).map_err(anyhow::Error::msg)?;
        let result = run(&action, &progress);
        ticket
            .finish(if result.is_ok() {
                "completed"
            } else if cancelled() {
                "cancelled"
            } else {
                "failed"
            })
            .map_err(anyhow::Error::msg)?;
        result
    })
    .await
}

#[tauri::command]
pub fn stop_motion_setup() {
    STOP.store(true, Ordering::Relaxed);
}

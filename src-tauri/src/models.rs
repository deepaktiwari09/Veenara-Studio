use crate::{
    local::{blocking, home, plain},
    manage, PRODUCTS,
};
use anyhow::{anyhow, bail, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::ipc::Channel;
use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};

pub mod sound;
mod transfer;

static PAUSED: AtomicBool = AtomicBool::new(false);

#[derive(Deserialize, Serialize, Debug)]
struct Asset {
    name: String,
    size: u64,
    hash: String,
    #[serde(default)]
    url: String,
}
#[derive(Deserialize, Serialize, Debug)]
struct Package {
    id: String,
    title: String,
    detail: String,
    license: String,
    #[serde(default, rename = "licenseUrl")]
    license_url: String,
    #[serde(default)]
    restricted: bool,
    #[serde(default)]
    optional: bool,
    #[serde(default)]
    image: bool,
    #[serde(default)]
    vram: u64,
    ram: u64,
    vulkan: bool,
    files: Vec<Asset>,
    binaries: Vec<Asset>,
}
fn catalog() -> Vec<Package> {
    let mut packages: Vec<Package> = serde_json::from_str(include_str!("../models.json")).expect("bundled model catalog");
    packages.extend(serde_json::from_str::<Vec<Package>>(include_str!("../image-profiles.json")).expect("Canvas profiles"));
    packages
}

#[derive(Default, Deserialize, Serialize)]
struct Library {
    destination: Option<PathBuf>,
    sources: Vec<PathBuf>,
    verified: BTreeMap<String, Record>,
}
#[derive(Deserialize, Serialize)]
struct Record {
    folder: PathBuf,
    stamps: Vec<(String, u64, u64)>,
}

impl Library {
    fn load(base: &Path) -> Result<Self> {
        let file = base.join("models-v1.json");
        if !file.try_exists()? {
            return Ok(Self::default());
        }
        let mut lib: Self = serde_json::from_reader(File::open(file)?)?;
        if let Some(previous) = lib.destination.take() {
            if !lib.sources.contains(&previous) {
                lib.sources.push(previous);
            }
        }
        Ok(lib)
    }
    fn save(&self, base: &Path) -> Result<()> {
        fs::create_dir_all(base)?;
        let mut temp = tempfile::NamedTempFile::new_in(base)?;
        serde_json::to_writer_pretty(&mut temp, self)?;
        temp.as_file().sync_all()?;
        temp.persist(base.join("models-v1.json"))?;
        Ok(())
    }
    fn root(&self, base: &Path) -> PathBuf {
        base.join("Models")
    }
}
fn length(path: &Path) -> u64 {
    fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

impl Package {
    // The transfer layer creates only the package root. Check each intermediate
    // directory before descending so a junction cannot redirect nested writes.
    fn check_layout(&self, folder: &Path, install: bool) -> Result<()> {
        if install {
            let root = folder.parent().context("Missing model root")?;
            fs::create_dir_all(root)?;
            ensure!(plain(root), "Linked model root");
            fs::create_dir_all(folder)?;
        }
        ensure!(
            plain(folder) && folder.is_dir(),
            "Missing or linked model folder"
        );
        for file in &self.files {
            let mut dir = folder.to_owned();
            let mut parts = Path::new(&file.name).components().peekable();
            while let Some(part) = parts.next() {
                let std::path::Component::Normal(name) = part else {
                    bail!("Invalid model path: {}", file.name);
                };
                if parts.peek().is_none() {
                    break;
                }
                dir.push(name);
                if install && !dir.try_exists()? {
                    fs::create_dir(&dir)?;
                }
                ensure!(
                    plain(&dir) && dir.is_dir(),
                    "Missing or linked folder: {}",
                    dir.display()
                );
            }
        }
        Ok(())
    }

    fn confirm_download(&self, bytes: u64) -> Result<()> {
        let terms = if self.image && self.restricted && !self.id.starts_with("minimax-") {
            "Check the model-specific license above before downloading. Choose Yes to confirm eligibility and accept its terms."
        } else if self.image && self.restricted {
            "Review the MiniMax license, including territory and output restrictions and section IV for hosted and commercial use. Choose Yes to confirm eligibility and accept the terms."
        } else if self.restricted {
            "Provider: Deepak Kumar Tiwari, DT Workspace. Tencent is not affiliated with, associated with, sponsoring or endorsing Forge or Studio.\n\n\
             The EU, UK and South Korea are excluded for both models and outputs. \
             The acceptable use policy and redistribution conditions apply. Do not improve \
             unrelated AI models with these works or outputs. Over 1 million monthly active \
             users across products in the month before release requires separate authorization. \
             Packages may contain Python code and serialized checkpoints.\n\n\
             By choosing Yes you confirm eligibility and accept the license and use policy."
        } else {
            "Choose Yes to download this optional package."
        };
        let answer = rfd::MessageDialog::new()
            .set_title(if self.image { "Download Canvas image model?" } else { "Download optional Forge model?" })
            .set_description(format!(
                "{} · {bytes} bytes from Hugging Face\n{}\n\n{}\n{}\n\n{terms}",
                self.title, self.detail, self.license, self.license_url
            ))
            .set_buttons(rfd::MessageButtons::YesNo)
            .set_level(rfd::MessageLevel::Warning)
            .show();
        ensure!(
            answer == rfd::MessageDialogResult::Yes,
            "Download declined: {}",
            self.title
        );
        Ok(())
    }

    fn subdir(&self) -> &str {
        match self.id.as_str() {
            "alignment" | "whisper" => "transcription",
            "moss" => "moss-v2",
            "tools" => "audio-tools",
            "seed" => "seed-vc",
            other => other,
        }
    }
    fn runtime(&self, folder: &Path) -> PathBuf {
        if self.id == "moss" {
            folder.join("runtime")
        } else {
            folder.to_owned()
        }
    }
    fn data(&self, folder: &Path, file: &Asset) -> PathBuf {
        if self.id == "moss"
            && file.name.ends_with(".gguf")
            && folder.join("models").join(&file.name).is_file()
        {
            folder.join("models").join(&file.name)
        } else {
            folder.join(&file.name)
        }
    }
    fn extracted(&self, folder: &Path) -> bool {
        !self.binaries.is_empty()
            && self
                .binaries
                .iter()
                .all(|a| length(&self.runtime(folder).join(&a.name)) == a.size)
    }
    fn assets<'a>(&'a self, folder: &Path) -> Vec<(&'a Asset, PathBuf)> {
        let extracted = self.extracted(folder);
        let mut paths: Vec<_> = self
            .files
            .iter()
            .filter(|a| !extracted || !a.name.ends_with(".zip"))
            .map(|a| (a, self.data(folder, a)))
            .collect();
        if extracted {
            paths.extend(
                self.binaries
                    .iter()
                    .map(|a| (a, self.runtime(folder).join(&a.name))),
            );
        }
        paths
    }
    fn stamps(&self, folder: &Path) -> Option<Vec<(String, u64, u64)>> {
        use std::os::windows::fs::MetadataExt;
        if self.optional {
            // Forge indexes registered paths by their final directory name.
            if folder.file_name()? != self.subdir() {
                return None;
            }
            self.check_layout(folder, false).ok()?;
        }
        if !self.binaries.is_empty() && !self.extracted(folder) {
            return None;
        }
        self.assets(folder)
            .iter()
            .map(|(a, path)| {
                if self.optional && !plain(path) {
                    return None;
                }
                let meta = fs::metadata(path).ok()?;
                (meta.is_file() && meta.len() == a.size)
                    .then(|| (a.hash.clone(), meta.last_write_time(), meta.len()))
            })
            .collect()
    }
    fn managed(&self, base: &Path, lib: &Library) -> PathBuf {
        if self.image {
            return image_root().join(self.subdir());
        }
        lib.root(base).join(self.subdir())
    }
    fn locate(&self, base: &Path, lib: &Library) -> PathBuf {
        let managed = self.managed(base, lib);
        // Both image engines load this exact layout, not Studio registry aliases.
        if self.image {
            return managed;
        }
        let mut candidates = Vec::new();
        if let Some(record) = lib.verified.get(&self.id) {
            candidates.push(record.folder.clone())
        }
        candidates.push(managed.clone());
        let local = base.parent().and_then(Path::parent).unwrap_or(base);
        let sound = local.join("io.github.deepaktiwari09.audioagentstudio");
        let shared = PathBuf::from(r"C:\AI-Models");
        for root in lib.sources.iter().chain([&sound, &shared]) {
            candidates.push(root.join(self.subdir()));
            candidates.push(root.clone());
            match self.id.as_str() {
                "drama" => {
                    candidates.push(root.join("Speech/Drama-3-GGUF-V2-Q2-Experts-Q8-Backbone"))
                }
                "runtime" => {
                    candidates.push(root.join("Runtimes/audio.cpp-v0.9.4-windows-vulkan-drama"))
                }
                "moss" => candidates.push(root.join("Sound-Effects/MOSS-SFX-v2")),
                _ => {}
            }
        }
        if self.optional {
            candidates.push(Path::new(r"C:\Projects\Games\models").join(self.subdir()));
        }
        candidates
            .into_iter()
            .find(|dir| self.stamps(dir).is_some())
            .unwrap_or(managed)
    }
    fn valid_record(&self, lib: &Library) -> Option<PathBuf> {
        let record = lib.verified.get(&self.id)?;
        if self.image && record.folder != image_root().join(self.subdir()) {
            return None;
        }
        (self.stamps(&record.folder)? == record.stamps).then(|| record.folder.clone())
    }
    fn view(&self, base: &Path, lib: &Library) -> Value {
        let folder = self.locate(base, lib);
        let mut needed = 0;
        let mut partial = 0;
        for (asset, path) in self.assets(&folder) {
            if length(&path) != asset.size {
                let part = length(&transfer::partial(&path)).min(asset.size);
                needed += asset.size - part;
                partial += part;
            }
        }
        json!({"id":self.id,"title":self.title,"detail":self.detail,"license":self.license,
            "optional":self.optional,"image":self.image,"restricted":self.restricted,"licenseUrl":self.license_url,"vram":self.vram,
            "ram":self.ram,"vulkan":self.vulkan,"folder":folder,"verified":self.valid_record(lib).is_some(),
            "found":self.stamps(&folder).is_some(),"partial":partial,"needed":needed,
            "size":self.files.iter().map(|f|f.size).sum::<u64>(),
            "sources":self.files.iter().map(|a|&a.url).collect::<Vec<_>>()})
    }
}

fn image_root() -> PathBuf {
    std::env::var_os("VEENARA_FORGE_AI_ROOT")
        .map(PathBuf::from)
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| PathBuf::from(r"C:\AI-Models"))
        .join("Images")
}

fn free_space(root: &Path) -> Result<u64> {
    Ok(fs2::available_space(root.ancestors().find(|d| d.is_dir()).context("Storage unavailable")?)?)
}

fn hardware(root: &Path) -> Result<Value> {
    let mut sys = sysinfo::System::new();
    sys.refresh_memory();
    sys.refresh_cpu_all();
    let mut adapters = vec![];
    if let Ok(class) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(
        r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}",
    ) {
        for key in class
            .enum_keys()
            .flatten()
            .filter(|k| k.parse::<u32>().is_ok())
        {
            let Ok(gpu) = class.open_subkey(key) else {
                continue;
            };
            if let Ok(name) = gpu.get_value::<String, _>("DriverDesc") {
                let memory = gpu
                    .get_value::<u64, _>("HardwareInformation.qwMemorySize")
                    .ok();
                adapters.push(json!({"name":name,"memory":memory}));
            }
        }
    }
    let path = std::env::var_os("PATH").unwrap_or_default();
    let media = ["ffmpeg.exe", "ffprobe.exe"]
        .iter()
        .all(|file| std::env::split_paths(&path).any(|dir| dir.join(file).is_file()));
    let vulkan = std::env::var_os("SystemRoot")
        .is_some_and(|d| PathBuf::from(d).join("System32/vulkan-1.dll").is_file());
    let free = free_space(root)?;
    Ok(
        json!({"cpu":sys.cpus().first().map(|c|c.brand()),"threads":sys.cpus().len(),
        "memory":sys.total_memory(),"available":sys.available_memory(),"free":free,"gpus":adapters,
        "vulkan":vulkan,"media":media}),
    )
}

pub(crate) fn inventory(base: &Path) -> Result<Value> {
    let lib = Library::load(base)?;
    let root = lib.root(base);
    Ok(json!({"root":root,"imageRoot":image_root(),"imageFree":free_space(&image_root()).ok(),"hardware":hardware(&root)?,
        "packages":catalog().iter().map(|p|p.view(base,&lib)).collect::<Vec<_>>() }))
}
#[tauri::command]
pub async fn model_inventory() -> Result<Value, String> {
    blocking(|| inventory(&home()?)).await
}

#[tauri::command]
pub async fn choose_folder(app: tauri::AppHandle) -> Result<(), String> {
    blocking(move||{
        let Some(folder)=rfd::FileDialog::new().set_title("Find existing model files").pick_folder() else {return Ok(())};
        ensure!(plain(&folder) && matches!(folder.components().next(),Some(std::path::Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_))),"Choose a local drive folder.");
        let _guard=manage::launch_guard(&app).map_err(|e|anyhow!(e))?;
        let base=home()?;
        let mut lib=Library::load(&base)?;
        if !lib.sources.contains(&folder) {lib.sources.insert(0,folder);}
        lib.save(&base)
    }).await
}

fn order(ids: &[String]) -> Result<Vec<Package>> {
    let mut all = catalog();
    ensure!(
        !ids.is_empty() && ids.iter().all(|id| all.iter().any(|p| &p.id == id)),
        "Select a known package."
    );
    let needs_runtime = all.iter().any(|p| p.vulkan && !p.image && ids.contains(&p.id));
    all.retain(|p| {
        ids.contains(&p.id)
            || (needs_runtime && p.id == "runtime")
            || (p.id == "whisper" && ids.iter().any(|id| id == "alignment"))
    });
    all.sort_by_key(|p| p.id != "runtime");
    Ok(all)
}

#[tauri::command]
pub fn pause_models() {
    PAUSED.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub async fn prepare_models(
    app: tauri::AppHandle,
    ids: Vec<String>,
    download: bool,
    limit: u64,
    progress: Channel<Value>,
) -> Result<(), String> {
    blocking(move || {
        PAUSED.store(false, Ordering::Relaxed);
        let mut ticket=crate::engine::Ticket::new("Model setup").map_err(anyhow::Error::msg)?;
        let _=progress.send(json!({"stage":"Waiting for engine queue","title":"Model setup","file":"","bytes":0,"total":0}));
        ticket.wait(||PAUSED.load(Ordering::Relaxed)).map_err(anyhow::Error::msg)?;
        let result=(||->Result<()>{
        let _guard = manage::launch_guard(&app).map_err(|e| anyhow!(e))?;
        let base = home()?;
        let mut lib = Library::load(&base)?;
        let plans = order(&ids)?;
        let transcription = lib.root(&base).join("transcription");
        let split = plans.iter().any(|p| p.id=="alignment") &&
            plans.iter().filter(|p| matches!(p.id.as_str(),"alignment"|"whisper"))
                .map(|p|p.locate(&base,&lib)).collect::<std::collections::BTreeSet<_>>().len()>1;
        let copy_bytes = if split {
            ensure!(download,"Whisper and alignment are in separate folders. Use Set up to assemble a local copy.");
            plans.iter().filter(|p|p.subdir()=="transcription" && p.locate(&base,&lib)!=transcription)
                .flat_map(|p|&p.files).map(|a|a.size).sum::<u64>()
        } else {0};
        let needed: u64 = plans
            .iter()
            .map(|p| p.view(&base, &lib)["needed"].as_u64().unwrap())
            .sum();
        if download {
            ensure!(
                needed <= limit,
                "Download estimate changed. Refresh and review the selection."
            );
            let images: u64 = plans.iter().filter(|p|p.image)
                .map(|p|p.view(&base,&lib)["needed"].as_u64().unwrap()).sum();
            for (root, bytes) in [(image_root(),images),(lib.root(&base),needed-images+copy_bytes)] {
                if bytes > 0 {
                    ensure!(root.is_absolute() && free_space(&root)? >= bytes + 256 * 1024 * 1024,
                        "Insufficient space or invalid model location: {}",root.display());
                }
            }
        }
        let mut budget = if download { limit } else { 0 };
        let mut runtime_ready = false;
        for p in plans {
            let mut folder = p.locate(&base, &lib);
            let managed = folder == p.managed(&base,&lib);
            if p.image {
                ensure!(folder.is_absolute(), "Set VEENARA_FORGE_AI_ROOT to an absolute directory.");
            }
            let report = |stage: &str, name: &str, bytes: u64, total: u64| {
                if let Some(percent)=bytes.saturating_mul(100).checked_div(total) {let _=ticket.progress(percent.min(100) as u8);}
                let _ = progress.send(
                    json!({"stage":stage,"title":p.title,"file":name,"bytes":bytes,"total":total}),
                );
            };
            let mut install = download && managed;
            if p.optional || p.restricted {
                // A complete local selection is strictly verify-only, even if a file
                // vanishes later or the batch has spare download budget.
                install = install && p.stamps(&folder).is_none();
                if install {
                    p.confirm_download(p.view(&base, &lib)["needed"].as_u64().unwrap())?;
                }
                p.check_layout(&folder, install)?;
            }
            if p.image && download && !runtime_ready {
                report("Setting up Canvas Python and Vulkan", "", 0, 0);
                crate::mcp::setup_canvas()?;
                runtime_ready = true;
            }
            if lib.verified.remove(&p.id).is_some() {lib.save(&base)?;}
            if split && p.subdir()=="transcription" && folder!=transcription {
                transfer::assemble(&p,&folder,&transcription,&report)?;
                folder=transcription.clone();
            }
            transfer::prepare(&p, &folder, install, &mut budget, &report)
                .with_context(|| format!("{} · {}", p.title, folder.display()))?;
            let stamps = p
                .stamps(&folder)
                .context("Runtime or model missing after setup")?;
            lib.verified.insert(p.id, Record { folder, stamps });
            lib.save(&base)?;
        }
        Ok(())
        })();
        ticket.finish(if result.is_ok(){"completed"}else if PAUSED.load(Ordering::Relaxed){"cancelled"}else{"failed"}).map_err(anyhow::Error::msg)?;
        result
    })
    .await
}

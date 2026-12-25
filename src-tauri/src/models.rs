use crate::{manage, PRODUCTS};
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
    ram: u64,
    vulkan: bool,
    files: Vec<Asset>,
    binaries: Vec<Asset>,
}
fn catalog() -> Vec<Package> {
    serde_json::from_str(include_str!("../models.json")).expect("bundled model catalog")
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

fn home() -> Result<PathBuf> {
    Ok(
        PathBuf::from(std::env::var_os("LOCALAPPDATA").context("Local data folder unavailable")?)
            .join("OpenSchooler/Veenara"),
    )
}
impl Library {
    fn load(base: &Path) -> Result<Self> {
        let file = base.join("models-v1.json");
        if !file.try_exists()? {
            return Ok(Self::default());
        }
        Ok(serde_json::from_reader(File::open(file)?)?)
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
        self.destination
            .clone()
            .unwrap_or_else(|| base.join("Models"))
    }
}
fn plain(path: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    fs::symlink_metadata(path).is_ok_and(|m| m.file_attributes() & 0x400 == 0)
}
fn length(path: &Path) -> u64 {
    fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

impl Package {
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
        if !self.binaries.is_empty() && !self.extracted(folder) {
            return None;
        }
        self.assets(folder)
            .iter()
            .map(|(a, path)| {
                let meta = fs::metadata(path).ok()?;
                (meta.is_file() && meta.len() == a.size)
                    .then(|| (a.hash.clone(), meta.last_write_time(), meta.len()))
            })
            .collect()
    }
    fn locate(&self, base: &Path, lib: &Library) -> PathBuf {
        let managed = lib.root(base).join(self.subdir());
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
        candidates
            .into_iter()
            .find(|dir| self.stamps(dir).is_some())
            .unwrap_or(managed)
    }
    fn valid_record(&self, lib: &Library) -> Option<PathBuf> {
        let record = lib.verified.get(&self.id)?;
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
            "ram":self.ram,"vulkan":self.vulkan,"folder":folder,"verified":self.valid_record(lib).is_some(),
            "found":self.stamps(&folder).is_some(),"partial":partial,"needed":needed,
            "size":self.files.iter().map(|f|f.size).sum::<u64>(),
            "sources":self.files.iter().map(|a|&a.url).collect::<Vec<_>>()})
    }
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
    let free = fs2::available_space(
        root.ancestors()
            .find(|d| d.is_dir())
            .context("Storage unavailable")?,
    )?;
    Ok(
        json!({"cpu":sys.cpus().first().map(|c|c.brand()),"threads":sys.cpus().len(),
        "memory":sys.total_memory(),"available":sys.available_memory(),"free":free,"gpus":adapters,
        "vulkan":vulkan,"media":media}),
    )
}

fn inventory(base: &Path) -> Result<Value> {
    let lib = Library::load(base)?;
    let root = lib.root(base);
    Ok(json!({"root":root,"hardware":hardware(&root)?,
        "packages":catalog().iter().map(|p|p.view(base,&lib)).collect::<Vec<_>>() }))
}
async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{e:#}"))
}
#[tauri::command]
pub async fn model_inventory() -> Result<Value, String> {
    blocking(|| inventory(&home()?)).await
}

#[tauri::command]
pub async fn choose_folder(app: tauri::AppHandle, destination: bool) -> Result<(), String> {
    blocking(move||{
        let Some(folder)=rfd::FileDialog::new().set_title(if destination {"Choose parent for Veenara Models"}else{"Choose existing model package or library"}).pick_folder() else {return Ok(())};
        ensure!(plain(&folder) && matches!(folder.components().next(),Some(std::path::Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_))),"Choose a local drive folder.");
        let _guard=manage::launch_guard(&app).map_err(|e|anyhow!(e))?;
        let base=home()?;
        let mut lib=Library::load(&base)?;
        if destination {
            let previous=lib.root(&base);
            if !lib.sources.contains(&previous){lib.sources.push(previous);}
            lib.destination=Some(folder.join("Veenara Models"));
        } else if !lib.sources.contains(&folder) {lib.sources.insert(0,folder);}
        lib.save(&base)
    }).await
}

fn order(ids: &[String]) -> Result<Vec<Package>> {
    let mut all = catalog();
    ensure!(
        !ids.is_empty() && ids.iter().all(|id| all.iter().any(|p| &p.id == id)),
        "Select a known package."
    );
    let needs_runtime = all.iter().any(|p| p.vulkan && ids.contains(&p.id));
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
        let _guard = manage::launch_guard(&app).map_err(|e| anyhow!(e))?;
        PAUSED.store(false, Ordering::Relaxed);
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
            ensure!(
                hardware(&lib.root(&base))?["free"].as_u64().unwrap() >= needed + copy_bytes + 256 * 1024 * 1024,
                "Insufficient free space for this selection."
            );
        }
        let mut budget = if download { limit } else { 0 };
        for p in plans {
            let mut folder = p.locate(&base, &lib);
            let managed = folder == lib.root(&base).join(p.subdir());
            let report = |stage: &str, name: &str, bytes: u64, total: u64| {
                let _ = progress.send(
                    json!({"stage":stage,"title":p.title,"file":name,"bytes":bytes,"total":total}),
                );
            };
            if lib.verified.remove(&p.id).is_some() {lib.save(&base)?;}
            if split && p.subdir()=="transcription" && folder!=transcription {
                transfer::assemble(&p,&folder,&transcription,&report)?;
                folder=transcription.clone();
            }
            transfer::prepare(&p, &folder, download && managed, &mut budget, &report)
                .with_context(|| format!("{} · {}", p.title, folder.display()))?;
            let stamps = p
                .stamps(&folder)
                .context("Runtime or model missing after setup")?;
            lib.verified.insert(p.id, Record { folder, stamps });
            lib.save(&base)?;
        }
        Ok(())
    })
    .await
}

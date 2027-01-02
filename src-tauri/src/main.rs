#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;
mod library;
mod local;
mod manage;
mod mcp;
mod models;
mod motion;
mod motion_setup;
mod upscale;
mod offline;
mod prompt_posters;
mod prompts;
mod queue;
mod releases;

use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    process::Command,
};
use winreg::{
    enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
    RegKey,
};

struct Product {
    id: &'static str,
    // Windows display name and executable, newest identity first.
    editions: &'static [(&'static str, &'static str)],
}

const PRODUCTS: [Product; 6] = [
    Product {
        id: "film",
        editions: &[
            ("Veenara Film", "veenara-film.exe"),
            ("Video Agent Studio", "video-agent-studio.exe"),
        ],
    },
    Product {
        id: "sound",
        editions: &[
            ("Veenara Sound", "veenara-sound.exe"),
            ("Audio Agent Studio", "audio-agent-studio.exe"),
        ],
    },
    Product {
        id: "worlds",
        editions: &[("Veenara Worlds", "veenara-worlds.exe")],
    },
    Product {
        id: "forge",
        editions: &[("Veenara Forge", "veenara-forge.exe")],
    },
    Product {
        id: "canvas",
        editions: &[("Veenara Canvas", "veenara-canvas.exe")],
    },
    Product {
        id: "motion",
        editions: &[("Veenara Motion", "veenara-motion.exe")],
    },
];

#[derive(Debug, Serialize)]
struct Installation {
    name: &'static str,
    path: PathBuf,
    version: Option<String>,
}

#[derive(Debug, Serialize)]
struct Entry {
    id: &'static str,
    installation: Option<Installation>,
    management: Result<manage::Options, String>,
}

fn registered(name: &str) -> Vec<(PathBuf, Option<String>)> {
    let mut locations = Vec::new();
    for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        let Ok(root) = RegKey::predef(hive)
            .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Uninstall")
        else {
            continue;
        };
        // MSI uses a GUID as the subkey instead of the product name.
        for key in root
            .enum_keys()
            .flatten()
            .filter(|k| k == name || k.starts_with('{'))
        {
            let Ok(app) = root.open_subkey(key) else {
                continue;
            };
            if app.get_value::<String, _>("DisplayName").ok().as_deref() != Some(name) {
                continue;
            }
            if let Ok(folder) = app.get_value::<String, _>("InstallLocation") {
                let path = PathBuf::from(folder.trim_matches('"'));
                if matches!(path.components().next(), Some(std::path::Component::Prefix(p))
                    if matches!(p.kind(), std::path::Prefix::Disk(_)))
                    && path.is_absolute()
                {
                    locations.push((path, app.get_value("DisplayVersion").ok()));
                }
            }
        }
    }
    locations
}

impl Product {
    fn mirrored(&self) -> bool {
        matches!(self.id, "worlds" | "forge" | "canvas" | "motion")
    }

    fn detect(
        &self,
        roots: &[PathBuf],
        lookup: impl Fn(&str) -> Vec<(PathBuf, Option<String>)>,
    ) -> Option<Installation> {
        for &(name, exe) in self.editions {
            let defaults = roots.iter().map(|root| (root.join(name), None));
            for (folder, version) in lookup(name).into_iter().chain(defaults) {
                let path = folder.join(exe);
                if path.is_file() {
                    return Some(Installation {
                        name,
                        path,
                        version,
                    });
                }
            }
        }
        None
    }

    fn installed(&self) -> Option<Installation> {
        let roots: Vec<_> = ["LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"]
            .into_iter()
            .filter_map(std::env::var_os)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .collect();
        self.detect(&roots, registered)
    }
}

#[tauri::command]
fn inventory(app: tauri::AppHandle) -> Vec<Entry> {
    PRODUCTS
        .iter()
        .map(|p| Entry {
            id: p.id,
            installation: p.installed(),
            management: manage::available(&app, p),
        })
        .collect()
}

fn start(path: &Path) -> Result<(), String> {
    let mut child = Command::new(path)
        .current_dir(path.parent().ok_or("Invalid installation directory")?)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| format!("Could not start the application: {e}"))?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[tauri::command]
fn launch(app: tauri::AppHandle, id: String) -> Result<String, String> {
    let _guard = manage::launch_guard(&app)?;
    launch_product(id)
}

fn launch_product(id: String) -> Result<String, String> {
    // Recheck disk on every launch; never accept a path or arguments from the webview.
    let product = PRODUCTS
        .iter()
        .find(|p| p.id == id)
        .ok_or("Unknown application")?;
    let app = product
        .installed()
        .ok_or("Installation not found. Refresh the application list.")?;
    if !mcp::restore(&app.path) {
        start(&app.path)?;
    }
    Ok(app.name.to_owned())
}

fn main() {
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--import-kit")) {
        if let Err(e) = offline::cli() {
            eprintln!("{e:#}");
            std::process::exit(1)
        }
        return;
    }
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--mcp")) {
        if let Err(e) = mcp::serve() {
            eprintln!("{e:#}");
            std::process::exit(1)
        }
        return;
    }
    tauri::Builder::default()
        .on_window_event(|_, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if manage::setting_up() {
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            inventory,
            offline::offline_setup,
            queue::engine_queue,
            mcp::connections,
            launch,
            library::storage,
            prompts::prompt_catalog,
            prompt_posters::prompt_download_posters,
            prompt_posters::prompt_cancel_posters,
            mcp::prompt_inventory,
            library::preview_media,
            manage::check_updates,
            releases::studio::studio_update,
            releases::studio::install_studio_update,
            manage::manage_app,
            manage::windows_apps,
            models::model_inventory,
            motion::motion_readiness,
            motion::list_motion_loras,
            motion_setup::motion_setup,
            motion_setup::stop_motion_setup,
            upscale::upscale_setup,
            mcp::canvas_adapters,
            models::choose_folder,
            models::prepare_models,
            models::pause_models,
            models::sound::connect_sound
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start Veenara Studio");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn preview_is_excluded_and_current_beats_legacy() {
        let root = tempfile::tempdir().unwrap();
        let roots = [root.path().to_owned()];
        let add = |folder: &str, exe: &str| {
            let dir = root.path().join(folder);
            fs::create_dir(&dir).unwrap();
            fs::write(dir.join(exe), []).unwrap();
        };
        let scan = || PRODUCTS[0].detect(&roots, |_| vec![]);
        add("Video Agent Studio Preview", "video-agent-studio.exe");
        assert!(scan().is_none());
        add("Video Agent Studio", "video-agent-studio.exe");
        assert_eq!(scan().unwrap().name, "Video Agent Studio");
        add("Veenara Film", "veenara-film.exe");
        assert_eq!(scan().unwrap().name, "Veenara Film");
    }

    #[test]
    fn canvas_and_motion_require_their_own_local_executables() {
        let root = tempfile::tempdir().unwrap();
        let roots = [root.path().to_owned()];
        for (id, name) in [("canvas", "Veenara Canvas"), ("motion", "Veenara Motion")] {
            let folder = root.path().join(name);
            fs::create_dir(&folder).unwrap();
            let product = PRODUCTS.iter().find(|p| p.id == id).unwrap();
            let scan = || product.detect(&roots, |_| vec![]);
            assert!(scan().is_none());
            let exe = folder.join(format!("veenara-{id}.exe"));
            fs::write(&exe, []).unwrap();
            assert_eq!(scan().unwrap().path, exe);
        }
    }

    #[test]
    fn registered_custom_folder_requires_expected_executable() {
        let folder = tempfile::tempdir().unwrap();
        let scan =
            || PRODUCTS[1].detect(&[], |_| vec![(folder.path().into(), Some("1.2.3".into()))]);
        fs::write(folder.path().join("uninstall.exe"), []).unwrap();
        assert!(scan().is_none());
        fs::write(folder.path().join("veenara-sound.exe"), []).unwrap();
        assert_eq!(scan().unwrap().version.as_deref(), Some("1.2.3"));
        assert!(launch_product("..\\other.exe".into()).is_err());
    }

    #[test]
    #[ignore = "manual read-only check of this Windows installation"]
    fn local_inventory() {
        for p in &PRODUCTS {
            println!("{:#?}", p.installed());
        }
    }
}

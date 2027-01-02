use crate::{
    releases::{self, Catalog, Result},
    Product, PRODUCTS,
};
use semver::Version;
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, Instant},
};
use tauri::ipc::Channel;
use winreg::{
    enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
    RegKey,
};

static SETUP: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub fn setting_up() -> bool {
    matches!(SETUP.try_lock(), Err(std::sync::TryLockError::WouldBlock))
}

pub fn launch_guard(app: &tauri::AppHandle) -> Result<File> {
    lock(&root(app)?)
}

const UNINSTALL: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall";

#[tauri::command]
pub fn windows_apps() -> Result<()> {
    let windows = std::env::var_os("SystemRoot").ok_or("Windows folder unavailable")?;
    Command::new(PathBuf::from(windows).join("explorer.exe"))
        .arg("ms-settings:appsfeatures")
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[derive(Clone, Debug, Eq, PartialEq)]
enum State {
    Missing,
    Managed {
        version: Version,
        folder: PathBuf,
        can_remove: bool,
    },
    External,
}

fn state(p: &Product) -> State {
    let (name, exe) = p.editions[0];
    let machine = RegKey::predef(HKEY_LOCAL_MACHINE);
    if let Ok(root) = machine.open_subkey(UNINSTALL) {
        for key in root
            .enum_keys()
            .flatten()
            .filter(|k| k.starts_with('{') || k == name)
        {
            if root
                .open_subkey(key)
                .and_then(|a| a.get_value::<String, _>("DisplayName"))
                .as_deref()
                .ok()
                == Some(name)
            {
                return State::External;
            }
        }
    }
    let current = RegKey::predef(HKEY_CURRENT_USER);
    match current.open_subkey(format!(r"{UNINSTALL}\{name}")) {
        Ok(key) => {
            let value = |key_name: &str| key.get_value::<String, _>(key_name).unwrap_or_default();
            let folder = PathBuf::from(value("InstallLocation").trim_matches('"'));
            let uninstall = folder.join("uninstall.exe");
            let Ok(version) = releases::stable(&value("DisplayVersion")) else {
                return State::External;
            };
            if value("DisplayName") != name
                || value("Publisher") != "OpenSchooler"
                || !folder.is_absolute()
                || !matches!(folder.components().next(),
                    Some(std::path::Component::Prefix(prefix)) if matches!(prefix.kind(),std::path::Prefix::Disk(_)))
                || folder.parent().is_none()
                || Path::new(value("UninstallString").trim_matches('"')) != uninstall
            {
                return State::External;
            }
            State::Managed {
                version,
                folder,
                can_remove: uninstall.is_file(),
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            if crate::registered(name).is_empty()
                && !["LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"]
                    .iter()
                    .filter_map(std::env::var_os)
                    .any(|dir| PathBuf::from(dir).join(name).join(exe).is_file())
            {
                State::Missing
            } else {
                State::External
            }
        }
        _ => State::External,
    }
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, Eq, PartialEq)]
pub enum Action {
    Install,
    Update,
    Repair,
    Uninstall,
    Download,
    Rollback,
}

#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub struct Plan {
    action: Action,
    version: String,
    size: u64,
    cached: bool,
}

#[derive(Serialize, Debug)]
pub struct Options {
    latest: Option<String>,
    external: bool,
    plans: Vec<Plan>,
}

fn options(current: &State, releases: &Catalog, dir: &Path) -> Options {
    let mut plans = vec![];
    let Some((latest, pkg)) = releases.last_key_value() else {
        return Options {
            latest: None,
            external: *current != State::Missing,
            plans,
        };
    };
    let plan = |action, version: &Version, package: &releases::Package| Plan {
        action,
        version: version.to_string(),
        size: package.size,
        cached: package.cached(dir),
    };
    match current {
        State::Missing => plans.push(plan(Action::Install, latest, pkg)),
        State::Managed {
            version,
            can_remove,
            ..
        } => {
            if latest > version {
                plans.push(plan(Action::Update, latest, pkg));
            }
            if let Some(existing) = releases.get(version) {
                plans.push(plan(Action::Repair, version, existing));
                if latest > version && !existing.cached(dir) {
                    plans.push(plan(Action::Download, version, existing));
                }
                if *can_remove && existing.cached(dir) {
                    if let Some((prior, old)) = releases
                        .range(..version.clone())
                        .rev()
                        .find(|(_, a)| a.cached(dir))
                    {
                        plans.push(plan(Action::Rollback, prior, old));
                    }
                }
            }
            if *can_remove {
                plans.push(Plan {
                    action: Action::Uninstall,
                    version: version.to_string(),
                    size: 0,
                    cached: false,
                });
            }
        }
        State::External => {}
    }
    // A later online release must not hide an imported offline installer.
    if !pkg.cached(dir) && !matches!(current, State::External) {
        if let Some((version, local)) = releases.iter().rev().find(|(_, p)| p.cached(dir)) {
            match current {
                State::Missing => plans.push(plan(Action::Install, version, local)),
                State::Managed {
                    version: installed, ..
                } if version > installed => plans.push(plan(Action::Update, version, local)),
                _ => {}
            }
        }
        plans.push(plan(Action::Download, latest, pkg));
    }
    Options {
        latest: Some(latest.to_string()),
        external: *current == State::External,
        plans,
    }
}

fn root(app: &tauri::AppHandle) -> Result<PathBuf> {
    let base = crate::local::home().map_err(|e| e.to_string())?;
    let root = base.join("installers");
    let legacy = base
        .parent()
        .and_then(Path::parent)
        .ok_or("Missing local profile")?
        .join(&app.config().identifier)
        .join("installers");
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    if legacy.is_dir() && crate::local::plain(&legacy) {
        move_packages(&legacy, &root)?;
    }
    Ok(root)
}

fn move_packages(legacy: &Path, root: &Path) -> Result<()> {
    // Windows cannot rename a directory containing the open setup lock.
    let mut files = Vec::new();
    for entry in fs::read_dir(legacy).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name();
        let text = name.to_string_lossy();
        let dest = root.join(&name);
        if text.starts_with("Veenara-")
            && (text.ends_with(".exe") || text.ends_with(".exe.json"))
            && entry.path().is_file()
            && crate::local::plain(&entry.path())
            && !dest.exists()
        {
            files.push((entry.path(), dest));
        }
    }
    if !files.is_empty() {
        let _old = lock(legacy)?;
        let _new = lock(root)?;
        for (source, dest) in files {
            if source.exists() && !dest.exists() {
                fs::rename(source, dest)
                    .map_err(|e| format!("Could not relocate cached installer: {e}"))?;
            }
        }
    }
    Ok(())
}

// Lock across windows and Studio processes, including during setup and recovery.
pub(crate) fn lock(dir: &Path) -> Result<File> {
    let f = File::options()
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("setup.lock"))
        .map_err(|e| e.to_string())?;
    f.try_lock()
        .map_err(|_| "Another Studio operation is in progress")?;
    Ok(f)
}

pub fn available(app: &tauri::AppHandle, p: &Product) -> Result<Options> {
    let dir = root(app)?;
    Ok(options(&state(p), &releases::catalog(p, &dir)?, &dir))
}

#[tauri::command]
pub async fn check_updates(app: tauri::AppHandle) -> Result<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = root(&app)?;
        let _lock = lock(&dir)?;
        let mut updates = releases::UpdateCheck::new()?;
        Ok(PRODUCTS
            .iter()
            .map(|p| {
                updates
                    .check(p, &dir)
                    .unwrap_or_else(|e| format!("{}: {e}", p.editions[0].0))
            })
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn ensure_closed(p: &Product) -> Result<()> {
    let mut system = sysinfo::System::new();
    system.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    if system.processes().is_empty()
        || system.processes().values().any(|proc| {
            p.editions
                .iter()
                .any(|(_, exe)| proc.name().eq_ignore_ascii_case(exe))
        })
    {
        return Err(format!(
            "Save your work and close {} and its background jobs before continuing.",
            p.editions[0].0
        ));
    }
    Ok(())
}

fn run(cmd: &mut Command) -> Result<()> {
    let status = cmd
        .status()
        .map_err(|e| format!("Setup could not start: {e}"))?;
    if !status.success() {
        return Err(format!(
            "Setup stopped ({status}). Refresh to check the installation."
        ));
    }
    Ok(())
}

fn remove(p: &Product, folder: &Path) -> Result<()> {
    ensure_closed(p)?;
    // NSIS relaunches its uninstaller from a temporary folder. Its parent exit
    // alone is not evidence that removal finished. Never pass /DELETEAPPDATA.
    run(Command::new(folder.join("uninstall.exe"))
        .current_dir(folder)
        .arg("/P"))?;
    let until = Instant::now() + Duration::from_secs(90);
    while folder.join(p.editions[0].1).exists() || state(p) != State::Missing {
        if Instant::now() >= until {
            return Err("Removal not confirmed. Check Windows Installed apps.".into());
        }
        std::thread::sleep(Duration::from_millis(400));
    }
    Ok(())
}

fn setup(p: &Product, dir: &Path, pkg: &releases::Package, folder: Option<&Path>) -> Result<()> {
    let _handle = pkg.verified(dir)?;
    ensure_closed(p)?;
    let mut cmd = Command::new(dir.join(&pkg.file));
    cmd.current_dir(dir).args(["/P", "/UPDATE"]);
    if let Some(path) = folder {
        // NSIS requires the unquoted /D argument last, even for spaces.
        use std::os::windows::process::CommandExt;
        cmd.raw_arg(format!("/D={}", path.display()));
    }
    run(&mut cmd)?;
    if let State::Managed {
        version, folder, ..
    } = state(p)
    {
        if version == pkg.validate(p)? && folder.join(p.editions[0].1).is_file() {
            return Ok(());
        }
    }
    Err("Setup ended but the requested version was not detected. Refresh and check installation details.".into())
}

#[derive(Serialize, Clone)]
pub struct Progress {
    stage: String,
    bytes: u64,
    total: u64,
}

fn execute(p: &Product, plan: Plan, dir: &Path, progress: Channel<Progress>) -> Result<String> {
    let _lock = lock(dir)?;
    let catalog = releases::catalog(p, dir)?;
    let before = state(p);
    if !options(&before, &catalog, dir).plans.contains(&plan) {
        return Err("Installation or cache changed. Refresh and try again.".into());
    }
    let report = |stage: &str, bytes| {
        let _ = progress.send(Progress {
            stage: stage.into(),
            bytes,
            total: plan.size,
        });
    };
    let name = p.editions[0].0;
    let folder = match &before {
        State::Managed { folder, .. } => Some(folder.as_path()),
        _ => None,
    };
    if plan.action == Action::Uninstall {
        let _setup = SETUP
            .try_lock()
            .map_err(|_| "Another setup is in progress")?;
        report("Uninstalling", 0);
        remove(p, folder.ok_or("Missing installation")?)?;
        return Ok(format!("{name} removed. Application data retained."));
    }
    let pkg = catalog
        .get(&releases::stable(&plan.version)?)
        .ok_or("Unknown release")?;
    if plan.action != Action::Download {
        ensure_closed(p)?;
    }
    let _verified = if plan.cached {
        report("Checking SHA-256", 0);
        pkg.verified(dir).map_err(|_| {
            // A bad cache entry must not trigger a network request during offline setup.
            let _ = fs::remove_file(dir.join(&pkg.file));
            "Cached installer failed verification. Save the installer again before continuing."
        })?
    } else {
        pkg.prepare(p, dir, report)?
    };
    if plan.action == Action::Download {
        return Ok(format!(
            "{name} v{} verified and saved for offline use.",
            plan.version
        ));
    }
    let _setup = SETUP
        .try_lock()
        .map_err(|_| "Another setup is in progress")?;
    if state(p) != before {
        return Err("Installation changed during download. Refresh before continuing.".into());
    }
    if plan.action == Action::Rollback {
        let State::Managed {
            version, folder, ..
        } = &before
        else {
            return Err("Missing installation".into());
        };
        let current = catalog.get(version).ok_or("Missing recovery package")?;
        let _recovery = current.verified(dir)?;
        report("Restoring previous version", 0);
        remove(p, folder)?;
        if let Err(e) = setup(p, dir, pkg, Some(folder)) {
            report("Recovering original version", 0);
            return match setup(p, dir, current, Some(folder)) {
                Ok(()) => Err(format!("Rollback failed; v{version} was restored. {e}")),
                Err(recovery) => Err(format!(
                    "Rollback failed: {e} Recovery failed: {recovery}. Installers: {}",
                    dir.display()
                )),
            };
        }
    } else {
        report("Running setup", 0);
        setup(p, dir, pkg, folder)?;
    }
    Ok(format!("{name} v{} is installed.", plan.version))
}

#[tauri::command]
pub async fn manage_app(
    app: tauri::AppHandle,
    id: String,
    plan: Plan,
    progress: Channel<Progress>,
) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = PRODUCTS
            .iter()
            .find(|p| p.id == id)
            .ok_or("Unknown application")?;
        execute(p, plan, &root(&app)?, progress)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    #[test]
    fn offline_version_available_after_online_discovery() {
        let dir = tempfile::tempdir().unwrap();
        let mut catalog = releases::catalog(&PRODUCTS[0], dir.path()).unwrap();
        let mut package = catalog.last_key_value().unwrap().1.clone();
        File::create(dir.path().join(&package.file))
            .unwrap()
            .set_len(package.size)
            .unwrap();
        package.file = "later.fixture".into();
        catalog.insert(Version::new(0, 99, 0), package);
        let plans = options(&State::Missing, &catalog, dir.path()).plans;
        assert!(plans
            .iter()
            .any(|p| p.action == Action::Install && p.cached && p.version == "0.98.0"));
        assert!(plans
            .iter()
            .any(|p| p.action == Action::Install && !p.cached && p.version == "0.99.0"));
        let current = State::Managed {
            version: Version::new(0, 98, 0),
            folder: dir.path().into(),
            can_remove: true,
        };
        assert!(!options(&current, &catalog, dir.path())
            .plans
            .iter()
            .any(|p| p.action == Action::Update && p.cached));
    }
    #[test]
    fn move_installer_files_without_moving_the_lock() {
        let old = tempfile::tempdir().unwrap();
        let new = tempfile::tempdir().unwrap();
        let name = "Veenara-Film-0.96.0-Windows-x64.exe";
        std::fs::write(old.path().join(name), b"cached").unwrap();
        super::move_packages(old.path(), new.path()).unwrap();
        super::move_packages(old.path(), new.path()).unwrap();
        assert!(old.path().join("setup.lock").is_file());
        assert!(!old.path().join(name).exists());
        assert_eq!(std::fs::read(new.path().join(name)).unwrap(), b"cached");
    }
    use super::*;
    #[test]
    #[ignore = "read-only Windows registration and available operation inspection"]
    fn local_plans() {
        let dir = tempfile::tempdir().unwrap();
        for p in &PRODUCTS {
            let catalog = releases::catalog(p, dir.path()).unwrap();
            let current = state(p);
            println!(
                "{}: {current:?} {:?}",
                p.id,
                options(&current, &catalog, dir.path())
            );
        }
    }
    #[test]
    fn rollback_requires_recovery_and_a_prior_package() {
        let dir = tempfile::tempdir().unwrap();
        let mut catalog = releases::catalog(&PRODUCTS[1], dir.path()).unwrap();
        let (version, current) = catalog.last_key_value().unwrap();
        let installed = State::Managed {
            version: version.clone(),
            folder: dir.path().into(),
            can_remove: true,
        };
        // Exercise planning only. No installer or management commands are invoked.
        let mut prior = current.clone();
        let current_path = dir.path().join(&current.file);
        let size = current.size;
        prior.file = "older.fixture".into();
        let older_path = dir.path().join(&prior.file);
        catalog.insert(Version::new(0, 15, 0), prior);
        let rollback = || {
            options(&installed, &catalog, dir.path())
                .plans
                .into_iter()
                .find(|plan| plan.action == Action::Rollback)
        };
        File::create(&older_path).unwrap().set_len(size).unwrap();
        assert!(rollback().is_none());
        File::create(&current_path).unwrap().set_len(size).unwrap();
        assert_eq!(rollback().unwrap().version, "0.15.0");
        fs::remove_file(older_path).unwrap();
        assert!(rollback().is_none());
    }

    #[test]
    fn mirrored_editors_offer_signed_seeds_without_a_cached_release() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("film.json"),
            include_bytes!("../releases/film.json"),
        )
        .unwrap();
        for (product, version) in [
            (&PRODUCTS[3], "0.1.0"),
            (&PRODUCTS[4], "1.7.1"),
            (&PRODUCTS[5], "0.8.0"),
        ] {
            let catalog = releases::catalog(product, dir.path()).unwrap();
            let available = options(&State::Missing, &catalog, dir.path());
            assert_eq!(available.latest.as_deref(), Some(version));
            assert_eq!(
                available
                    .plans
                    .iter()
                    .map(|plan| plan.action)
                    .collect::<Vec<_>>(),
                [Action::Install, Action::Download]
            );
            assert!(available
                .plans
                .iter()
                .all(|plan| plan.version == version && !plan.cached));
        }
    }

    #[test]
    fn motion_updates_legacy_installs_and_repairs_the_signed_version() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = releases::catalog(&PRODUCTS[5], dir.path()).unwrap();
        let actions = |version| {
            let installed = State::Managed {
                version,
                folder: dir.path().into(),
                can_remove: true,
            };
            options(&installed, &catalog, dir.path())
                .plans
                .into_iter()
                .map(|plan| plan.action)
                .collect::<Vec<_>>()
        };
        assert_eq!(
            actions(Version::new(0, 1, 0)),
            [Action::Update, Action::Uninstall, Action::Download]
        );
        assert_eq!(
            actions(Version::new(0, 5, 0)),
            [Action::Update, Action::Uninstall, Action::Download]
        );
        assert_eq!(
            actions(Version::new(0, 6, 0)),
            [Action::Update, Action::Uninstall, Action::Download]
        );
        assert_eq!(
            actions(Version::new(0, 6, 1)),
            [Action::Update, Action::Uninstall, Action::Download]
        );
        assert_eq!(
            actions(Version::new(0, 6, 2)),
            [Action::Update, Action::Uninstall, Action::Download]
        );
        assert_eq!(
            actions(Version::new(0, 7, 0)),
            [Action::Update, Action::Uninstall, Action::Download]
        );
        assert_eq!(
            actions(Version::new(0, 7, 1)),
            [Action::Update, Action::Uninstall, Action::Download]
        );
        assert_eq!(
            actions(Version::new(0, 7, 2)),
            [Action::Update, Action::Uninstall, Action::Download]
        );
        assert_eq!(
            actions(Version::new(0, 8, 0)),
            [Action::Repair, Action::Uninstall, Action::Download]
        );
    }

    #[test]
    fn plans_separate_repair_from_updates_and_protect_external_installs() {
        let dir = tempfile::tempdir().unwrap();
        let catalog = releases::catalog(&PRODUCTS[0], dir.path()).unwrap();
        let actions = |s| {
            options(&s, &catalog, dir.path())
                .plans
                .into_iter()
                .map(|p| p.action)
                .collect::<Vec<_>>()
        };
        let installed = |v| State::Managed {
            version: Version::new(0, v, 0),
            folder: dir.path().into(),
            can_remove: true,
        };
        assert!(actions(State::External).is_empty());
        assert_eq!(actions(State::Missing), [Action::Install, Action::Download]);
        assert_eq!(
            actions(installed(95)),
            [Action::Update, Action::Uninstall, Action::Download]
        );
        assert_eq!(
            actions(installed(98)),
            [Action::Repair, Action::Uninstall, Action::Download]
        );
        assert!(!actions(installed(99)).contains(&Action::Update));
        let guard = lock(dir.path()).unwrap();
        assert!(lock(dir.path()).is_err());
        drop(guard);
        assert!(lock(dir.path()).is_ok());
    }
}

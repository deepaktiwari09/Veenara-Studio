use super::{authenticated_asset, io, stable, Package, Product, Release, Result, UpdateCheck};
use crate::{local, manage};
use semver::Version;
use std::{
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    process::Command,
};
use tauri::ipc::Channel;

const STUDIO: Product = Product {
    id: "studio",
    editions: &[("Veenara Studio", "veenara-studio.exe")],
};
const PENDING: &str = "pending.json";

fn folder() -> Result<PathBuf> {
    let dir = local::home()
        .map_err(|e| e.to_string())?
        .join("StudioUpdates");
    fs::create_dir_all(&dir).map_err(io)?;
    if !dir.is_absolute() || !dir.ancestors().all(local::plain) {
        return Err("Studio updates require a local folder without links.".into());
    }
    Ok(dir)
}

fn newer(release: &Release, current: &Version) -> Result<Option<Version>> {
    if release.draft || release.prerelease {
        return Err("Not a stable Studio release".into());
    }
    let tag = stable(
        release
            .tag_name
            .strip_prefix('v')
            .ok_or("Invalid Studio tag")?,
    )?;
    Ok((tag > *current).then_some(tag))
}

fn pending(dir: &Path, current: &Version) -> Result<(Version, Package, File)> {
    let manifest = File::open(dir.join(PENDING)).map_err(io)?;
    let pkg: Package = serde_json::from_reader(manifest.take(8192))
        .map_err(|_| "Invalid Studio update manifest")?;
    let version = pkg.validate(&STUDIO)?;
    if version <= *current || !local::plain(&dir.join(&pkg.file)) {
        return Err("Studio update is outdated or missing. Check again.".into());
    }
    let handle = pkg.verified(dir)?;
    Ok((version, pkg, handle))
}

fn stage(dir: &Path, current: &Version, progress: &Channel<u64>) -> Result<Option<String>> {
    let mut check = UpdateCheck::new()?;
    let release = check.latest("Veenara-Studio")?;
    let Some(version) = newer(&release, current)? else {
        return Ok(None);
    };
    let pkg = authenticated_asset(&check.client, &STUDIO, &release, &version, &version, None)?;
    let _handle = pkg.prepare(&STUDIO, dir, |_, bytes| {
        let _ = progress.send(bytes * 100 / pkg.size);
    })?;
    // Commit only after verifying the entire download. A failed download leaves
    // any previous verified installer available for offline use.
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(io)?;
    serde_json::to_writer(&mut tmp, &pkg).map_err(|e| e.to_string())?;
    tmp.as_file().sync_all().map_err(io)?;
    tmp.persist(dir.join(PENDING)).map_err(|e| e.to_string())?;
    Ok(Some(version.to_string()))
}

#[tauri::command]
pub async fn studio_update(online: bool, progress: Channel<u64>) -> Result<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = folder()?;
        let _lock = manage::lock(&dir)?;
        let current = stable(env!("CARGO_PKG_VERSION"))?;
        if !online {
            return Ok(pending(&dir, &current).ok().map(|(v, _, _)| v.to_string()));
        }
        stage(&dir, &current, &progress)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn install_studio_update(app: tauri::AppHandle, version: String) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let _setup = manage::launch_guard(&app)?;
        let dir = folder()?;
        let _lock = manage::lock(&dir)?;
        let current = stable(env!("CARGO_PKG_VERSION"))?;
        let (target, pkg, _handle) = pending(&dir, &current)?;
        if target.to_string() != version {
            return Err("The staged update changed. Check again.".into());
        }
        let (name, exe) = STUDIO.editions[0];
        let running = std::env::current_exe().map_err(io)?;
        if !crate::registered(name).iter().any(|(folder, v)| {
            folder.join(exe) == running
                && v.as_deref() == Some(env!("CARGO_PKG_VERSION"))
                && folder.join("uninstall.exe").is_file()
        }) {
            return Err(
                "Restart from the installed Veenara Studio shortcut before updating.".into(),
            );
        }
        let mut system = sysinfo::System::new();
        system.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
        if system
            .processes()
            .values()
            .any(|p| p.pid().as_u32() != std::process::id() && p.name().eq_ignore_ascii_case(exe))
        {
            return Err(
                "Close other Studio windows and disconnect Studio MCP clients, then retry.".into(),
            );
        }
        // NSIS passive in-place update, preserving shortcuts, then relaunch.
        Command::new(dir.join(pkg.file))
            .current_dir(&dir)
            .args(["/P", "/UPDATE", "/R"])
            .spawn()
            .map_err(io)?;
        app.exit(0);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "verify a locally signed Studio installer without executing it"]
    fn signed_installer_round_trip() {
        let source = PathBuf::from(std::env::var_os("VEENARA_STUDIO_MANIFEST").unwrap());
        let bytes = fs::read(&source).unwrap();
        let pkg: Package = serde_json::from_slice(&bytes).unwrap();
        let version = pkg.validate(&STUDIO).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let installer = dir.path().join(&pkg.file);
        fs::copy(source.with_file_name(&pkg.file), &installer).unwrap();
        fs::write(dir.path().join(PENDING), bytes).unwrap();
        let old = Version::new(1, 0, 0);
        assert_eq!(pending(dir.path(), &old).unwrap().0, version);
        assert!(pending(dir.path(), &version).is_err());
        let mut corrupt = fs::read(&installer).unwrap();
        corrupt[0] ^= 1;
        fs::write(installer, corrupt).unwrap();
        assert!(pending(dir.path(), &old).is_err());
    }

    #[test]
    fn studio_only_upgrades_to_newer_stable_tags() {
        let current = Version::new(1, 9, 5);
        let mut release = Release {
            tag_name: "v1.10.0".into(),
            draft: false,
            prerelease: false,
            assets: vec![],
        };
        assert_eq!(
            newer(&release, &current).unwrap(),
            Some(Version::new(1, 10, 0))
        );
        for tag in ["v1.9.5", "v1.8.9"] {
            release.tag_name = tag.into();
            assert_eq!(newer(&release, &current).unwrap(), None);
        }
        for tag in ["v1.11.0-rc.1", "v1.11.0+test", "v../file"] {
            release.tag_name = tag.into();
            assert!(newer(&release, &current).is_err());
        }
        release.tag_name = "v2.0.0".into();
        release.draft = true;
        assert!(newer(&release, &current).is_err());
        release.draft = false;
        release.prerelease = true;
        assert!(newer(&release, &current).is_err());
    }

    #[test]
    fn editor_manifest_cannot_authorize_a_studio_update() {
        let dir = tempfile::tempdir().unwrap();
        let mut pkg: Package =
            serde_json::from_str(include_str!("../../releases/motion.json")).unwrap();
        assert!(pkg.validate(&STUDIO).is_err());
        pkg.file = "Veenara-Studio-99.0.0-Windows-x64.exe".into();
        fs::write(dir.path().join(PENDING), serde_json::to_vec(&pkg).unwrap()).unwrap();
        assert!(pending(dir.path(), &Version::new(1, 0, 0))
            .unwrap_err()
            .contains("signature"));
    }
}

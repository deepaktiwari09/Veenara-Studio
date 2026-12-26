use crate::{
    local::{blocking, home, plain},
    manage,
};
use anyhow::{anyhow, ensure, Context, Result};
use ring::digest;
use rusqlite::{params, Connection, OpenFlags};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::{Read, Write},
    os::windows::fs::OpenOptionsExt,
    path::{Component, Path, PathBuf, Prefix},
    time::{Duration, Instant},
};
use tauri::ipc::Channel;
use tempfile::NamedTempFile;
mod film;
mod migration;
mod recovery;
mod universal;
pub(crate) use universal::approved;

const INDEX: &str = "library.sqlite";
const SCHEMA:&str="
BEGIN IMMEDIATE;
PRAGMA application_id=1447382610;
PRAGMA user_version=1;
CREATE TABLE workspace(id TEXT PRIMARY KEY);
INSERT INTO workspace VALUES(lower(hex(randomblob(16))));
CREATE TABLE projects(id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))), name TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE blobs(hash TEXT PRIMARY KEY CHECK(length(hash)=64), bytes INTEGER NOT NULL CHECK(bytes>=0));
CREATE TABLE assets(id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),name TEXT NOT NULL,hash TEXT NOT NULL REFERENCES blobs(hash),added INTEGER NOT NULL DEFAULT(unixepoch()),UNIQUE(name,hash));
CREATE TABLE refs(project TEXT NOT NULL REFERENCES projects(id),asset TEXT NOT NULL REFERENCES assets(id),PRIMARY KEY(project,asset));
CREATE INDEX refs_by_asset ON refs(asset);
COMMIT;";

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Action {
    List,
    Backup,
    CheckBackup,
    Restore,
    SaveTiming {
        project: String,
        expected: i64,
        plan: universal::Plan,
        approve: bool,
    },
    ForkTiming {
        project: String,
        expected: i64,
        revision: i64,
    },
    ExportTiming {
        project: String,
        revision: i64,
    },
    Migrate,
    FilmPack,
    ExportRecord {
        id: i64,
    },
    Project {
        name: String,
    },
    Import {
        project: Option<String>,
    },
    Assign {
        project: String,
        asset: String,
        linked: bool,
    },
    Export {
        asset: String,
    },
    Verify,
}

struct Store {
    root: PathBuf,
    db: Connection,
    id: String,
}
type Report<'a> = dyn Fn(&str, u64, u64) + 'a;
fn stream(src: &Path, out: &mut impl Write, report: &Report) -> Result<(String, u64)> {
    ensure!(
        plain(src) && src.is_file(),
        "Missing file or unsupported link: {}",
        src.display()
    );
    let mut file = File::options().read(true).share_mode(1).open(src)?;
    let size = file.metadata()?.len();
    let name = src.file_name().unwrap().to_string_lossy();
    let mut sha = digest::Context::new(&digest::SHA256);
    let mut buf = vec![0; 1024 * 1024];
    let mut done = 0;
    let mut tick = Instant::now();
    report(&name, 0, size);
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        sha.update(&buf[..n]);
        out.write_all(&buf[..n])?;
        done += n as u64;
        if tick.elapsed() > Duration::from_millis(150) {
            report(&name, done, size);
            tick = Instant::now();
        }
    }
    ensure!(size == done, "File changed during copy");
    let hash = sha
        .finish()
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    Ok((hash, size))
}
fn check(src: &Path, hash: &str, size: u64, out: &mut impl Write, report: &Report) -> Result<()> {
    let (actual, bytes) = stream(src, out, report)?;
    ensure!(
        actual == hash && bytes == size,
        "Integrity check failed: {}",
        src.display()
    );
    Ok(())
}
fn local_folder(dir: &Path) -> Result<()> {
    ensure!(
        matches!(dir.components().next(),Some(Component::Prefix(p)) if matches!(p.kind(),Prefix::Disk(_)))
            && dir.is_absolute()
            && dir.is_dir()
            && dir.ancestors().all(plain),
        "Choose a local folder without links or junctions."
    );
    Ok(())
}
impl Store {
    fn central(base: &Path, report: &Report) -> Result<Self> {
        fs::create_dir_all(base)?;
        recovery::resume(base)?;
        let root = base.join("Library");
        if root.try_exists()? {
            return Self::open(root, false);
        }
        // Publish the library only after a consistent SQLite snapshot and all
        // referenced files have been verified. Never follow the old pointer again.
        let stage = tempfile::Builder::new()
            .prefix("library-stage-")
            .tempdir_in(base)?;
        let legacy = base.join("workspace-v1.json");
        if legacy.try_exists()? {
            let (folder, id): (PathBuf, String) = serde_json::from_reader(File::open(legacy)?)?;
            let old = Self::open_index(folder, false)
                .context("Reconnect the previous library to finish importing it.")?;
            ensure!(old.id == id, "Previous library identity changed.");
            let index = stage.path().join(INDEX);
            old.db.execute(
                "VACUUM INTO ?",
                [index.to_str().context("Invalid library location")?],
            )?;
            fs::create_dir(stage.path().join("blobs"))?;
            let next = Self::open(stage.path().to_owned(), false)?;
            let mut stmt = next.db.prepare("SELECT hash,bytes FROM blobs")?;
            for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, u64>(1)?)))? {
                let (hash, size) = row?;
                let path = next.blob(&hash)?;
                fs::create_dir_all(path.parent().unwrap())?;
                let mut file = File::create_new(path)?;
                check(&old.blob(&hash)?, &hash, size, &mut file, report)?;
                file.sync_all()?;
            }
            ensure!(
                next.verify(report)?.is_empty(),
                "Library transfer verification failed."
            );
        } else {
            Self::open(stage.path().to_owned(), true)?;
        }
        fs::rename(stage.path(), &root)?;
        Self::open(root, false)
    }
    fn open(root: PathBuf, create: bool) -> Result<Self> {
        let store = Self::open_index(root, create)?;
        store.db.execute_batch(migration::TABLES)?;
        store.db.execute_batch(universal::TABLES)?;
        Ok(store)
    }
    fn open_index(root: PathBuf, create: bool) -> Result<Self> {
        local_folder(&root)?;
        let index = root.join(INDEX);
        if create {
            ensure!(
                fs::read_dir(&root)?.next().is_none(),
                "Choose an empty folder for a new workspace."
            );
            fs::create_dir(root.join("blobs"))?;
            File::create_new(&index)?;
        }
        ensure!(
            index.is_file()
                && plain(&index)
                && root.join("blobs").is_dir()
                && plain(&root.join("blobs")),
            "Library index or blob folder is missing or invalid."
        );
        let db = Connection::open_with_flags(index, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;")?;
        if create {
            db.execute_batch(SCHEMA)?;
        }
        let app: i64 = db.query_row("PRAGMA application_id", [], |r| r.get(0))?;
        let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        ensure!(
            app == 1447382610 && version == 1,
            "Unknown library or unsupported schema version."
        );
        let id = db.query_row("SELECT id FROM workspace", [], |r| r.get(0))?;
        Ok(Self { root, db, id })
    }
    fn blob(&self, hash: &str) -> Result<PathBuf> {
        ensure!(
            hash.len() == 64 && hash.bytes().all(|c| c.is_ascii_hexdigit()),
            "Invalid blob identity"
        );
        let dir = self.root.join("blobs").join(&hash[..2]);
        if dir.try_exists()? {
            ensure!(plain(&dir) && dir.is_dir(), "Invalid blob directory");
        }
        Ok(dir.join(hash))
    }
    fn project(&self, name: &str) -> Result<String> {
        let name = name.trim();
        ensure!(
            !name.is_empty() && name.chars().count() <= 120 && !name.chars().any(char::is_control),
            "Enter a project name (1–120 characters)."
        );
        self.db
            .query_row(
                "INSERT INTO projects(name) VALUES(?) RETURNING id",
                [name],
                |r| r.get(0),
            )
            .context("Could not create project. Check for a duplicate name.")
    }
    fn import(&mut self, path: &Path, project: Option<&str>, report: &Report) -> Result<bool> {
        let name = path
            .file_name()
            .and_then(|v| v.to_str())
            .context("Unsupported filename")?;
        ensure!(
            !path.canonicalize()?.starts_with(self.root.canonicalize()?),
            "Choose files outside the library."
        );
        // Hash first: a duplicate must not need another file's worth of free space.
        let (hash, size) = stream(path, &mut std::io::sink(), report)?;
        let target = self.blob(&hash)?;
        let reused = target.try_exists()?;
        if reused {
            check(&target, &hash, size, &mut std::io::sink(), report)?;
        } else {
            ensure!(
                fs2::available_space(&self.root)? >= size.saturating_add(1024 * 1024),
                "Not enough space in the library for {name}."
            );
            fs::create_dir_all(target.parent().unwrap())?;
            let mut temp = NamedTempFile::new_in(self.root.join("blobs"))?;
            let copying = |file: &str, done, total| report(&format!("Copying {file}"), done, total);
            check(path, &hash, size, &mut temp, &copying)?;
            temp.as_file().sync_all()?;
            temp.persist_noclobber(&target)?;
        }
        // Publish immutable bytes before committing references; interruption can leave only unreferenced bytes.
        let tx = self.db.transaction()?;
        tx.execute(
            "INSERT INTO blobs VALUES(?,?) ON CONFLICT(hash) DO NOTHING",
            params![hash, size],
        )?;
        tx.execute(
            "INSERT INTO assets(name,hash) VALUES(?,?) ON CONFLICT(name,hash) DO NOTHING",
            params![name, hash],
        )?;
        if let Some(id) = project {
            tx.execute(
                "INSERT OR IGNORE INTO refs SELECT ?,id FROM assets WHERE name=? AND hash=?",
                params![id, name, hash],
            )?;
        }
        tx.commit()?;
        Ok(reused)
    }
    fn assign(&self, project: &str, asset: &str, linked: bool) -> Result<()> {
        let sql = if linked {
            "INSERT OR IGNORE INTO refs VALUES(?,?)"
        } else {
            "DELETE FROM refs WHERE project=? AND asset=?"
        };
        self.db.execute(sql, [project, asset])?;
        Ok(())
    }
    fn export(&self, asset: &str, folder: &Path, report: &Report) -> Result<PathBuf> {
        local_folder(folder)?;
        ensure!(
            !folder
                .canonicalize()?
                .starts_with(self.root.canonicalize()?),
            "Export outside the library."
        );
        let (name, hash, size): (String, String, u64) = self.db.query_row(
            "SELECT name,hash,bytes FROM assets JOIN blobs USING(hash) WHERE id=?",
            [asset],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        self.export_blob(&name, &hash, size, folder, report)
    }
    fn export_blob(
        &self,
        name: &str,
        hash: &str,
        size: u64,
        folder: &Path,
        report: &Report,
    ) -> Result<PathBuf> {
        ensure!(
            Path::new(&name).file_name() == Some(name.as_ref()) && !name.contains(':'),
            "Invalid filename"
        );
        let target = folder.join(name);
        ensure!(
            !target.try_exists()?,
            "A file with this name already exists. Choose another folder."
        );
        let mut temp = NamedTempFile::new_in(folder)?;
        check(&self.blob(hash)?, hash, size, &mut temp, report)?;
        temp.as_file().sync_all()?;
        temp.persist_noclobber(&target)?;
        Ok(target)
    }
    fn verify(&self, report: &Report) -> Result<Vec<String>> {
        let status: String = self
            .db
            .query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
        ensure!(
            status == "ok" && !self.db.prepare("PRAGMA foreign_key_check")?.exists([])?,
            "Library database integrity check failed."
        );
        let mut stmt = self.db.prepare("SELECT hash,bytes FROM blobs")?;
        let mut bad = vec![];
        for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, u64>(1)?)))? {
            let (hash, size) = row?;
            if check(
                &self.blob(&hash)?,
                &hash,
                size,
                &mut std::io::sink(),
                report,
            )
            .is_err()
            {
                bad.push(hash);
            }
        }
        Ok(bad)
    }
    fn view(&self) -> Result<Value> {
        let mut projects = self
            .db
            .prepare("SELECT id,name FROM projects ORDER BY name COLLATE NOCASE")?;
        let projects = projects
            .query_map([], |r| {
                Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?}))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut stmt=self.db.prepare("SELECT id,name,hash,bytes,added,(SELECT group_concat(project) FROM refs WHERE asset=a.id) FROM assets a JOIN blobs USING(hash) ORDER BY added DESC,a.rowid DESC")?;
        let assets=stmt.query_map([],|r|{
            let links=r.get::<_,Option<String>>(5)?.unwrap_or_default();
            Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"hash":r.get::<_,String>(2)?,"size":r.get::<_,u64>(3)?,"added":r.get::<_,u64>(4)?,"projects":links.split_terminator(',').collect::<Vec<_>>()}))
        })?.collect::<rusqlite::Result<Vec<_>>>()?;
        let (count, bytes): (u64, u64) = self.db.query_row(
            "SELECT count(*),coalesce(sum(bytes),0) FROM blobs",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        Ok(
            json!({"id":self.id,"root":self.root,"projects":projects,"assets":assets,"bytes":bytes,"count":count,"free":fs2::available_space(&self.root)?,"migration":self.migration_view()?,"timing":self.timing_view()?}),
        )
    }
}

fn pick(title: &str) -> Option<PathBuf> {
    rfd::FileDialog::new().set_title(title).pick_folder()
}

pub(crate) fn offline_summary(base: &Path) -> Result<String> {
    let store = Store::central(base, &|_, _, _| {})?;
    ensure!(
        store
            .db
            .query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))?
            == "ok"
            && !store.db.prepare("PRAGMA foreign_key_check")?.exists([])?,
        "Index damaged. Open Library → Restore backup."
    );
    let data = store.view()?;
    Ok(format!("Index readable · {} projects · {} unique files · {} Film media references still external. Use Verify library for a full file check.",
        data["projects"].as_array().unwrap().len(),data["count"],data["migration"]["missing"]))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn quiet(_: &str, _: u64, _: u64) {}
    #[test]
    fn one_library_after_upgrade_and_on_fresh_install() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let base = tmp.path().join("central");
        let old = tmp.path().join("old");
        fs::create_dir(&old)?;
        let mut s = Store::open(old.clone(), true)?;
        let project = s.project("Old")?;
        let file = tmp.path().join("take.wav");
        fs::write(&file, b"take")?;
        s.import(&file, Some(&project), &quiet)?;
        fs::create_dir(&base)?;
        let config = base.join("workspace-v1.json");
        fs::write(&config, serde_json::to_vec(&(&old, &s.id))?)?;
        let mut central = Store::central(&base, &quiet)?;
        assert_eq!(central.id, s.id);
        assert_eq!(central.root, base.join("Library"));
        assert!(central.import(&file, None, &quiet)?);
        assert_eq!(central.view()?["count"], 1);
        drop(central);
        fs::write(config, b"ignored after migration")?;
        assert_eq!(
            Store::central(&base, &quiet)?.view()?["assets"][0]["projects"],
            json!([project])
        );
        let fresh = tmp.path().join("fresh");
        let initial = Store::central(&fresh, &quiet)?.id;
        assert_eq!(initial, Store::central(&fresh, &quiet)?.id);
        Ok(())
    }
    #[test]
    fn film_project_records_sync_without_duplicate_assets() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path().join("workspace");
        fs::create_dir(&root)?;
        let mut s = Store::open(root, true)?;
        let source = dir.path().join("studio.sqlite");
        let film = Connection::open(&source)?;
        film.execute_batch(
            "PRAGMA user_version=2; CREATE TABLE revisions(id INTEGER PRIMARY KEY,data TEXT);",
        )?;
        let save = |script: &str| {
            film.execute("INSERT INTO revisions(data) VALUES(?)",[json!({
            "global":[{"kind":"Character","name":"Not shared"}],
            "projects":[{"name":"Example","assets":[{"name":"A","kind":"Character","id":"a"},{"name":"B","kind":"Character","id":"b"}],
                "timelines":[{"name":"Opening","script":script,"clips":[{"id":"clip","scene":{}}]}]},
                {"name":"Other","assets":[],"timelines":[]}]
        }).to_string()])
        };
        save("First")?;
        let errors = s.sync_film(&source)?;
        assert!(errors.is_empty());
        let data = s.view()?;
        assert_eq!(data["assets"].as_array().unwrap().len(), 4);
        assert_eq!(data["projects"].as_array().unwrap().len(), 2);
        assert!(data["assets"]
            .as_array()
            .unwrap()
            .iter()
            .all(|a| a["projects"] == json!([data["projects"][0]["id"]])));
        s.sync_film(&source)?;
        assert_eq!(s.view()?["count"], 4);
        save("Second")?;
        s.sync_film(&source)?;
        assert_eq!(s.view()?["assets"].as_array().unwrap().len(), 4);
        assert_eq!(s.view()?["count"], 5);
        assert!(s.verify(&quiet)?.is_empty());
        assert_eq!(
            film.query_row("SELECT count(*) FROM revisions", [], |r| r.get::<_, i64>(0))?,
            2
        );
        Ok(())
    }
    #[test]
    fn shared_assets_survive_unlink_reopen_and_source_edits() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let root = dir.path().join("workspace");
        fs::create_dir(&root)?;
        let mut s = Store::open(root.clone(), true)?;
        let a = s.project("First")?;
        let b = s.project("Second")?;
        let file = dir.path().join("line.wav");
        let alias = dir.path().join("take.wav");
        fs::write(&file, b"abc")?;
        fs::copy(&file, &alias)?;
        assert!(!s.import(&file, Some(&a), &quiet)?);
        assert!(s.import(&alias, None, &quiet)?);
        assert!(s.import(&file, Some(&b), &quiet)?);
        let data = s.view()?;
        assert_eq!(data["count"], 1);
        assert_eq!(data["bytes"], 3);
        assert_eq!(data["assets"].as_array().unwrap().len(), 2);
        let line = &data["assets"][1];
        assert_eq!(line["projects"].as_array().unwrap().len(), 2);
        let id = line["id"].as_str().unwrap();
        s.assign(&a, id, false)?;
        fs::write(&file, b"xyz")?;
        assert!(!s.import(&file, Some(&a), &quiet)?);
        drop(s);
        let s = Store::open(root, false)?;
        assert_eq!(s.view()?["assets"][2]["projects"], json!([b]));
        assert!(s.export(id, dir.path(), &quiet).is_err());
        assert_eq!(fs::read(&file)?, b"xyz");
        fs::remove_file(&file)?;
        s.export(id, dir.path(), &quiet)?;
        assert_eq!(fs::read(file)?, b"abc");
        assert!(s.verify(&quiet)?.is_empty());
        Ok(())
    }
    #[test]
    fn refuse_damaged_content_and_foreign_folders() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let file = dir.path().join("art.png");
        fs::write(&file, b"art")?;
        assert!(Store::open(dir.path().into(), true).is_err());
        assert!(Store::open(dir.path().into(), false).is_err());
        let root = dir.path().join("local");
        fs::create_dir(&root)?;
        let mut s = Store::open(root.clone(), true)?;
        assert!(s.import(&root.join(INDEX), None, &quiet).is_err());
        s.import(&file, None, &quiet)?;
        let data = s.view()?;
        let hash = data["assets"][0]["hash"].as_str().unwrap();
        fs::write(s.blob(hash)?, b"bad")?;
        assert_eq!(s.verify(&quiet)?, [hash]);
        assert!(s.import(&file, None, &quiet).is_err());
        fs::remove_file(&file)?;
        assert!(s
            .export(
                data["assets"][0]["id"].as_str().unwrap(),
                dir.path(),
                &quiet
            )
            .is_err());
        assert!(!file.exists());
        assert!(s.blob(&"../".repeat(22)).is_err());
        s.db.execute_batch("PRAGMA user_version=2")?;
        drop(s);
        assert!(Store::open(root, false).is_err());
        Ok(())
    }
}

#[tauri::command]
pub async fn preview_media(
    workspace: String,
    asset: String,
) -> Result<tauri::ipc::Response, String> {
    blocking(move || {
        let store = Store::open_index(home()?.join("Library"), false)?;
        ensure!(workspace == store.id, "Library changed");
        let (name, hash, bytes): (String, String, u64) = store.db.query_row(
            "SELECT name,hash,bytes FROM assets JOIN blobs USING(hash) WHERE id=?",
            [asset],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?;
        let ext = name
            .rsplit('.')
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase();
        ensure!(
            matches!(
                ext.as_str(),
                "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "avif" | "mp4" | "webm" | "mov"
            ) && bytes <= 24 * 1024 * 1024,
            "No inline preview"
        );
        let mut data = vec![0; bytes as usize];
        check(
            &store.blob(&hash)?,
            &hash,
            bytes,
            &mut data.as_mut_slice(),
            &|_, _, _| {},
        )?;
        Ok(tauri::ipc::Response::new(data))
    })
    .await
}

#[tauri::command]
pub async fn storage(
    app: tauri::AppHandle,
    action: Action,
    workspace: Option<String>,
    progress: Channel<Value>,
) -> Result<Value, String> {
    blocking(move || {
        let _guard = manage::launch_guard(&app).map_err(|e| anyhow!(e))?;
        let base = home()?;
        let report = |name: &str, done: u64, total: u64| {
            let _ = progress.send(json!({"name":name,"done":done,"total":total}));
        };
        if matches!(
            action,
            Action::Backup | Action::Restore | Action::CheckBackup
        ) {
            return recovery::run(&base, action, workspace, &report);
        }
        let mut store = Store::central(&base, &report)?;
        ensure!(
            matches!(action, Action::List) || workspace.as_ref() == Some(&store.id),
            "Library changed. Refresh before continuing."
        );
        let mut result = json!({});
        if let Action::SaveTiming { plan, .. } = &action {
            for (editor, path) in editor_paths()? {
                if plan.uses(editor) && path.is_file() {
                    store.migrate(editor, &path, false, &report)?;
                }
            }
        }
        match action {
            Action::Backup | Action::Restore | Action::CheckBackup => unreachable!(),
            Action::SaveTiming {
                project,
                expected,
                plan,
                approve,
            } => {
                let rev = store.save_timing(&project, expected, plan, approve)?;
                result["message"] = json!(format!(
                    "Timing revision {rev} {}.",
                    if approve {
                        "approved and locked"
                    } else {
                        "saved"
                    }
                ));
            }
            Action::ForkTiming {
                project,
                expected,
                revision,
            } => {
                store.fork_timing(&project, expected, revision)?;
                result["message"] = json!("Created a new draft. Earlier revisions are preserved.");
            }
            Action::ExportTiming { project, revision } => {
                let Some(dir) = pick("Export universal project timing") else {
                    return Ok(Value::Null);
                };
                result["message"] = json!(format!(
                    "Saved {}",
                    store.export_timing(&project, revision, &dir)?.display()
                ));
            }
            Action::List | Action::Migrate => {
                let force = matches!(action, Action::Migrate);
                let mut errors = vec![];
                for (editor, file) in editor_paths()? {
                    if !file.is_file() {
                        continue;
                    }
                    if let Err(e) = store.migrate(editor, &file, force, &report) {
                        errors.push(format!("{editor}: {e:#}"));
                    }
                }
                if force && errors.is_empty() {
                    result["message"] =
                        json!("Checked available editor databases. Review imported records below.");
                }
                result["errors"] = json!(errors);
            }
            Action::FilmPack => {
                let Some(file) = rfd::FileDialog::new()
                    .add_filter("Verified Film pack", &["vagent"])
                    .pick_file()
                else {
                    return Ok(Value::Null);
                };
                result["message"] = json!(store.pack_media(&file, &report)?);
            }
            Action::ExportRecord { id } => {
                let Some(dir) = pick("Export a verified record") else {
                    return Ok(Value::Null);
                };
                result["message"] = json!(format!(
                    "Saved {}",
                    store.export_record(id, &dir, &report)?.display()
                ));
            }
            Action::Project { name } => result["project"] = json!(store.project(&name)?),
            Action::Assign {
                project,
                asset,
                linked,
            } => store.assign(&project, &asset, linked)?,
            Action::Import { project } => {
                let Some(paths) = rfd::FileDialog::new()
                    .set_title("Import copies into the shared library")
                    .pick_files()
                else {
                    return Ok(Value::Null);
                };
                let mut reused = 0;
                let mut failed = vec![];
                for path in &paths {
                    match store.import(path, project.as_deref(), &report) {
                        Ok(hit) => reused += usize::from(hit),
                        Err(e) => failed.push(format!("{}: {e:#}", path.display())),
                    }
                }
                result["message"] = json!(format!(
                    "{} imported · {reused} reused existing content.",
                    paths.len() - failed.len()
                ));
                result["errors"] = json!(failed);
            }
            Action::Export { asset } => {
                let Some(folder) = pick("Choose a folder for the verified copy") else {
                    return Ok(Value::Null);
                };
                result["message"] = json!(format!(
                    "Saved {}",
                    store.export(&asset, &folder, &report)?.display()
                ));
            }
            Action::Verify => result["bad"] = json!(store.verify(&report)?),
        }
        result["data"] = store.view()?;
        Ok(result)
    })
    .await
}

fn editor_paths() -> Result<[(&'static str, PathBuf); 2]> {
    Ok([
        (
            "Film",
            PathBuf::from(std::env::var_os("APPDATA").context("Film data folder unavailable")?)
                .join("com.deepaktiwari09.videoagentstudio/studio.sqlite"),
        ),
        (
            "Sound",
            PathBuf::from(
                std::env::var_os("LOCALAPPDATA").context("Sound data folder unavailable")?,
            )
            .join("io.github.deepaktiwari09.audioagentstudio/studio.sqlite"),
        ),
    ])
}

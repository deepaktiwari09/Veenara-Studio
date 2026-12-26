use super::*;
use std::io::sink;

const SEAL: &str = "veenara-backup.json";
const PENDING: &str = "Library-before-switch";

fn unique(base: &Path, prefix: &str) -> Result<PathBuf> {
    let name: String = Connection::open_in_memory()?.query_row(
        "SELECT strftime('%Y%m%d-%H%M%S','now')||'-'||lower(hex(randomblob(6)))",
        [],
        |r| r.get(0),
    )?;
    Ok(base.join(format!("{prefix}-{name}")))
}

// A process can exit between the two directory renames. Never initialize an
// empty Library over that gap. Both sides of the switch are on the same volume.
pub(super) fn resume(base: &Path) -> Result<Option<PathBuf>> {
    let old = base.join(PENDING);
    if !old.try_exists()? {
        return Ok(None);
    }
    local_folder(&old)?;
    let root = base.join("Library");
    if !root.try_exists()? {
        fs::rename(old, root).context("Could not reinstate the previous library")?;
        return Ok(None);
    }
    let archive = unique(base, "Previous-Library")?;
    fs::rename(old, &archive)?;
    Ok(Some(archive))
}

fn publish(base: &Path, stage: &Path) -> Result<Option<PathBuf>> {
    let root = base.join("Library");
    let old = base.join(PENDING);
    if root.try_exists()? {
        local_folder(&root)?;
        fs::rename(&root, &old).context("Close any files open in the library and retry")?;
    }
    if let Err(e) = fs::rename(stage, &root) {
        resume(base)?;
        return Err(e.into());
    }
    // A failed archive rename is retried on the next open.
    Ok(resume(base).unwrap_or(Some(old)))
}

fn schema(db: &Connection) -> Result<Vec<String>> {
    let mut stmt =
        db.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type,name")?;
    let rows = stmt
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(rows)
}
fn validate(store: &Store) -> Result<String> {
    let expected = Connection::open_in_memory()?;
    for sql in [SCHEMA, migration::TABLES, universal::TABLES] {
        expected.execute_batch(sql)?;
    }
    let actual = schema(&store.db)?;
    if actual != schema(&expected)? {
        expected.execute_batch(film::TABLES)?;
        ensure!(
            actual == schema(&expected)?,
            "Unsupported backup database structure."
        );
    }
    ensure!(
        store
            .db
            .query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))?
            == "ok"
            && !store.db.prepare("PRAGMA foreign_key_check")?.exists([])?,
        "Backup index failed integrity checks."
    );
    let v = store.view()?;
    Ok(format!("{} projects · {} unique files · {} editor records · {} timing revisions · {} Film media references outside the backup",
        v["projects"].as_array().unwrap().len(),v["count"],v["migration"]["records"].as_array().unwrap().len(),
        v["timing"]["history"].as_array().unwrap().len(),v["migration"]["missing"]))
}

// Only the copied index determines file identities. Never interpret asset names
// or arbitrary paths from a backup as filesystem destinations.
fn transfer(index: &Store, source: &Path, copy: bool, report: &Report) -> Result<()> {
    local_folder(&source.join("blobs"))?;
    let total: u64 = index
        .db
        .query_row("SELECT coalesce(sum(bytes),0) FROM blobs", [], |r| r.get(0))?;
    if copy {
        ensure!(
            fs2::available_space(&index.root)? >= total.saturating_add(1024 * 1024),
            "Not enough space for a complete staging copy."
        );
    }
    let mut stmt = index
        .db
        .prepare("SELECT hash,bytes FROM blobs ORDER BY hash")?;
    let mut done = 0;
    for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, u64>(1)?)))? {
        let (hash, bytes) = row?;
        let path = index.blob(&hash)?;
        let input = source.join("blobs").join(&hash[..2]).join(&hash);
        local_folder(input.parent().unwrap())?;
        let phase = if copy {
            "Copying and checking files"
        } else {
            "Verifying files"
        };
        let update = |_: &str, n: u64, _| report(phase, done + n.min(bytes), total);
        if copy {
            fs::create_dir_all(path.parent().unwrap())?;
            let mut out = File::create_new(path)?;
            check(&input, &hash, bytes, &mut out, &update)?;
            out.sync_all()?;
        } else {
            check(&input, &hash, bytes, &mut sink(), &update)?;
        }
        done += bytes;
    }
    report("Files verified", total, total);
    Ok(())
}

fn backup(store: &Store, dir: &Path, report: &Report) -> Result<(PathBuf, String)> {
    local_folder(dir)?;
    ensure!(
        !dir.canonicalize()?.starts_with(store.root.canonicalize()?),
        "Choose a destination outside Library."
    );
    let stage = tempfile::Builder::new()
        .prefix("backup-stage-")
        .tempdir_in(dir)?;
    let root = stage.path();
    let path = root.join(INDEX);
    report("Taking a consistent snapshot", 0, 0);
    store.db.execute(
        "VACUUM INTO ?",
        [path.to_str().context("Invalid destination")?],
    )?;
    File::options().write(true).open(&path)?.sync_all()?;
    fs::create_dir(root.join("blobs"))?;
    let snapshot = Store::open_index(root.into(), false)?;
    let info = validate(&snapshot)?;
    transfer(&snapshot, &store.root, true, report)?;
    transfer(&snapshot, root, false, report)?;
    drop(snapshot);
    let (sha, bytes) = stream(&path, &mut sink(), report)?;
    let mut seal = File::create_new(root.join(SEAL))?;
    serde_json::to_writer_pretty(
        &mut seal,
        &json!({"format":"veenara-backup-v1","sha256":sha,"bytes":bytes}),
    )?;
    seal.sync_all()?;
    drop(seal);
    let target = unique(dir, "Veenara-Backup")?;
    fs::rename(root, &target)?;
    Ok((target, info))
}

fn prepare(
    base: &Path,
    source: &Path,
    restore: bool,
    report: &Report,
) -> Result<(tempfile::TempDir, String)> {
    local_folder(source)?;
    let root = base.join("Library");
    if root.try_exists()? {
        ensure!(
            !source.canonicalize()?.starts_with(root.canonicalize()?),
            "Select a backup outside the active library."
        );
    }
    let seal = source.join(SEAL);
    let index = source.join(INDEX);
    let mut stage = tempfile::Builder::new();
    let tmp = stage.prefix("recovery-stage-").tempdir_in(base)?;
    fs::create_dir(tmp.path().join("blobs"))?;
    let mut out = File::create_new(tmp.path().join(INDEX))?;
    if seal.try_exists()? {
        ensure!(
            plain(&seal) && seal.is_file() && seal.metadata()?.len() < 4096,
            "Invalid backup manifest."
        );
        let meta: Value = serde_json::from_reader(File::open(seal)?)?;
        ensure!(
            meta["format"] == "veenara-backup-v1",
            "Unsupported backup format."
        );
        check(
            &index,
            meta["sha256"].as_str().context("Missing index digest")?,
            meta["bytes"].as_u64().context("Missing index size")?,
            &mut out,
            report,
        )?;
    } else {
        ensure!(
            source.parent() == Some(base)
                && source
                    .file_name()
                    .is_some_and(|n| n.to_string_lossy().starts_with("Previous-Library-")),
            "Select the Veenara backup folder containing veenara-backup.json."
        );
        ensure!(
            !source.join("library.sqlite-wal").try_exists()?
                && !source.join("library.sqlite-journal").try_exists()?,
            "Previous library needs database recovery."
        );
        stream(&index, &mut out, report)?;
    }
    out.sync_all()?;
    drop(out);
    let staged = Store::open_index(tmp.path().into(), false)?;
    let info = validate(&staged)?;
    transfer(&staged, source, restore, report)?;
    if restore {
        transfer(&staged, tmp.path(), false, report)?;
        // Invalidate other windows' pre-restore write tokens, even for a
        // snapshot of this same library. Project and asset IDs stay stable.
        staged
            .db
            .execute("UPDATE workspace SET id=lower(hex(randomblob(16)))", [])?;
    }
    Ok((tmp, info))
}

pub(super) fn run(
    base: &Path,
    action: Action,
    workspace: Option<String>,
    report: &Report,
) -> Result<Value> {
    let creating = matches!(action, Action::Backup);
    let restore = matches!(action, Action::Restore);
    let Some(dir) = pick(if creating {
        "Choose a backup destination"
    } else {
        "Choose a Veenara backup or previous library"
    }) else {
        return Ok(Value::Null);
    };
    let mut ticket = crate::engine::Ticket::new("Library recovery").map_err(anyhow::Error::msg)?;
    if !ticket.claim().map_err(anyhow::Error::msg)? {
        ticket.finish("cancelled").map_err(anyhow::Error::msg)?;
        anyhow::bail!("Engine queue busy or paused. Retry when Library recovery can run.")
    }
    let result = (|| -> Result<Value> {
        resume(base)?;
        if creating {
            let store = Store::central(base, report)?;
            ensure!(
                workspace.as_ref() == Some(&store.id),
                "Library changed. Refresh before backing up."
            );
            let (path, info) = backup(&store, &dir, report)?;
            return Ok(json!({"message":format!("Verified backup: {} · {info}",path.display())}));
        }
        let (tmp, info) = prepare(base, &dir, restore, report)?;
        if !restore {
            return Ok(json!({"message":format!("Verified {} · {info}",dir.display())}));
        }
        let yes=rfd::MessageDialog::new().set_title("Replace the shared library?")
            .set_description(format!("Restore from {}?\n\n{info}\n\nThis replaces all Studio projects, media and history. The current library will be kept in a separate folder. Film and Sound databases stay unchanged.",dir.display()))
            .set_buttons(rfd::MessageButtons::YesNo).set_level(rfd::MessageLevel::Warning).show();
        if yes != rfd::MessageDialogResult::Yes {
            return Ok(Value::Null);
        }
        let old = publish(base, tmp.path())?;
        let message = old
            .map(|p| format!(" Previous library: {}", p.display()))
            .unwrap_or_default();
        let store = Store::central(base, report)?;
        Ok(json!({"message":format!("Restored. {info}.{message}"),"data":store.view()?}))
    })();
    let state = match &result {
        Ok(Value::Null) => "cancelled",
        Ok(_) => "completed",
        Err(_) => "failed",
    };
    let _ = ticket.finish(state);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    fn quiet(_: &str, _: u64, _: u64) {}
    #[test]
    fn restore_and_rollback_preserve_history_links_and_shared_content() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let base = tmp.path();
        let mut s = Store::central(base, &quiet)?;
        let a = s.project("First")?;
        let b = s.project("Second")?;
        let file = base.join("music.wav");
        fs::write(&file, b"mix")?;
        s.import(&file, Some(&a), &quiet)?;
        s.import(&file, Some(&b), &quiet)?;
        let path = base.join("film.db");
        let film = Connection::open(&path)?;
        film.execute_batch("PRAGMA user_version=2; CREATE TABLE revisions(id INTEGER PRIMARY KEY,data TEXT,created INTEGER,label TEXT);")?;
        film.execute("INSERT INTO revisions(data) VALUES(?)",[json!({"projects":[{"name":"Episode","assets":[],"timelines":[{"name":"Cut","clips":[{"id":"clip","start":0,"end":30}]}]}]}).to_string()])?;
        s.migrate("Film", &path, false, &quiet)?;
        let src = &s.view()?["timing"]["sources"][0];
        let plan = serde_json::from_value(
            json!({"mode":"video","film":src["key"],"filmHash":src["hash"],"sections":[]}),
        )?;
        s.save_timing(&a, 0, plan, true)?;
        let before = s.view()?;
        let (dir, _) = backup(&s, base, &quiet)?;
        prepare(base, &dir, false, &quiet)?;
        s.project("Later")?;
        let old_id = s.id.clone();
        drop(s);
        let (stage, _) = prepare(base, &dir, true, &quiet)?;
        let previous = publish(base, stage.path())?.unwrap();
        let restored = Store::central(base, &quiet)?;
        assert_ne!(restored.id, old_id);
        let after = restored.view()?;
        for field in [
            "assets",
            "projects",
            "migration",
            "timing",
            "bytes",
            "count",
        ] {
            assert_eq!(before[field], after[field], "{field}");
        }
        assert_eq!(
            approved(&restored.root.join(INDEX), Some(&a))?["revision"],
            1
        );
        drop(restored);
        let (undo, _) = prepare(base, &previous, true, &quiet)?;
        publish(base, undo.path())?;
        assert_eq!(
            Store::central(base, &quiet)?.view()?["projects"]
                .as_array()
                .unwrap()
                .len(),
            4
        );
        Ok(())
    }
    #[test]
    fn refuse_corrupt_snapshots_and_incomplete_publication() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let base = tmp.path();
        let mut s = Store::central(base, &quiet)?;
        let file = base.join("take.wav");
        fs::write(&file, b"take")?;
        s.import(&file, None, &quiet)?;
        let (dir, _) = backup(&s, base, &quiet)?;
        let view = s.view()?;
        let hash = view["assets"][0]["hash"].as_str().unwrap();
        let damaged = dir.join("blobs").join(&hash[..2]).join(hash);
        fs::write(&damaged, b"fake")?;
        assert!(prepare(base, &dir, true, &quiet).is_err());
        assert!(prepare(base, &dir, false, &quiet).is_err());
        fs::write(damaged, b"take")?;
        fs::write(dir.join(INDEX), b"truncated")?;
        assert!(prepare(base, &dir, true, &quiet).is_err());
        assert!(s.verify(&quiet)?.is_empty());
        fs::remove_file(s.blob(hash)?)?;
        assert!(backup(&s, base, &quiet).is_err());
        assert_eq!(
            fs::read_dir(base)?
                .flatten()
                .filter(|e| e
                    .file_name()
                    .to_string_lossy()
                    .starts_with("Veenara-Backup"))
                .count(),
            1
        );
        Ok(())
    }
    #[test]
    fn interrupted_switch_and_unreadable_live_index() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let base = tmp.path();
        let s = Store::central(base, &quiet)?;
        let id = s.project("Recover")?;
        let (dir, _) = backup(&s, base, &quiet)?;
        drop(s);
        let root = base.join("Library");
        fs::rename(&root, base.join(PENDING))?;
        assert_eq!(
            Store::central(base, &quiet)?.view()?["projects"][0]["id"],
            id
        );
        assert!(publish(base, &base.join("missing")).is_err());
        assert!(root.exists());
        fs::write(root.join(INDEX), b"bad index")?;
        assert!(Store::central(base, &quiet).is_err());
        let (stage, _) = prepare(base, &dir, true, &quiet)?;
        let previous = publish(base, stage.path())?.unwrap();
        assert_eq!(fs::read(previous.join(INDEX))?, b"bad index");
        assert_eq!(
            Store::central(base, &quiet)?.view()?["projects"][0]["id"],
            id
        );
        Ok(())
    }
}

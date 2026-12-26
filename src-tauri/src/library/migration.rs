use super::*;
use rusqlite::{types::ValueRef, OptionalExtension};
use std::{
    collections::BTreeSet,
    io::{Cursor, Seek, SeekFrom},
    os::windows::fs::MetadataExt,
};

pub(super) const TABLES:&str="
CREATE TABLE IF NOT EXISTS imports(editor TEXT PRIMARY KEY,stamp TEXT NOT NULL,checked INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS records(id INTEGER PRIMARY KEY,editor TEXT NOT NULL,kind TEXT NOT NULL,source TEXT NOT NULL,title TEXT NOT NULL,hash TEXT NOT NULL REFERENCES blobs(hash),added INTEGER NOT NULL DEFAULT(unixepoch()),UNIQUE(editor,kind,source,hash));
CREATE TABLE IF NOT EXISTS media_keys(key TEXT PRIMARY KEY,hash TEXT NOT NULL REFERENCES blobs(hash));
CREATE TABLE IF NOT EXISTS film_keys(key TEXT PRIMARY KEY);";

const CHUNK: usize = 8 * 1024 * 1024;
fn hex(data: &[u8]) -> String {
    data.iter().map(|v| format!("{v:02x}")).collect()
}
fn stamp(path: &Path) -> Result<String> {
    let m = fs::metadata(path)?;
    let mut wal = path.as_os_str().to_owned();
    wal.push("-wal");
    let mut header = [0; 100];
    File::open(path)?.read_exact(&mut header)?;
    Ok(format!(
        "{}:{}:{}:{:?}",
        m.last_write_time(),
        m.len(),
        hex(&header),
        fs::metadata(wal)
            .ok()
            .map(|m| (m.last_write_time(), m.len()))
    ))
}
fn collect_keys(value: &Value, keys: &mut BTreeSet<String>) {
    match value {
        Value::Array(arr) => {
            for item in arr {
                collect_keys(item, keys)
            }
        }
        Value::Object(obj) => {
            if let Some(key) = obj
                .get("key")
                .and_then(Value::as_str)
                .filter(|k| k.len() == 36 && k.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'))
            {
                keys.insert(key.to_string());
            }
            for child in obj.values() {
                collect_keys(child, keys);
            }
        }
        _ => (),
    }
}
fn safe(text: &str) -> String {
    text.chars()
        .take(72)
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect()
}

impl Store {
    // Always read the editor through a consistent, read-only SQLite snapshot.
    // Committing the checkpoint last makes interrupted imports safe to repeat.
    pub(super) fn migrate(
        &mut self,
        editor: &str,
        path: &Path,
        force: bool,
        report: &Report,
    ) -> Result<()> {
        ensure!(plain(path), "Unexpected editor database link");
        let before = format!("timing-v2:{}", stamp(path)?);
        let cached = self.db.query_row(
            "SELECT EXISTS(SELECT 1 FROM imports WHERE editor=? AND stamp=?)",
            params![editor, before],
            |r| r.get::<_, bool>(0),
        )?;
        if !force && cached {
            return Ok(());
        }
        let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        db.execute_batch("PRAGMA trusted_schema=OFF; BEGIN;")?;
        let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        ensure!(
            matches!((editor, version), ("Film", 2) | ("Sound", 3)),
            "Unsupported database version {version}"
        );
        ensure!(
            db.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))? == "ok",
            "Source integrity check failed"
        );
        let tx = self.db.unchecked_transaction()?;
        tx.execute("DELETE FROM timeline_sources WHERE editor=?", [editor])?;
        if editor == "Film" {
            let latest: Option<i64> =
                db.query_row("SELECT max(id) FROM revisions", [], |r| r.get(0))?;
            let mut stmt = db.prepare("SELECT id,data,created,label FROM revisions ORDER BY id")?;
            let mut rows = stmt.query([])?;
            let mut keys = BTreeSet::new();
            while let Some(row) = rows.next()? {
                let id = row.get::<_, i64>(0)?;
                let raw: String = row.get(1)?;
                let content: Value = serde_json::from_str(&raw)
                    .with_context(|| format!("Invalid Film revision {id}"))?;
                ensure!(
                    content["projects"].is_array(),
                    "Invalid Film library at revision {id}"
                );
                collect_keys(&content, &mut keys);
                let label: Option<String> = row.get(3)?;
                let title = format!("Revision {id} {}", label.as_deref().unwrap_or(""));
                let doc = json!({"id":id,"created":row.get::<_,Option<i64>>(2)?,"label":label,"data":raw});
                let hash = self.record(
                    "Film",
                    "revision",
                    &id.to_string(),
                    title.trim(),
                    &doc,
                    report,
                )?;
                if Some(id) == latest {
                    self.index_film(&content, &hash)?;
                }
            }
            for key in keys {
                tx.execute("INSERT OR IGNORE INTO film_keys VALUES(?)", [key])?;
            }
        } else {
            self.sound(&db, report)?;
        }
        tx.commit()?;
        drop(db);
        if editor == "Film" {
            let errors = self.sync_film(path)?;
            ensure!(errors.is_empty(), "{}", errors.join("; "));
        }
        if format!("timing-v2:{}", stamp(path)?) == before {
            self.db.execute(
                "INSERT OR REPLACE INTO imports VALUES(?,?,unixepoch())",
                params![editor, before],
            )?;
        }
        Ok(())
    }
    fn record(
        &self,
        editor: &str,
        kind: &str,
        key: &str,
        title: &str,
        doc: &Value,
        report: &Report,
    ) -> Result<String> {
        let bytes = serde_json::to_vec(doc)?;
        let hash = self.store_stream(
            &mut Cursor::new(&bytes),
            bytes.len() as u64,
            title,
            None,
            report,
        )?;
        self.db.execute(
            "INSERT OR IGNORE INTO records(editor,kind,source,title,hash) VALUES(?,?,?,?,?)",
            params![editor, kind, key, title, hash],
        )?;
        Ok(hash)
    }
    fn store_stream(
        &self,
        input: &mut (impl Read + Seek),
        size: u64,
        title: &str,
        checks: Option<&[Value]>,
        report: &Report,
    ) -> Result<String> {
        let start = input.stream_position()?;
        let mut digest = digest::Context::new(&digest::SHA256);
        let mut buf = vec![0; size.min(CHUNK as u64) as usize];
        let mut done = 0;
        let mut tick = Instant::now();
        if let Some(h) = checks {
            ensure!(
                h.len() as u64 == size.div_ceil(CHUNK as u64),
                "Wrong number of media checksums"
            );
        }
        if size > CHUNK as u64 {
            report(title, 0, size);
        }
        while done < size {
            let n = (size - done).min(CHUNK as u64) as usize;
            let part = &mut buf[..n];
            input.read_exact(part)?;
            if let Some(h) = checks {
                ensure!(
                    h[(done / CHUNK as u64) as usize]
                        == hex(digest::digest(&digest::SHA256, part).as_ref()),
                    "Media checksum mismatch: {title}"
                );
            }
            digest.update(part);
            done += n as u64;
            if tick.elapsed() > Duration::from_millis(150) {
                report(title, done, size);
                tick = Instant::now();
            }
        }
        let hash = hex(digest.finish().as_ref());
        let path = self.blob(&hash)?;
        if path.try_exists()? {
            check(&path, &hash, size, &mut std::io::sink(), report)?;
        } else {
            ensure!(
                fs2::available_space(&self.root)? > size.saturating_add(1024 * 1024),
                "Insufficient space for {title}"
            );
            let mut tmp = NamedTempFile::new_in(self.root.join("blobs"))?;
            input.seek(SeekFrom::Start(start))?;
            ensure!(
                std::io::copy(&mut input.take(size), &mut tmp)? == size,
                "Incomplete source file"
            );
            fs::create_dir_all(path.parent().unwrap())?;
            tmp.as_file().sync_all()?;
            let staged = tmp.into_temp_path();
            check(&staged, &hash, size, &mut std::io::sink(), report)?;
            staged.persist_noclobber(&path)?;
        }
        self.db.execute(
            "INSERT OR IGNORE INTO blobs VALUES(?,?)",
            params![hash, size],
        )?;
        Ok(hash)
    }
    fn folder_id(&self, name: &str) -> Result<String> {
        self.db
            .execute("INSERT OR IGNORE INTO projects(name) VALUES(?)", [name])?;
        Ok(self.db.query_row(
            "SELECT id FROM projects WHERE name=? COLLATE NOCASE",
            [name],
            |r| r.get(0),
        )?)
    }
    fn publish(&self, name: &str, hash: &str, project: Option<&str>) -> Result<()> {
        let inserted = self.db.execute(
            "INSERT OR IGNORE INTO assets(name,hash) VALUES(?,?)",
            params![name, hash],
        )?;
        if let (1, Some(id)) = (inserted, project) {
            self.db.execute(
                "INSERT OR IGNORE INTO refs SELECT ?,id FROM assets WHERE name=? AND hash=?",
                params![id, name, hash],
            )?;
        }
        Ok(())
    }
    fn sound(&self, source: &Connection, report: &Report) -> Result<()> {
        // Only creative tables. Do not import preferences, agent jobs or model configuration.
        for table in [
            "projects",
            "timelines",
            "revisions",
            "timeline_assets",
            "screenplays",
            "productions",
            "transcripts",
            "effects",
            "voices",
            "voice_aliases",
            "speech",
            "speech_parts",
            "changer_clips",
            "dubs",
            "workflows",
        ] {
            if !source.table_exists(None, table)? {
                continue;
            }
            let columns = source
                .prepare(&format!("PRAGMA table_info({table})"))?
                .query_map([], |r| Ok((r.get::<_, String>(1)?, r.get::<_, String>(2)?)))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            let mut fields = vec!["rowid".to_owned()];
            for (name, ty) in &columns {
                ensure!(
                    name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'),
                    "Unsupported column name"
                );
                fields.push(if ty.eq_ignore_ascii_case("blob") {
                    format!("length(\"{name}\")")
                } else {
                    format!("\"{name}\"")
                });
            }
            let mut stmt = source.prepare(&format!("SELECT {} FROM {table}", fields.join(",")))?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let rowid: i64 = row.get(0)?;
                let mut doc = json!({});
                let mut media = vec![];
                for (i, (name, ty)) in columns.iter().enumerate() {
                    let v = row.get_ref(i + 1)?;
                    doc[name] = match v {
                        ValueRef::Null => Value::Null,
                        ValueRef::Integer(n) if ty.eq_ignore_ascii_case("blob") => {
                            let mut stream =
                                source.blob_open("main", table, name.as_str(), rowid, true)?;
                            let hash = self.store_stream(
                                &mut stream,
                                n.try_into()?,
                                &format!("Sound {table} #{rowid}"),
                                None,
                                report,
                            )?;
                            media.push((name, hash.clone()));
                            json!({"sha256":hash,"bytes":n})
                        }
                        ValueRef::Integer(n) => json!(n),
                        ValueRef::Real(n) => json!(n),
                        ValueRef::Text(s) => json!(std::str::from_utf8(s)?),
                        _ => anyhow::bail!("Unsupported Sound value in {table}.{name}"),
                    };
                }
                let title = doc["title"]
                    .as_str()
                    .or_else(|| doc["name"].as_str())
                    .or_else(|| doc["alias"].as_str())
                    .map(str::to_owned)
                    .unwrap_or_else(|| format!("{table} #{rowid}"));
                let key = match table {
                    "projects" => json!([doc["workspace"], doc["name"]]),
                    "voice_aliases" => json!([doc["workspace"], doc["project"], doc["voice"]]),
                    "speech_parts" => json!([doc["take_id"], doc["seq"]]),
                    _ => doc["id"].clone(),
                }
                .to_string();
                let project = match table {
                    "projects" | "timelines" => Some(self.folder_id(&title)?),
                    "voice_aliases" => Some(
                        self.folder_id(doc["project"].as_str().context("Missing voice project")?)?,
                    ),
                    "timeline_assets" | "revisions" => source
                        .query_row(
                            "SELECT title FROM timelines WHERE id=?",
                            [doc["project"].as_str().unwrap_or("")],
                            |r| r.get::<_, String>(0),
                        )
                        .optional()?
                        .map(|n| self.folder_id(&n))
                        .transpose()?,
                    _ => None,
                };
                let hash = self.record("Sound", table, &key, &title, &doc, report)?;
                if table == "timelines" {
                    self.index_sound(&doc, &hash)?;
                }
                if matches!(
                    table,
                    "projects"
                        | "timelines"
                        | "productions"
                        | "screenplays"
                        | "transcripts"
                        | "dubs"
                        | "voices"
                ) {
                    self.publish(
                        &format!("Sound - {table} - {}.json", safe(&title)),
                        &hash,
                        project.as_deref(),
                    )?;
                }
                for (column, h) in media {
                    self.publish(
                        &format!("Sound - {table} - {rowid} - {column}.bin"),
                        &h,
                        project.as_deref(),
                    )?;
                }
            }
        }
        Ok(())
    }
    pub(super) fn migration_view(&self) -> Result<Value> {
        let mut stmt = self
            .db
            .prepare("SELECT id,editor,kind,title,added,hash FROM records ORDER BY id DESC")?;
        let records=stmt.query_map([],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"editor":r.get::<_,String>(1)?,"kind":r.get::<_,String>(2)?,"title":r.get::<_,String>(3)?,"added":r.get::<_,i64>(4)?,"hash":r.get::<_,String>(5)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let checked = self
            .db
            .prepare("SELECT editor FROM imports ORDER BY editor")?
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let missing: i64 = self.db.query_row(
            "SELECT count(*) FROM film_keys LEFT JOIN media_keys USING(key) WHERE hash IS NULL",
            [],
            |r| r.get(0),
        )?;
        Ok(json!({"records":records,"checked":checked,"missing":missing}))
    }
    pub(super) fn export_record(&self, id: i64, dir: &Path, report: &Report) -> Result<PathBuf> {
        local_folder(dir)?;
        ensure!(
            !dir.canonicalize()?.starts_with(self.root.canonicalize()?),
            "Choose an export folder outside the library."
        );
        let (hash, size, kind): (String, u64, String) = self.db.query_row(
            "SELECT hash,bytes,kind FROM records JOIN blobs USING(hash) WHERE id=?",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        if kind == "pack" {
            ensure!(size <= 64 * 1024 * 1024, "Invalid pack metadata");
            let mut bytes = vec![];
            check(&self.blob(&hash)?, &hash, size, &mut bytes, report)?;
            let header: Value = serde_json::from_slice(&bytes)?;
            let output = dir.join(format!("Film-{id}.vagent"));
            let mut temp = NamedTempFile::new_in(dir)?;
            temp.write_all(b"VAS1")?;
            temp.write_all(&(size as u32).to_le_bytes())?;
            temp.write_all(&bytes)?;
            for entry in header["files"]
                .as_array()
                .context("Missing pack manifest")?
            {
                let key = entry["key"].as_str().context("Missing key")?;
                let h: String =
                    self.db
                        .query_row("SELECT hash FROM media_keys WHERE key=?", [key], |r| {
                            r.get(0)
                        })?;
                check(
                    &self.blob(&h)?,
                    &h,
                    entry["size"].as_u64().context("Invalid media length")?,
                    &mut temp,
                    report,
                )?;
            }
            temp.as_file().sync_all()?;
            temp.persist_noclobber(&output)?;
            return Ok(output);
        }
        self.export_blob(
            &format!("Veenara-record-{id}.json"),
            &hash,
            size,
            dir,
            report,
        )
    }
    pub(super) fn pack_media(&self, path: &Path, report: &Report) -> Result<String> {
        ensure!(plain(path), "Select a local Film pack.");
        let mut file = File::options().read(true).share_mode(1).open(path)?;
        let mut prefix = [0; 8];
        file.read_exact(&mut prefix)?;
        let length = u32::from_le_bytes(prefix[4..].try_into()?) as usize;
        ensure!(
            &prefix[..4] == b"VAS1" && length <= 64 * 1024 * 1024,
            "Invalid Film pack header"
        );
        let mut bytes = vec![0; length];
        file.read_exact(&mut bytes)?;
        let header: Value = serde_json::from_slice(&bytes)?;
        ensure!(
            header["version"] == 1 && header["integrity"] == "sha256-8MiB",
            "Use Film’s Collect and verify portable pack."
        );
        let project = header["project"]["name"]
            .as_str()
            .context("Missing project")?;
        let files = header["files"].as_array().context("Missing file list")?;
        let mut keys = BTreeSet::new();
        collect_keys(&header["project"], &mut keys);
        let tx = self.db.unchecked_transaction()?;
        let pid = self.folder_id(project)?;
        for entry in files {
            let key = entry["key"].as_str().context("Missing media key")?;
            let size = entry["size"].as_u64().context("Missing size")?;
            ensure!(
                keys.remove(key)
                    && size > 0
                    && size
                        <= file
                            .metadata()?
                            .len()
                            .saturating_sub(file.stream_position()?),
                "Invalid or duplicate media entry"
            );
            let hashes = entry["hashes"]
                .as_array()
                .context("Missing media checksums")?;
            let hash = self.store_stream(&mut file, size, key, Some(hashes), report)?;
            tx.execute(
                "INSERT OR IGNORE INTO media_keys VALUES(?,?)",
                params![key, hash],
            )?;
            ensure!(
                tx.query_row("SELECT hash FROM media_keys WHERE key=?", [key], |r| r
                    .get::<_, String>(
                    0
                ))? == hash,
                "Conflicting media for {key}"
            );
            self.publish(&format!("Film - {key}.bin"), &hash, Some(&pid))?;
        }
        ensure!(
            keys.is_empty() && file.stream_position()? == file.seek(SeekFrom::End(0))?,
            "Incomplete Film pack or unexpected trailing data"
        );
        let hash = self.store_stream(
            &mut Cursor::new(&bytes),
            length as u64,
            project,
            None,
            report,
        )?;
        tx.execute("INSERT OR IGNORE INTO records(editor,kind,source,title,hash) VALUES('Film','pack',?,?,?)",params![project,project,hash])?;
        tx.commit()?;
        Ok(format!(
            "Verified {} media files for {project}.",
            files.len()
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn quiet(_: &str, _: u64, _: u64) {}
    #[test]
    fn sound_preserves_takes_aliases_and_timeline_links() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("sound.sqlite");
        let source = Connection::open(&path)?;
        source.execute_batch(
            "PRAGMA user_version=3;
        CREATE TABLE projects(workspace TEXT,name TEXT,notes TEXT,updated INTEGER);
        INSERT INTO projects VALUES('legacy','Episode','notes',1);
        CREATE TABLE voices(id INTEGER PRIMARY KEY,profile TEXT,pcm BLOB,created INTEGER);
        INSERT INTO voices VALUES(2,'{}',x'00010203',1);
        CREATE TABLE voice_aliases(workspace TEXT,project TEXT,alias TEXT,voice INTEGER);
        INSERT INTO voice_aliases VALUES('legacy','Episode','Narrator',2);
        CREATE TABLE speech(id INTEGER PRIMARY KEY,recipe TEXT,created INTEGER);
        INSERT INTO speech VALUES(4,'{}',1);
        CREATE TABLE speech_parts(take_id INTEGER,seq INTEGER,pcm BLOB);
        INSERT INTO speech_parts VALUES(4,0,x'00010203'),(4,1,x'0405');
        CREATE TABLE timelines(id TEXT,title TEXT,document TEXT,updated INTEGER);
        INSERT INTO timelines VALUES('a','Episode','{}',1);
        CREATE TABLE revisions(id INTEGER PRIMARY KEY,project TEXT,title TEXT,document TEXT);
        INSERT INTO revisions VALUES(5,'a','Locked','{}');
        CREATE TABLE timeline_assets(id TEXT,project TEXT,media BLOB);
        INSERT INTO timeline_assets VALUES('clip','a',x'00010203');
        CREATE TABLE settings(key TEXT,value TEXT);
        INSERT INTO settings VALUES('private','unused');",
        )?;
        let original = fs::read(&path)?;
        let mut store = Store::central(dir.path(), &quiet)?;
        store.migrate("Sound", &path, false, &quiet)?;
        store.migrate("Sound", &path, true, &quiet)?;
        let view = store.view()?;
        assert_eq!(view["migration"]["records"].as_array().unwrap().len(), 9);
        assert_eq!(view["count"], 11);
        assert_eq!(view["projects"].as_array().unwrap().len(), 1);
        assert_eq!(fs::read(&path)?, original);
        let id = store.db.query_row(
            "SELECT id FROM records WHERE kind='voice_aliases'",
            [],
            |r| r.get(0),
        )?;
        let alias: Value =
            serde_json::from_reader(File::open(store.export_record(id, dir.path(), &quiet)?)?)?;
        assert_eq!(alias["voice"], 2);
        assert_eq!(alias["alias"], "Narrator");
        source.execute("UPDATE timelines SET document='changed'", [])?;
        store.migrate("Sound", &path, false, &quiet)?;
        assert_eq!(
            store.migration_view()?["records"].as_array().unwrap().len(),
            10
        );
        assert!(store.verify(&quiet)?.is_empty());
        Ok(())
    }
    #[test]
    fn film_history_and_pack_media_survive_source_removal() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("film.sqlite");
        let source = Connection::open(&path)?;
        source.execute_batch("PRAGMA user_version=2;CREATE TABLE revisions(id INTEGER PRIMARY KEY,data TEXT,created INTEGER,label TEXT);")?;
        let key = "aaaa1111-1234-4567-89ab-012345678901";
        let project = json!({"name":"Scene","assets":[],"timelines":[{"name":"Story","clips":[],"tracks":[{"key":key}]}]});
        let raw = json!({"projects":[project],"global":[]}).to_string();
        source.execute(
            "INSERT INTO revisions VALUES(1,?,0,'Approved'),(2,?,1,NULL)",
            params![raw, raw],
        )?;
        let mut store = Store::central(dir.path(), &quiet)?;
        store.migrate("Film", &path, false, &quiet)?;
        assert_eq!(store.migration_view()?["missing"], 1);
        assert_eq!(
            store.migration_view()?["records"].as_array().unwrap().len(),
            2
        );
        let file = dir.path().join("test.vagent");
        let body = vec![42; CHUNK + 1];
        let hashes = body
            .chunks(CHUNK)
            .map(|v| hex(digest::digest(&digest::SHA256, v).as_ref()))
            .collect::<Vec<_>>();
        let metadata = serde_json::to_vec(
            &json!({"version":1,"integrity":"sha256-8MiB","project":project,"files":[{"key":key,"size":body.len(),"type":"audio/wav","hashes":hashes}]}),
        )?;
        let mut pack = [
            b"VAS1".as_slice(),
            &(metadata.len() as u32).to_le_bytes(),
            &metadata,
            &body,
        ]
        .concat();
        *pack.last_mut().unwrap() = 0;
        fs::write(&file, &pack)?;
        assert!(store.pack_media(&file, &quiet).is_err());
        assert_eq!(store.migration_view()?["missing"], 1);
        *pack.last_mut().unwrap() = 42;
        fs::write(&file, &pack)?;
        store.pack_media(&file, &quiet)?;
        store.pack_media(&file, &quiet)?;
        drop(source);
        fs::remove_file(file)?;
        fs::remove_file(path)?;
        let view = store.migration_view()?;
        assert_eq!(view["missing"], 0);
        assert_eq!(view["records"].as_array().unwrap().len(), 3);
        let output = store.export_record(
            view["records"][0]["id"].as_i64().unwrap(),
            dir.path(),
            &quiet,
        )?;
        assert_eq!(fs::read(output)?, pack);
        Ok(())
    }
}

use super::*;
use std::collections::BTreeSet;

// Film 0.96 stores the whole library in each revision. Only a project explicitly
// selected in this workspace is copied, never global assets or other projects.
const TABLES:&str="
CREATE TABLE IF NOT EXISTS film_links(name TEXT PRIMARY KEY,project TEXT UNIQUE NOT NULL REFERENCES projects(id),revision INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS film_items(project TEXT NOT NULL REFERENCES projects(id),source TEXT NOT NULL,asset TEXT UNIQUE NOT NULL REFERENCES assets(id),PRIMARY KEY(project,source));
CREATE TABLE IF NOT EXISTS film_history(asset TEXT NOT NULL REFERENCES assets(id),revision INTEGER NOT NULL,hash TEXT NOT NULL REFERENCES blobs(hash),PRIMARY KEY(asset,revision));";

fn array<'a>(value: &'a Value, key: &str) -> Result<&'a Vec<Value>> {
    value[key]
        .as_array()
        .with_context(|| format!("Missing Film {key}"))
}
fn text<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .with_context(|| format!("Missing Film {key}"))
}
fn hex(bytes: &[u8]) -> String {
    digest::digest(&digest::SHA256, bytes)
        .as_ref()
        .iter()
        .map(|c| format!("{c:02x}"))
        .collect()
}
fn clean(name: &str) -> String {
    name.chars()
        .take(60)
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect()
}
struct Item {
    key: String,
    kind: String,
    label: String,
    record: Value,
}
fn items(project: &Value) -> Result<Vec<Item>> {
    let mut out = vec![];
    for (i, a) in array(project, "assets")?.iter().enumerate() {
        let key = a["id"]
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| format!("slot-{i}"));
        out.push(Item {
            key: format!("asset:{key}"),
            kind: text(a, "kind")?.to_owned(),
            label: text(a, "name")?.to_owned(),
            record: a.clone(),
        });
    }
    for (i, t) in array(project, "timelines")?.iter().enumerate() {
        let name = text(t, "name")?;
        let clips = array(t, "clips")?;
        let mut story = t.clone();
        story["clips"] = json!(clips.iter().map(|c| &c["id"]).collect::<Vec<_>>());
        out.push(Item {
            key: format!("story:{name}"),
            kind: "Story".into(),
            label: name.into(),
            record: story,
        });
        for (j, clip) in clips.iter().enumerate() {
            let key = clip["id"]
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| format!("slot-{i}-{j}"));
            out.push(Item {
                key: format!("clip:{name}:{key}"),
                kind: "Clip".into(),
                label: format!("{name} {}", j + 1),
                record: clip.clone(),
            });
        }
    }
    Ok(out)
}
impl Store {
    pub(super) fn film_project(&self, name: &str) -> Result<String> {
        Ok(self
            .db
            .query_row("SELECT project FROM film_links WHERE name=?", [name], |r| {
                r.get(0)
            })?)
    }
    pub(super) fn sync_film(
        &mut self,
        path: &Path,
        selected: Option<&str>,
    ) -> Result<(Vec<String>, Vec<String>)> {
        let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        ensure!(
            db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? == 2,
            "Unsupported Film database version."
        );
        let (rev, raw): (i64, String) = db
            .query_row(
                "SELECT id,data FROM revisions ORDER BY id DESC LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .context("No saved Film revision")?;
        drop(db);
        let library: Value = serde_json::from_str(&raw)?;
        let projects = array(&library, "projects")?;
        let names = projects
            .iter()
            .filter_map(|p| p["name"].as_str().map(str::to_owned))
            .collect::<Vec<_>>();
        let mut errors = vec![];
        if let Some(name) = selected {
            self.db.execute_batch(TABLES)?;
            self.pull(projects, name, rev)?;
        } else if self.db.table_exists(None, "film_links")? {
            let mut stmt = self
                .db
                .prepare("SELECT name FROM film_links WHERE revision<>?")?;
            let links = stmt
                .query_map([rev], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            drop(stmt);
            for name in links {
                if let Err(e) = self.pull(projects, &name, rev) {
                    errors.push(format!("{name}: {e:#}"));
                }
            }
        }
        Ok((names, errors))
    }
    fn pull(&mut self, projects: &[Value], name: &str, revision: i64) -> Result<()> {
        let mut matches = projects.iter().filter(|p| p["name"] == name);
        let project = matches
            .next()
            .context("Film project renamed or missing. Previous records retained.")?;
        ensure!(
            matches.next().is_none(),
            "Multiple Film projects share this name."
        );
        let mut rows = vec![];
        let mut seen = BTreeSet::new();
        for item in items(project)? {
            ensure!(
                seen.insert(item.key.clone()),
                "Duplicate Film item identity"
            );
            let bytes = serde_json::to_vec_pretty(
                &json!({"format":"veenara-film-record-v1","project":name,"kind":item.kind,"source":item.key,"record":item.record}),
            )?;
            let hash = hex(&bytes);
            let target = self.blob(&hash)?;
            if target.try_exists()? {
                check(
                    &target,
                    &hash,
                    bytes.len() as u64,
                    &mut std::io::sink(),
                    &|_, _, _| {},
                )?;
            } else {
                fs::create_dir_all(target.parent().unwrap())?;
                let mut tmp = NamedTempFile::new_in(self.root.join("blobs"))?;
                tmp.write_all(&bytes)?;
                tmp.as_file().sync_all()?;
                tmp.persist_noclobber(target)?;
            }
            let filename = format!(
                "Film - {} - {} - {}.json",
                clean(&item.kind),
                clean(&item.label),
                &hex(item.key.as_bytes())[..10]
            );
            rows.push((item.key, filename, hash, bytes.len()));
        }
        let tx = self.db.transaction()?;
        tx.execute("INSERT OR IGNORE INTO projects(name) VALUES(?)", [name])?;
        let pid: String = tx.query_row(
            "SELECT id FROM projects WHERE name=? COLLATE NOCASE",
            [name],
            |r| r.get(0),
        )?;
        tx.execute("INSERT INTO film_links VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET revision=excluded.revision",params![name,pid,revision])?;
        for (key, filename, hash, size) in rows {
            tx.execute(
                "INSERT OR IGNORE INTO blobs VALUES(?,?)",
                params![hash, size],
            )?;
            let asset: Option<String> = tx.query_row(
                "SELECT (SELECT asset FROM film_items WHERE project=? AND source=?)",
                params![pid, key],
                |r| r.get(0),
            )?;
            let id = if let Some(id) = asset {
                tx.execute(
                    "UPDATE assets SET name=?,hash=?,added=unixepoch() WHERE id=? AND hash<>?",
                    params![filename, hash, id, hash],
                )?;
                id
            } else {
                let id: String = tx.query_row(
                    "INSERT INTO assets(name,hash) VALUES(?,?) RETURNING id",
                    params![filename, hash],
                    |r| r.get(0),
                )?;
                tx.execute(
                    "INSERT INTO film_items VALUES(?,?,?)",
                    params![pid, key, id],
                )?;
                tx.execute("INSERT INTO refs VALUES(?,?)", params![pid, id])?;
                id
            };
            tx.execute("INSERT OR IGNORE INTO film_history SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM film_history WHERE asset=? AND hash=?)",params![id,revision,hash,id,hash])?;
        }
        tx.commit()?;
        Ok(())
    }
}

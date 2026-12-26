use super::*;
use serde::Serialize;

pub(super) const TABLES: &str = "
CREATE TABLE IF NOT EXISTS timeline_sources(
    editor TEXT NOT NULL, key TEXT PRIMARY KEY, document TEXT NOT NULL,
    hash TEXT NOT NULL REFERENCES blobs(hash));
CREATE TABLE IF NOT EXISTS timing_revisions(
    project TEXT NOT NULL REFERENCES projects(id), revision INTEGER NOT NULL,
    approved INTEGER NOT NULL, created INTEGER NOT NULL DEFAULT(unixepoch()),
    document TEXT NOT NULL, PRIMARY KEY(project,revision));";

const FRAME: u64 = 1600;
impl Plan {
    pub(super) fn uses(&self, editor: &str) -> bool {
        match editor {
            "Film" => self.film.is_some(),
            "Sound" => self.sound.is_some(),
            _ => false,
        }
    }
}
pub(crate) fn approved(path: &Path, project: Option<&str>) -> Result<Value> {
    ensure!(plain(path), "Open Library in Studio first.");
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.execute_batch("PRAGMA trusted_schema=OFF")?;
    if let Some(id) = project {
        let (revision,raw):(i64,String)=db.query_row("SELECT revision,document FROM timing_revisions WHERE project=? AND approved=1 ORDER BY revision DESC LIMIT 1",[id],|r|Ok((r.get(0)?,r.get(1)?))).context("No approved project timing")?;
        let mut doc: Value = serde_json::from_str(&raw)?;
        doc["revision"] = json!(revision);
        doc["approved"] = json!(true);
        return Ok(doc);
    }
    let mut stmt=db.prepare("SELECT p.id,p.name,max(t.revision) FROM projects p JOIN timing_revisions t ON t.project=p.id WHERE t.approved=1 GROUP BY p.id ORDER BY p.name")?;
    let rows=stmt.query_map([],|r|Ok(json!({"project":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"revision":r.get::<_,i64>(2)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({"projects":rows}))
}
const MAX: u64 = 48_000 * 86_400;
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Plan {
    mode: String,
    film: Option<String>,
    sound: Option<String>,
    #[serde(rename = "filmHash")]
    film_hash: Option<String>,
    #[serde(rename = "soundHash")]
    sound_hash: Option<String>,
    // Hybrid anchors in master frame coordinates, end exclusive.
    sections: Vec<Section>,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
struct Section {
    end: u64,
    owner: String,
    label: String,
}

fn number(v: &Value) -> Option<u64> {
    v.as_u64().filter(|&n| n <= MAX)
}
fn label(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn film_map(t: &Value) -> Option<(u64, Vec<Value>)> {
    let mut end = 0;
    let mut spans = vec![];
    for c in t["clips"].as_array()? {
        let frames = number(&c["end"])?.checked_sub(number(&c["start"])?)?;
        let start = end;
        end += frames * FRAME;
        if frames == 0 || end > MAX {
            return None;
        }
        spans.push(json!({"id":c["id"],"name":label(&c["scene"]["title"]),"start":start,"end":end,"locks":c["locks"]}));
    }
    Some((end, spans))
}
fn sound_map(t: &Value) -> Option<(u64, Vec<Value>)> {
    let mut end = number(&t["video"]["duration"]).unwrap_or(0) * 48;
    let mut spans = vec![];
    for c in t["clips"].as_array()? {
        let start = number(&c["start"])? * 48;
        let stop = start + number(&c["length"])? * 48;
        if stop <= start {
            return None;
        }
        end = end.max(stop);
        spans.push(
            json!({"id":c["id"],"track":c["track"],"name":c["name"],"start":start,"end":stop}),
        );
    }
    if let Some(captions) = t["captions"].as_array() {
        for c in captions {
            let start = number(&c["start"])? * 48;
            let stop = number(&c["end"])? * 48;
            if stop <= start {
                return None;
            }
            end = end.max(stop);
            spans.push(json!({"id":c["id"],"name":"Caption","start":start,"end":stop}));
        }
    }
    if end > MAX {
        return None;
    }
    spans.sort_by_key(|v| v["start"].as_u64());
    Some((end, spans))
}
fn resolve(plan: &Plan, film: u64, sound: u64) -> Result<Value> {
    let mut ranges = vec![];
    let mut start = 0;
    ensure!(plan.sections.len() <= 500, "Use up to 500 sections.");
    match plan.mode.as_str() {
        "audio" | "video" => {
            ensure!(plan.sections.is_empty(), "Sections require Hybrid timing.");
            let end = if plan.mode == "audio" { sound } else { film };
            ensure!(end > 0, "Choose a nonempty master timeline.");
            ranges.push(json!({"start":0,"end":end,"owner":plan.mode,"label":"Master"}));
            start = end;
        }
        "hybrid" => {
            ensure!(film > 0 && sound > 0, "Hybrid needs both timelines.");
            for section in &plan.sections {
                ensure!(
                    section.end <= MAX / FRAME && section.end * FRAME > start,
                    "Section end frames must increase and stay within 24 hours."
                );
                ensure!(
                    matches!(section.owner.as_str(), "audio" | "video")
                        && section.label.chars().count() <= 100,
                    "Invalid section owner or label."
                );
                let end = section.end * FRAME;
                let available = if section.owner == "audio" {
                    sound
                } else {
                    film
                };
                ensure!(
                    end <= available.div_ceil(FRAME) * FRAME,
                    "A section extends past its owner's timeline."
                );
                ranges.push(
                    json!({"start":start,"end":end,"owner":section.owner,"label":section.label}),
                );
                start = end;
            }
            ensure!(
                start == film.max(sound).div_ceil(FRAME) * FRAME,
                "Cover both timelines through the final frame."
            );
        }
        _ => anyhow::bail!("Unknown timing mode"),
    }
    let frames = start.div_ceil(FRAME);
    Ok(
        json!({"fps":30,"sampleRate":48000,"samplesPerFrame":FRAME,"unit":"sample","interval":"[start,end)",
        "frames":frames,"samples":start,"tailPadding":frames*FRAME-start,"ranges":ranges,
        "pictureDelta":frames as i64-(film/FRAME) as i64,"audioDelta":start as i64-sound as i64}),
    )
}

impl Store {
    pub(super) fn index_film(&self, content: &Value, hash: &str) -> Result<()> {
        for project in content["projects"].as_array().into_iter().flatten() {
            let name = label(&project["name"]);
            for t in project["timelines"].as_array().into_iter().flatten() {
                let title = label(&t["name"]);
                let Some((samples, spans)) = film_map(t) else {
                    continue;
                };
                let key = json!(["Film", name, title]).to_string();
                let visits:Vec<_>=t["worldVisits"].as_array().into_iter().flatten().filter(|v|v["version"]==1).map(|v|json!({"world":label(&v["id"]),"name":label(&v["name"]),"revision":label(&v["revision"]),"hash":label(&v["hash"]),"place":label(&v["place"]),"visit":label(&v["label"]),"day":v["day"],"at":v["at"]})).collect();
                let doc = json!({"editor":"Film","key":key,"project":name,"title":title,"samples":samples,"spans":spans,"locks":project["locks"],"hash":hash,"visits":visits});
                self.db.execute(
                    "INSERT INTO timeline_sources VALUES('Film',?,?,?)",
                    params![key, doc.to_string(), hash],
                )?;
            }
        }
        Ok(())
    }
    pub(super) fn index_sound(&self, row: &Value, hash: &str) -> Result<()> {
        let Ok(t) = serde_json::from_str::<Value>(label(&row["document"])) else {
            return Ok(());
        };
        let Some((samples, spans)) = sound_map(&t) else {
            return Ok(());
        };
        let key = json!(["Sound", row["id"]]).to_string();
        let doc = json!({"editor":"Sound","key":key,"project":row["title"],"title":row["title"],"samples":samples,"spans":spans,"hash":hash});
        self.db.execute(
            "INSERT INTO timeline_sources VALUES('Sound',?,?,?)",
            params![key, doc.to_string(), hash],
        )?;
        Ok(())
    }
    pub(super) fn timing_view(&self) -> Result<Value> {
        let mut stmt = self
            .db
            .prepare("SELECT document FROM timeline_sources ORDER BY editor,key")?;
        let sources = stmt
            .query_map([], |r| r.get::<_, String>(0))?
            .map(|r| Ok(serde_json::from_str::<Value>(&r?)?))
            .collect::<Result<Vec<_>>>()?;
        let mut stmt=self.db.prepare("SELECT project,revision,approved,created,json_extract(document,'$.plan'),json_extract(document,'$.timing.frames'),json_extract(document,'$.timing.samples'),json_extract(document,'$.film.title'),json_extract(document,'$.sound.title') FROM timing_revisions ORDER BY revision DESC")?;
        let mut history = vec![];
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            let plan: Plan = serde_json::from_str(&r.get::<_, String>(4)?)?;
            history.push(json!({"project":r.get::<_,String>(0)?,"revision":r.get::<_,i64>(1)?,"approved":r.get::<_,bool>(2)?,"created":r.get::<_,i64>(3)?,"plan":plan,"frames":r.get::<_,u64>(5)?,"samples":r.get::<_,u64>(6)?,"film":r.get::<_,Option<String>>(7)?,"sound":r.get::<_,Option<String>>(8)?}));
        }
        let mut series = vec![];
        let mut lookup=self.db.prepare("SELECT hash,hash=(SELECT hash FROM records WHERE editor='Worlds' AND source=?1 ORDER BY id DESC LIMIT 1) FROM records WHERE editor='Worlds' AND source=?1 AND hash=?2 LIMIT 1")?;
        for source in &sources {
            for visit in source["visits"].as_array().into_iter().flatten() {
                let mut item = visit.clone();
                let mut rows =
                    lookup.query(params![label(&visit["world"]), label(&visit["hash"])])?;
                item["status"] = json!(match rows.next()? {
                    Some(row) if row.get::<_, bool>(1)? => "Current",
                    Some(_) => "Earlier revision",
                    None => "Pin not indexed",
                });
                item["project"] = source["project"].clone();
                item["episode"] = source["title"].clone();
                series.push(item);
            }
        }
        Ok(json!({"sources":sources,"history":history,"series":series}))
    }
    fn head(&self, p: &str, expected: i64) -> Result<bool> {
        let (revision,locked):(i64,bool)=self.db.query_row("SELECT coalesce(max(revision),0),coalesce(approved,0) FROM timing_revisions WHERE project=?",[p],|r|Ok((r.get(0)?,r.get(1)?)))?;
        ensure!(
            expected == revision,
            "Timing changed in another window. Refresh first."
        );
        Ok(locked)
    }
    fn source(&self, key: &Option<String>, editor: &str) -> Result<Value> {
        let Some(key) = key else {
            return Ok(Value::Null);
        };
        let raw: String = self
            .db
            .query_row(
                "SELECT document FROM timeline_sources WHERE key=? AND editor=?",
                params![key, editor],
                |r| r.get(0),
            )
            .context("Timeline unavailable. Refresh and choose a saved timeline.")?;
        let doc: Value = serde_json::from_str(&raw)?;
        let hash = label(&doc["hash"]);
        let size = self
            .db
            .query_row("SELECT bytes FROM blobs WHERE hash=?", [hash], |r| r.get(0))?;
        check(
            &self.blob(hash)?,
            hash,
            size,
            &mut std::io::sink(),
            &|_, _, _| {},
        )?;
        Ok(doc)
    }
    pub(super) fn save_timing(
        &self,
        p: &str,
        expected: i64,
        plan: Plan,
        approve: bool,
    ) -> Result<i64> {
        let tx = self.db.unchecked_transaction()?;
        ensure!(
            !self.head(p, expected)?,
            "Approved timing is locked. Start a new draft."
        );
        let name: String =
            tx.query_row("SELECT name FROM projects WHERE id=?", [p], |r| r.get(0))?;
        let film = self.source(&plan.film, "Film")?;
        let sound = self.source(&plan.sound, "Sound")?;
        ensure!(
            film["hash"].as_str() == plan.film_hash.as_deref()
                && sound["hash"].as_str() == plan.sound_hash.as_deref(),
            "Source changed. Refresh and review the timelines before saving."
        );
        let timing = resolve(
            &plan,
            number(&film["samples"]).unwrap_or(0),
            number(&sound["samples"]).unwrap_or(0),
        )?;
        let mut stmt=tx.prepare("SELECT a.id,a.name,a.hash FROM assets a JOIN refs r ON a.id=r.asset WHERE r.project=? ORDER BY a.id")?;
        let assets=stmt.query_map([p],|r|Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"hash":r.get::<_,String>(2)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        drop(stmt);
        let document = json!({"format":"veenara-universal-v1","project":p,"name":name,"plan":plan,"timing":timing,"film":film,"sound":sound,"assets":assets});
        let revision = expected + 1;
        tx.execute(
            "INSERT INTO timing_revisions(project,revision,approved,document) VALUES(?,?,?,?)",
            params![p, revision, approve, document.to_string()],
        )?;
        tx.commit()?;
        Ok(revision)
    }
    pub(super) fn fork_timing(&self, p: &str, expected: i64, revision: i64) -> Result<()> {
        let tx = self.db.unchecked_transaction()?;
        self.head(p, expected)?;
        ensure!(tx.execute("INSERT INTO timing_revisions(project,revision,approved,document) SELECT project,?,0,document FROM timing_revisions WHERE project=? AND revision=?",params![expected+1,p,revision])?==1,"Revision unavailable");
        tx.commit()?;
        Ok(())
    }
    pub(super) fn export_timing(&self, p: &str, revision: i64, dir: &Path) -> Result<PathBuf> {
        local_folder(dir)?;
        ensure!(
            !dir.canonicalize()?.starts_with(self.root.canonicalize()?),
            "Export outside the library."
        );
        ensure!(
            p.len() == 32 && p.bytes().all(|b| b.is_ascii_hexdigit()),
            "Invalid project"
        );
        let (raw, approved): (String, bool) = self.db.query_row(
            "SELECT document,approved FROM timing_revisions WHERE project=? AND revision=?",
            params![p, revision],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let mut doc: Value = serde_json::from_str(&raw)?;
        doc["revision"] = json!(revision);
        doc["approved"] = json!(approved);
        let out = dir.join(format!("Veenara-{p}-r{revision}.json"));
        let mut tmp = NamedTempFile::new_in(dir)?;
        serde_json::to_writer_pretty(&mut tmp, &doc)?;
        tmp.as_file().sync_all()?;
        tmp.persist_noclobber(&out)?;
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn quiet(_: &str, _: u64, _: u64) {}
    #[test]
    fn master_clock_and_hybrid_coverage() -> Result<()> {
        let mut plan = Plan {
            mode: "audio".into(),
            film: None,
            sound: None,
            film_hash: None,
            sound_hash: None,
            sections: vec![],
        };
        let audio = resolve(&plan, 48000, 48048)?;
        assert_eq!(audio["frames"], 31);
        assert_eq!(audio["tailPadding"], 1552);
        assert_eq!(audio["samples"], 48048);
        plan.mode = "video".into();
        assert_eq!(resolve(&plan, 48000, 48048)?["audioDelta"], -48);
        plan.mode = "hybrid".into();
        plan.sections.push(Section {
            end: 30,
            owner: "video".into(),
            label: "Picture".into(),
        });
        assert!(resolve(&plan, 48000, 48048).is_err());
        plan.sections.push(Section {
            end: 31,
            owner: "audio".into(),
            label: "Tail".into(),
        });
        let map = resolve(&plan, 48000, 48048)?;
        assert_eq!(map["ranges"][1]["start"], 48000);
        plan.sections[1].owner = "video".into();
        assert!(resolve(&plan, 48000, 48048).is_err());
        plan.sections[1].end = 30;
        assert!(resolve(&plan, 48000, 48048).is_err());
        Ok(())
    }
    #[test]
    fn pinned_editor_sources_survive_changes_and_forks() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let mut s = Store::central(tmp.path(), &quiet)?;
        let path = tmp.path().join("film.db");
        let film = Connection::open(&path)?;
        film.execute_batch("PRAGMA user_version=2; CREATE TABLE revisions(id INTEGER PRIMARY KEY,data TEXT,created INTEGER,label TEXT);")?;
        let save = |end: u64| {
            film.execute("INSERT INTO revisions(data) VALUES(?)",[json!({"projects":[{"name":"Episode","assets":[],"timelines":[{"name":"Cut","clips":[{"id":"a","start":10,"end":end,"locks":["Timing"]}]}]}]}).to_string()])
        };
        save(40)?;
        s.migrate("Film", &path, false, &quiet)?;
        let audio = tmp.path().join("sound.db");
        let sound = Connection::open(&audio)?;
        sound.execute_batch("PRAGMA user_version=3; CREATE TABLE timelines(id TEXT PRIMARY KEY,title TEXT,document TEXT,updated INTEGER);")?;
        sound.execute(
            "INSERT INTO timelines VALUES('a','Mix',?,1)",
            [json!({"clips":[{"start":0,"length":999},{"start":700,"length":301}]}).to_string()],
        )?;
        s.migrate("Sound", &audio, false, &quiet)?;
        let view = s.view()?;
        let p = label(&view["projects"][0]["id"]);
        let sources = &view["timing"]["sources"];
        assert_eq!(sources[0]["samples"], 48000);
        assert_eq!(sources[1]["samples"], 48048);
        let plan: Plan = serde_json::from_value(
            json!({"mode":"video","film":sources[0]["key"],"sound":sources[1]["key"],"filmHash":sources[0]["hash"],"soundHash":sources[1]["hash"],"sections":[]}),
        )?;
        s.save_timing(p, 0, plan.clone(), true)?;
        assert_eq!(s.view()?["count"], view["count"]);
        assert!(s.save_timing(p, 1, plan.clone(), false).is_err());
        assert!(s.fork_timing(p, 0, 1).is_err());
        s.fork_timing(p, 1, 1)?;
        assert_eq!(approved(&s.root.join(INDEX), Some(p))?["revision"], 1);
        assert_eq!(
            approved(&s.root.join(INDEX), None)?["projects"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        save(70)?;
        s.migrate("Film", &path, true, &quiet)?;
        assert!(s.save_timing(p, 2, plan, false).is_err());
        drop(s);
        let s = Store::central(tmp.path(), &quiet)?;
        assert_eq!(s.timing_view()?["history"][0]["revision"], 2);
        let out = s.export_timing(p, 1, tmp.path())?;
        let doc: Value = serde_json::from_reader(File::open(out)?)?;
        assert_eq!(doc["timing"]["frames"], 30);
        assert_eq!(doc["approved"], true);
        assert_eq!(doc["film"]["spans"][0]["locks"][0], "Timing");
        assert!(s.export_timing(p, 1, tmp.path()).is_err());
        Ok(())
    }
}

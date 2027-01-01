use crate::{engine, local};
use anyhow::{ensure, Result};
use rusqlite::TransactionBehavior;
use serde_json::{json, Value};
use std::path::Path;

const ENGINES: &[&str] = &[
    "Film render",
    "Blender",
    "ComfyUI",
    "Motion H3",
    "Film lab",
    "HyperFrames",
    "Speech",
    "Foley",
    "Drama 3",
    "MOSS",
    "Seed-VC",
    "Whisper",
    "Alignment",
    "HY-MT",
    "Audio cleanup",
    "Audio import",
    "Dubbing",
    "Audio mix",
    "Audio export",
    "Local LLM",
    "forge",
    "Model setup",
    "Library recovery",
    "Offline setup",
];

#[tauri::command]
pub async fn engine_queue(
    action: String,
    name: Option<String>,
    id: Option<i64>,
) -> Result<Value, String> {
    local::blocking(move || {
        update(
            &local::home()?.join("Engines"),
            &action,
            name.as_deref().unwrap_or("*"),
            id,
        )
    })
    .await
}
pub(crate) fn update(dir: &Path, action: &str, name: &str, id: Option<i64>) -> Result<Value> {
    ensure!(name == "*" || ENGINES.contains(&name), "Unknown engine");
    let mut db = engine::open(dir).map_err(anyhow::Error::msg)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    engine::recover(&tx, dir).map_err(anyhow::Error::msg)?;
    match action {
        "pause" => {
            tx.execute("INSERT OR IGNORE INTO holds VALUES(?)", [name])?;
        }
        "resume" => {
            tx.execute("DELETE FROM holds WHERE engine=?", [name])?;
        }
        "cancel" => {
            ensure!(tx.execute("UPDATE jobs SET state='cancelled',ended=unixepoch() WHERE id=? AND state='waiting'",[id])?==1,"Job already started or finished. Use its editor to stop active work.");
        }
        "list" => {}
        _ => anyhow::bail!("Unknown queue action"),
    }
    let holds = tx
        .prepare("SELECT engine FROM holds")?
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let jobs=tx.prepare("SELECT id,app,engine,state,created,started,ended,progress FROM jobs
        WHERE ended IS NULL OR id IN (SELECT id FROM jobs WHERE ended IS NOT NULL ORDER BY ended DESC,id DESC LIMIT 40)
        ORDER BY CASE state WHEN 'running' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END,ended DESC,CASE WHEN ended IS NULL THEN id ELSE -id END")?
        .query_map([],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"app":r.get::<_,String>(1)?,"engine":r.get::<_,String>(2)?,
            "state":r.get::<_,String>(3)?,"created":r.get::<_,i64>(4)?,"started":r.get::<_,Option<i64>>(5)?,
            "ended":r.get::<_,Option<i64>>(6)?,"progress":r.get::<_,Option<i64>>(7)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
    tx.commit()?;
    Ok(json!({"engines":ENGINES,"holds":holds,"jobs":jobs}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use engine::Ticket;
    #[test]
    fn fifo_pause_cancel_and_owner_loss() -> Result<(), String> {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path();
        let change = |a: &str, n: &str, id| update(path, a, n, id).map_err(|e| e.to_string());
        let mut film = Ticket::at(path.into(), "Film", "Film render")?;
        let mut sound = Ticket::at(path.into(), "Sound", "MOSS")?;
        assert!(!sound.claim()?);
        change("pause", "Film render", None)?;
        assert!(sound.claim()?);
        change("resume", "Film render", None)?;
        assert!(!film.claim()?);
        assert!(change("cancel", "*", Some(sound.id)).is_err());
        change("pause", "*", None)?;
        sound.finish("failed")?;
        assert!(!film.claim()?);
        change("cancel", "*", Some(film.id))?;
        assert!(film.claim().is_err());
        change("resume", "*", None)?;
        let db = engine::open(path)?;
        db.execute(
            "INSERT INTO jobs(app,engine,state) VALUES('Film','Blender','running')",
            [],
        )
        .unwrap();
        let mut next = Ticket::at(path.into(), "Sound", "Drama 3")?;
        assert!(next.claim()?);
        next.progress(68)?;
        let v = change("list", "*", None)?;
        assert_eq!(v["jobs"][0]["progress"], 68);
        assert!(v["jobs"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["state"] == "interrupted"));
        Ok(())
    }
    #[test]
    fn separate_process_cannot_claim_occupied_slot() {
        const KEY: &str = "VEENARA_TEST_ENGINE_DIR";
        if let Some(dir) = std::env::var_os(KEY) {
            let mut sound = Ticket::at(dir.into(), "Sound", "Drama 3").unwrap();
            assert!(!sound.claim().unwrap());
            std::process::exit(0);
        }
        let dir = tempfile::tempdir().unwrap();
        let mut film = Ticket::at(dir.path().into(), "Film", "Film render").unwrap();
        assert!(film.claim().unwrap());
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .env(KEY, dir.path())
            .arg("separate_process_cannot_claim_occupied_slot")
            .status()
            .unwrap();
        assert!(status.success());
        let v = update(dir.path(), "list", "*", None).unwrap();
        assert_eq!(v["jobs"][0]["state"], "running");
        assert_eq!(v["jobs"][1]["state"], "interrupted");
    }
}

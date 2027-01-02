//! Shared by Studio, Canvas and Motion. No dependency on an app's state or worker.
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::{json, Value};
use std::{collections::HashMap, env, fs, path::PathBuf, sync::OnceLock, time::Duration};

const CONFLICT: &str = "Revision conflict: reload the entry or save a copy.";
const READ_ONLY: &str = "Built-in presets are read-only. Save a copy instead.";

#[tauri::command]
pub fn prompt_catalog(request: Value) -> Result<Value, String> {
    run(request)
}

fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub fn run(request: Value) -> Result<Value, String> {
    static PRESETS: OnceLock<Result<Vec<Value>, String>> = OnceLock::new();
    let presets = PRESETS
        .get_or_init(|| {
            let mut items: Vec<Value> =
                serde_json::from_str(include_str!("presets.json")).map_err(error)?;
            for item in &mut items {
                required(item, "id")?;
                item["kind"] = json!("preset");
                item["builtin"] = json!(true);
                if item["rev"].is_null() {
                    item["rev"] = json!(1);
                }
            }
            Ok(items)
        })
        .as_ref()
        .map_err(Clone::clone)?;
    let root = PathBuf::from(env::var_os("LOCALAPPDATA").ok_or("Missing LOCALAPPDATA")?)
        .join("OpenSchooler/Veenara/PromptLibrary");
    fs::create_dir_all(&root).map_err(error)?;
    let mut db = Connection::open(root.join("catalog.sqlite")).map_err(error)?;
    initialize(&mut db)?;
    dispatch(&mut db, presets, request)
}

fn initialize(db: &mut Connection) -> Result<(), String> {
    db.busy_timeout(Duration::from_secs(3)).map_err(error)?;
    let version = |db: &Connection| {
        db.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
            .map_err(error)
    };
    let newer = "This prompt library requires a newer app. Use plain text or update the app.";
    match version(db)? {
        1 => return Ok(()),
        0 => {}
        _ => return Err(newer.into()),
    }
    db.query_row("PRAGMA journal_mode=WAL", [], |_| Ok(()))
        .map_err(error)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(error)?;
    // Another app may have initialized the file while we waited for the write lock.
    match version(&tx)? {
        0 => tx
            .execute_batch(
                "CREATE TABLE IF NOT EXISTS entries(
                id TEXT PRIMARY KEY, kind TEXT NOT NULL, rev INTEGER NOT NULL, data TEXT NOT NULL
             );
             PRAGMA user_version=1;",
            )
            .map_err(error)?,
        1 => {}
        _ => return Err(newer.into()),
    }
    tx.commit().map_err(error)
}

fn required<'a>(item: &'a Value, key: &str) -> Result<&'a str, String> {
    item[key]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("Missing or invalid {key}"))
}

fn kind(item: &Value) -> Result<&str, String> {
    match required(item, "kind")? {
        k @ ("prompt" | "preset" | "card") => Ok(k),
        _ => Err("Expected kind prompt, preset or card".into()),
    }
}

fn dispatch(db: &mut Connection, builtins: &[Value], mut request: Value) -> Result<Value, String> {
    match required(&request, "action")? {
        "list" => {
            let filter = if request["kind"].is_null() {
                None
            } else {
                Some(kind(&request)?)
            };
            let mut stmt = db
                .prepare("SELECT data FROM entries WHERE ?1 IS NULL OR kind=?1 ORDER BY rowid DESC")
                .map_err(error)?;
            let rows = stmt
                .query_map([filter], |row| row.get::<_, String>(0))
                .map_err(error)?;
            let mut items = Vec::new();
            for row in rows {
                items.push(serde_json::from_str(&row.map_err(error)?).map_err(error)?);
            }
            if matches!(filter, None | Some("preset")) {
                items.extend_from_slice(builtins);
            }
            Ok(Value::Array(items))
        }
        "compose" => compose(db, builtins, &request),
        "save" | "delete" => {
            let delete = request["action"] == "delete";
            let mut item = if delete {
                request
            } else {
                request["item"].take()
            };
            if !delete {
                kind(&item)?;
                if !item["thumbnail"].is_null() {
                    let thumb = item["thumbnail"].as_str().ok_or("Invalid thumbnail")?;
                    if !thumb.is_empty()
                        && (thumb.len() > 512 * 1024
                            || ![
                                "data:image/jpeg;base64,",
                                "data:image/png;base64,",
                                "data:image/webp;base64,",
                            ]
                            .iter()
                            .any(|p| thumb.starts_with(*p)))
                    {
                        return Err("Use a JPEG, PNG or WebP data URI up to 512 KiB".into());
                    }
                }
                if item["id"].is_null() {
                    let id: String = db
                        .query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))
                        .map_err(error)?;
                    item["id"] = json!(id);
                }
            }
            let id = required(&item, "id")?.to_owned();
            if builtins.iter().any(|p| p["id"] == id) {
                return Err(READ_ONLY.into());
            }
            let tx = db
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(error)?;
            let current: Option<(i64, String)> = tx
                .query_row("SELECT rev,kind FROM entries WHERE id=?1", [&id], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .optional()
                .map_err(error)?;
            let rev = match current {
                None if !delete && item["rev"].is_null() => 0,
                Some((rev, old_kind))
                    if item["rev"].as_i64() == Some(rev)
                        && (delete || item["kind"] == old_kind) =>
                {
                    rev
                }
                _ => return Err(CONFLICT.into()),
            };
            if delete {
                tx.execute("DELETE FROM entries WHERE id=?1", [&id])
                    .map_err(error)?;
                item = json!(true);
            } else {
                item.as_object_mut().unwrap().remove("builtin");
                let next = rev.checked_add(1).ok_or("Revision limit reached")?;
                item["rev"] = json!(next);
                tx.execute(
                    "INSERT INTO entries(id,kind,rev,data) VALUES(?1,?2,?3,?4)
                     ON CONFLICT(id) DO UPDATE SET rev=excluded.rev,data=excluded.data",
                    params![id, kind(&item)?, next, item.to_string()],
                )
                .map_err(error)?;
            }
            tx.commit().map_err(error)?;
            Ok(item)
        }
        _ => Err("Unknown prompt catalog action".into()),
    }
}

// v1 profiles use plain language. Inputs and generation settings stay with the caller.
fn compose(db: &Connection, builtins: &[Value], req: &Value) -> Result<Value, String> {
    let media = required(req, "media")?;
    let model = req["model"]
        .as_str()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let mode = req["mode"]
        .as_str()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let mut warnings = Vec::new();
    let known = match media {
        "image" => matches!(
            model.as_str(),
            "h3" | "krea2" | "anima" | "moss_image" | "flux2" | "ming" | "qwen"
        ),
        "video" => model == "h3",
        _ => return Err("Expected image or video media".into()),
    };
    if !known {
        warnings.push("No model profile available; using plain language.".to_string());
    }
    let order: &[&str] = match (media, mode.as_str()) {
        ("image", "edit" | "image_edit" | "i2i") => &[
            "preserve",
            "composition",
            "angle",
            "camera",
            "lighting",
            "style",
        ],
        ("image", _) => match model.as_str() {
            "anima" => &[
                "style",
                "expression",
                "pose",
                "composition",
                "angle",
                "lighting",
                "camera",
            ],
            "krea2" => &[
                "environment",
                "camera",
                "angle",
                "composition",
                "lighting",
                "style",
            ],
            "flux2" => &[
                "environment",
                "composition",
                "style",
                "lighting",
                "camera",
                "angle",
            ],
            "qwen" => &[
                "composition",
                "angle",
                "typography",
                "lighting",
                "style",
                "camera",
            ],
            "ming" | "moss_image" => &[
                "style",
                "environment",
                "lighting",
                "composition",
                "angle",
                "camera",
            ],
            _ => &["composition", "angle", "camera", "lighting", "style"],
        },
        ("video", "i2v" | "image_to_video" | "image-to-video" | "extend") => &[
            "action",
            "movement",
            "continuity",
            "composition",
            "angle",
            "camera",
            "lighting",
            "style",
            "editing",
            "sound",
            "dialogue",
        ],
        _ => &[
            "scene",
            "action",
            "movement",
            "composition",
            "angle",
            "camera",
            "lighting",
            "style",
            "editing",
            "sound",
            "dialogue",
        ],
    };
    let ids = match req.get("presetIds") {
        None => &[][..],
        Some(v) => v.as_array().ok_or("Expected presetIds array")?.as_slice(),
    };
    let mut selected = Vec::<(String, String)>::new();
    // A single read snapshot, without loading unrelated cards or thumbnails.
    let tx = db.unchecked_transaction().map_err(error)?;
    let mut lookup = tx
        .prepare("SELECT data FROM entries WHERE kind='preset' AND id=?1")
        .map_err(error)?;
    for value in ids {
        let id = value.as_str().ok_or("Expected a string preset ID")?;
        let stored: Value;
        let preset = if let Some(p) = builtins.iter().find(|p| p["id"] == id) {
            p
        } else if let Some(raw) = lookup
            .query_row([id], |r| r.get::<_, String>(0))
            .optional()
            .map_err(error)?
        {
            stored = serde_json::from_str(&raw).map_err(error)?;
            &stored
        } else {
            warnings.push(format!("Preset {id} was not found."));
            continue;
        };
        let title = preset["title"].as_str().unwrap_or(id);
        let category = match preset["category"].as_str().unwrap_or("") {
            "lens" => "camera",
            "camera_movement" => "movement",
            c => c,
        };
        let scope = preset["media"].as_str().unwrap_or("both");
        if (scope != "both" && scope != media)
            || (media == "image" && matches!(category, "movement" | "editing"))
        {
            warnings.push(format!("{title}: incompatible with {media}."));
            continue;
        }
        if !compatible(preset, "model", "models", &model)
            || !compatible(preset, "mode", "modes", &mode)
        {
            warnings.push(format!(
                "{title}: incompatible with model {model} or mode {mode}."
            ));
            continue;
        }
        let text = preset["text"].as_str().unwrap_or("").trim();
        if category.is_empty() || text.is_empty() {
            warnings.push(format!("{title}: missing category or text."));
            continue;
        }
        if let Some((_, previous)) = selected.iter_mut().find(|(c, _)| c == category) {
            *previous = text.to_owned();
            warnings.push(format!(
                "{title} replaces the earlier {category} selection."
            ));
        } else {
            selected.push((category.to_owned(), text.to_owned()));
        }
    }
    selected.sort_by_key(|(c, _)| order.iter().position(|k| *k == c).unwrap_or(order.len()));
    let mut text = req["text"].as_str().unwrap_or("").to_owned();
    for (category, fragment) in selected {
        if category == "editing" {
            warnings.push("Editing describes intended cuts; it does not edit the timeline.".into());
        }
        if !text.is_empty() && !text.ends_with('\n') {
            text.push('\n');
        }
        text.push_str(&fragment);
    }
    let mut slots = HashMap::new();
    if let Some(values) = req.get("slots") {
        for (name, value) in values.as_object().ok_or("Expected slots object")? {
            if let Some(s) = value.as_str().filter(|s| !s.trim().is_empty()) {
                slots.insert(name.trim().to_lowercase(), s);
            }
        }
    }
    let (text, unresolved) = expand(&text, &slots);
    Ok(json!({"text":text, "unresolved":unresolved, "warnings":warnings}))
}

fn compatible(preset: &Value, key: &str, plural: &str, target: &str) -> bool {
    let accepts = |s: &str| matches!(s, "" | "*" | "all" | "any") || s.eq_ignore_ascii_case(target);
    if let Some(values) = preset[plural].as_array() {
        values.is_empty() || values.iter().filter_map(Value::as_str).any(accepts)
    } else {
        accepts(preset[key].as_str().unwrap_or(""))
    }
}

// Substitute once so a supplied value cannot introduce another template instruction.
fn expand(mut rest: &str, slots: &HashMap<String, &str>) -> (String, Vec<String>) {
    let mut out = String::new();
    let mut missing = Vec::<String>::new();
    while let Some((before, tail)) = rest.split_once('[') {
        out.push_str(before);
        let Some((raw, after)) = tail.split_once(']') else {
            out.push('[');
            rest = tail;
            break;
        };
        let name = raw.trim();
        if let Some(value) = slots.get(&name.to_lowercase()) {
            out.push_str(value);
        } else {
            out.push('[');
            out.push_str(raw);
            out.push(']');
            if !name.is_empty() && !missing.iter().any(|s| s.eq_ignore_ascii_case(name)) {
                missing.push(name.to_owned());
            }
        }
        rest = after;
    }
    out.push_str(rest);
    (out, missing)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn database() -> Connection {
        let mut db = Connection::open_in_memory().unwrap();
        initialize(&mut db).unwrap();
        db
    }

    #[test]
    fn stale_clients_cannot_overwrite_delete_or_resurrect() {
        let mut db = database();
        let mut call = |r| dispatch(&mut db, &[], r);
        let new = json!({"action":"save","item":{"kind":"card","id":"canvas:qwen:base","notes":{"custom":42}}});
        let first = call(new.clone()).unwrap();
        assert!(call(new).is_err());
        let update = json!({"action":"save","item":first});
        let second = call(update.clone()).unwrap();
        assert_eq!(second["rev"], 2);
        assert_eq!(second["notes"]["custom"], 42);
        assert!(call(update).is_err());
        assert!(call(json!({"action":"delete","id":first["id"],"rev":1})).is_err());
        assert_eq!(
            call(json!({"action":"delete","id":first["id"],"rev":2})).unwrap(),
            true
        );
        assert!(call(json!({"action":"save","item":second})).is_err());
    }

    #[test]
    fn builtins_are_filtered_and_protected() {
        let mut db = database();
        let pack = [json!({"id":"stock","kind":"preset","rev":1})];
        let mut call = |r| dispatch(&mut db, &pack, r);
        let prompt =
            call(json!({"action":"save","item":{"kind":"prompt","text":"hello"}})).unwrap();
        assert!(prompt["id"].is_string());
        assert_eq!(
            call(json!({"action":"list","kind":"prompt"})).unwrap(),
            json!([prompt])
        );
        assert_eq!(
            call(json!({"action":"list","kind":"preset"})).unwrap(),
            json!(pack)
        );
        assert!(call(json!({"action":"save","item":{"kind":"preset","id":"stock"}})).is_err());
        assert!(call(json!({"action":"delete","id":"stock","rev":1})).is_err());
    }

    #[test]
    fn composition_filters_replaces_orders_and_reuses_slots() {
        let mut db = database();
        let pack = [
            json!({"id":"move","category":"movement","media":"video","text":"Push in"}),
            json!({"id":"lens","category":"camera","text":"35 mm"}),
            json!({"id":"old","category":"camera","text":"50 mm"}),
            json!({"id":"look","category":"style","text":"Ink [Object A] [subject]"}),
            json!({"id":"other","category":"angle","models":["qwen"],"text":"Low angle"}),
        ];
        dispatch(&mut db, &pack, json!({"action":"save","item":{"kind":"preset","id":"light","category":"lighting","text":"Soft"}})).unwrap();
        let mut req = json!({"action":"compose","media":"image","model":"h3","mode":"generate",
            "text":"[Subject] with [Object A]","slots":{"subject":"Courier"},
            "presetIds":["look","light","move","old","lens","other","missing"]});
        let result = dispatch(&mut db, &pack, req.clone()).unwrap();
        assert_eq!(
            result["text"],
            "Courier with [Object A]\n35 mm\nSoft\nInk [Object A] Courier"
        );
        assert_eq!(result["unresolved"], json!(["Object A"]));
        assert_eq!(result["warnings"].as_array().unwrap().len(), 4);
        req["media"] = json!("video");
        req["mode"] = json!("extend");
        let result = dispatch(&mut db, &pack, req).unwrap();
        assert!(result["text"].as_str().unwrap().contains("Push in\n35 mm"));
    }
}

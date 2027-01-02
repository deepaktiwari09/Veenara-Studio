//! One local stdio endpoint. Only the desktop settings command can change access.
use crate::{local, manage, models::sound, PRODUCTS};
use anyhow::{bail, ensure, Context, Result};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::{self, BufRead, Read, Write},
    path::{Path, PathBuf},
    thread::sleep,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM},
    UI::WindowsAndMessaging::*,
};

#[path = "prompt_tools.rs"]
mod prompt_tools;

#[derive(Default, Serialize, Deserialize)]
struct Policy {
    film: bool,
    #[serde(default)]
    projects: bool,
    #[serde(default)]
    prompts: bool,
    background: bool,
}
fn config() -> Result<PathBuf> {
    Ok(local::home()?.join("mcp-v1.json"))
}
fn standalone_exe(product: &crate::Product) -> Option<PathBuf> {
    #[cfg(test)]
    if product.id == "canvas" {
        if let Some(exe) = std::env::var_os("VEENARA_CANVAS_TEST_EXE") {
            return Some(PathBuf::from(exe));
        }
    }
    #[cfg(test)]
    if product.id == "motion" {
        if let Some(exe) = std::env::var_os("VEENARA_MOTION_TEST_EXE") {
            return Some(PathBuf::from(exe));
        }
    }
    let (name, exe) = product.editions[0];
    crate::registered(name)
        .into_iter()
        .find_map(|(dir, v)| {
            let version = semver::Version::parse(&v?).ok()?;
            let path = dir.join(exe);
            ((product.id != "worlds" || version >= semver::Version::new(0, 14, 0))
                && (product.id != "motion" || version >= semver::Version::new(0, 4, 0))
                && path.is_file() && local::plain(&path))
                .then_some(path)
        })
}
fn canvas_exe() -> Result<PathBuf> {
    let (name, binary) = PRODUCTS[4].editions[0];
    crate::registered(name).into_iter().find_map(|(dir, v)| {
        let path = dir.join(binary);
        (semver::Version::parse(&v?).ok()? >= semver::Version::new(1,2,0)
            && path.is_file() && local::plain(&path)).then_some(path)
    }).context("Install or update Veenara Canvas to 1.2.0 or later in Studio.")
}

pub(crate) fn setup_canvas() -> Result<()> {
    use std::os::windows::process::CommandExt;
    let script = canvas_exe()?.with_file_name("setup-canvas.ps1");
    ensure!(script.is_file() && local::plain(&script), "Reinstall Canvas: setup script missing.");
    let shell = PathBuf::from(std::env::var_os("SystemRoot").context("Missing Windows directory")?)
        .join("System32/WindowsPowerShell/v1.0/powershell.exe");
    let output = std::process::Command::new(shell)
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(&script).arg("-InstallVulkan").creation_flags(0x08000000).output()?;
    ensure!(output.status.success(), "Canvas setup requires CPython 3.12 x64. {}",
        String::from_utf8_lossy(&output.stderr).chars().take(800).collect::<String>());
    Ok(())
}

#[tauri::command]
pub async fn prompt_inventory(tool: String) -> Result<Value, String> {
    local::blocking(move || {
        let product = match tool.as_str() {
            "canvas.get_capabilities" => &PRODUCTS[4],
            "motion.list_loras" | "motion.list_base_models" => &PRODUCTS[5],
            _ => bail!("Unknown inventory request"),
        };
        ensure!(standalone_access(&local::home()?, product.id, None)? != "off", "Editor access disabled");
        let exe = standalone_exe(product).context("Editor unavailable")?;
        let result = sound::editor_rpc(&exe, json!({
            "jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":tool,"arguments":{}}
        }), product)?;
        ensure!(result["isError"] != true, "Editor inventory unavailable");
        Ok(serde_json::from_str(result["content"][0]["text"].as_str().context("Missing inventory")?)?)
    }).await
}

#[tauri::command]
pub async fn canvas_adapters(name: String, args: Value) -> Result<Value, String> {
    local::blocking(move || sound::adapter_rpc(&canvas_exe()?, json!({"name":name,"args":args}))).await
}

fn standalone_access(root: &Path, id: &str, change: Option<&str>) -> Result<String> {
    let path = match id {
        "worlds" | "forge" | "motion" => root.join(format!("{id}-mcp-v1.json")),
        "canvas" => {
            let home = std::env::var_os("VEENARA_CANVAS_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| root.join("Canvas"));
            ensure!(home.is_absolute() && (!home.try_exists()? || local::plain(&home)), "Invalid Canvas home");
            home.join("mcp-access.json")
        }
        _ => bail!("Unknown editor"),
    };
    if let Some(mode) = change {
        ensure!(
            matches!(mode, "off" | "read" | "edit"),
            "Unknown {id} access"
        );
        let parent = path.parent().context("Missing editor home")?;
        fs::create_dir_all(parent)?;
        let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
        serde_json::to_writer(&mut tmp, mode)?;
        tmp.as_file().sync_all()?;
        tmp.persist(&path)?;
    }
    if !path.try_exists()? {
        return Ok("off".into());
    }
    ensure!(local::plain(&path), "Invalid {id} access file");
    let mode: String = serde_json::from_reader(File::open(path)?)?;
    ensure!(
        matches!(mode.as_str(), "off" | "read" | "edit"),
        "Invalid {id} access"
    );
    Ok(mode)
}
fn policy() -> Result<Policy> {
    let file = config()?;
    if !file.try_exists()? {
        return Ok(Policy::default());
    }
    Ok(serde_json::from_reader(File::open(file)?)?)
}
fn sound_db() -> Result<PathBuf> {
    Ok(
        PathBuf::from(std::env::var_os("LOCALAPPDATA").context("Missing local profile")?)
            .join("io.github.deepaktiwari09.audioagentstudio/studio.sqlite"),
    )
}
fn sound_access(path: &Path, change: Option<bool>) -> Result<bool> {
    if !path.try_exists()? && change.is_none() {
        return Ok(false);
    }
    ensure!(local::plain(path), "Sound database unavailable");
    let db = Connection::open_with_flags(
        path,
        if change.is_some() {
            OpenFlags::SQLITE_OPEN_READ_WRITE
        } else {
            OpenFlags::SQLITE_OPEN_READ_ONLY
        },
    )?;
    db.busy_timeout(Duration::from_secs(3))?;
    db.execute_batch("PRAGMA trusted_schema=OFF")?;
    ensure!(
        db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? == 3,
        "Unsupported Sound database"
    );
    if let Some(on) = change {
        db.execute("INSERT INTO settings(key,value) VALUES('agent_enabled',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[if on{"1"}else{"0"}])?;
    }
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM settings WHERE key='agent_enabled' AND value='1')",
        [],
        |r| r.get(0),
    )?)
}

// Match the installed executable and a desktop window, never an --mcp subprocess.
fn window(path: &Path) -> Option<HWND> {
    let mut system = sysinfo::System::new();
    system.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let mut found: (Vec<u32>, HWND) = (
        system
            .processes()
            .values()
            .filter(|p| {
                p.exe()
                    .is_some_and(|exe| exe.as_os_str().eq_ignore_ascii_case(path.as_os_str()))
            })
            .map(|p| p.pid().as_u32())
            .collect(),
        std::ptr::null_mut(),
    );
    unsafe extern "system" fn visit(hwnd: HWND, param: LPARAM) -> i32 {
        // EnumWindows invokes the callback synchronously while `found` lives.
        let (ids, slot) = unsafe { &mut *(param as *mut (Vec<u32>, HWND)) };
        let mut pid = 0;
        unsafe {
            GetWindowThreadProcessId(hwnd, &mut pid);
            if ids.contains(&pid)
                && IsWindowVisible(hwnd) != 0
                && GetWindow(hwnd, GW_OWNER).is_null()
            {
                *slot = hwnd;
                return 0;
            }
        }
        1
    }
    if found.0.is_empty() {
        return None;
    }
    unsafe {
        EnumWindows(Some(visit), (&mut found as *mut (Vec<u32>, HWND)) as LPARAM);
    }
    (!found.1.is_null()).then_some(found.1)
}
pub(super) fn restore(path: &Path) -> bool {
    if let Some(hwnd) = window(path) {
        unsafe {
            ShowWindowAsync(hwnd, SW_RESTORE);
            SetForegroundWindow(hwnd);
        }
        return true;
    }
    false
}
fn installed(index: usize) -> Option<PathBuf> {
    let p = &PRODUCTS[index];
    p.installed()
        .filter(|a| a.name == p.editions[0].0)
        .map(|a| a.path)
}
pub(crate) fn start_minimized(path: &Path) -> Result<()> {
    if window(path).is_some() {
        return Ok(());
    }
    crate::start(path).map_err(anyhow::Error::msg)?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(15) {
        sleep(Duration::from_millis(250));
        if let Some(hwnd) = window(path) {
            unsafe {
                ShowWindowAsync(hwnd, SW_SHOWMINNOACTIVE);
            }
            return Ok(());
        }
    }
    bail!("Editor did not become ready. Check its window before retrying.")
}

pub(crate) fn prepare_sound(path: &Path) -> Result<()> {
    ensure!(
        sound_access(&sound_db()?, None)?,
        "Enable Sound local clients in Studio Settings."
    );
    if policy()?.background {
        start_minimized(path)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn connections(
    app: tauri::AppHandle,
    setting: Option<String>,
    enabled: Option<bool>,
) -> Result<Value, String> {
    local::blocking(move || connection_state(app, setting, enabled)).await
}
fn connection_state(
    app: tauri::AppHandle,
    setting: Option<String>,
    enabled: Option<bool>,
) -> Result<Value> {
    let _guard = setting
        .as_ref()
        .map(|_| manage::launch_guard(&app))
        .transpose()
        .map_err(anyhow::Error::msg)?;
    let root = local::home()?;
    let mut p = policy()?;
    let film = installed(0);
    let sound = installed(1);
    let db = sound_db()?;
    if let Some(key) = setting {
        let on = enabled.context("Missing setting")?;
        match key.as_str() {
            key if key.contains(':') => {
                let (id, mode) = key.split_once(':').unwrap();
                standalone_access(&root, id, Some(mode))?;
            }
            "film" | "background" | "projects" | "prompts" => {
                if key == "film" {
                    p.film = on
                } else if key == "projects" {
                    p.projects = on
                } else if key == "prompts" {
                    p.prompts = on
                } else {
                    p.background = on
                }
                let mut tmp = tempfile::NamedTempFile::new_in(local::home()?)?;
                serde_json::to_writer_pretty(&mut tmp, &p)?;
                tmp.as_file().sync_all()?;
                tmp.persist(config()?)?;
            }
            "sound" => {
                if on && !db.try_exists()? {
                    start_minimized(sound.as_deref().context("Install Sound first")?)?;
                    for _ in 0..50 {
                        if db.exists() && sound_access(&db, None).is_ok() {
                            break;
                        }
                        sleep(Duration::from_millis(100));
                    }
                }
                sound_access(&db, Some(on))?;
            }
            _ => bail!("Unknown connection setting"),
        }
    }
    let status = |path: Option<PathBuf>| match path {
        None => "Not installed",
        Some(path) if window(&path).is_some() => "Running",
        _ => "Installed",
    };
    let access = sound_access(&db, None);
    let config =
        json!({"mcpServers":{"veenara":{"command":std::env::current_exe()?,"args":["--mcp"]}}});
    Ok(
        json!({
            "worlds": standalone_access(&root, "worlds", None).unwrap_or_else(|_| "off".into()),
            "worldsInstalled": standalone_exe(&PRODUCTS[2]).is_some(),
            "forge": standalone_access(&root, "forge", None).unwrap_or_else(|_| "off".into()),
            "forgeInstalled": standalone_exe(&PRODUCTS[3]).is_some(),
            "canvas": standalone_access(&root, "canvas", None).unwrap_or_else(|_| "off".into()),
            "canvasInstalled": standalone_exe(&PRODUCTS[4]).is_some(),
            "motion": standalone_access(&root, "motion", None).unwrap_or_else(|_| "off".into()),
            "motionInstalled": standalone_exe(&PRODUCTS[5]).is_some(),
            "film":p.film,"projects":p.projects,"prompts":p.prompts,"background":p.background,
            "sound":access.as_ref().copied().unwrap_or(false),"warning":access.err().map(|e|e.to_string()),
            "filmStatus":status(film),"soundStatus":status(sound),"config":serde_json::to_string_pretty(&config)?
        }),
    )
}

fn film_tools() -> Result<Vec<Value>> {
    Ok(serde_json::from_str(include_str!("film-tools.json"))?)
}
fn target(name: &str, args: &Value) -> Result<String> {
    if !matches!(name, "open_project" | "build_status" | "control_build") {
        if let Some(project) = args.get("project") {
            return Ok(format!(
                "project-{}",
                project.as_u64().context("Invalid project index")?
            ));
        }
    }
    Ok("main".into())
}
fn film_call(dir: &Path, name: &str, args: &Value) -> Result<Value> {
    let label = target(name, args)?;
    fs::create_dir_all(dir)?;
    ensure!(local::plain(dir), "Invalid Film mailbox");
    let mut id = [0; 16];
    ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut id)
        .map_err(|_| anyhow::anyhow!("Missing randomness"))?;
    let h = format!("{:032x}", u128::from_be_bytes(id));
    let stem = dir.join(format!(
        "{label}-{}-{}-{}-{}-{}",
        &h[..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..]
    ));
    let request = stem.with_extension("request");
    let reply = stem.with_extension("reply");
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    let expires = SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis() as u64 + 15000;
    serde_json::to_writer(
        &mut tmp,
        &json!({"name":name,"args":args,"expires":expires}),
    )?;
    drop(tmp.persist_noclobber(&request)?);
    let start = Instant::now();
    while !reply.try_exists()? {
        if start.elapsed() > Duration::from_secs(15) && fs::remove_file(&request).is_ok() {
            bail!("Film window {label} unavailable. Use film.open_project for project tools.")
        }
        ensure!(
            start.elapsed() < Duration::from_secs(105),
            "Film response timed out. Inspect the project before retrying."
        );
        sleep(Duration::from_millis(75));
    }
    let data = fs::read(&reply);
    let _ = fs::remove_file(&reply);
    let v: Value = serde_json::from_slice(&data?)?;
    if let Some(e) = v["error"].as_str() {
        bail!("{e}")
    }
    let data = &v["data"];
    if let Some(png) = data["png"].as_str() {
        return Ok(json!({"content":[{"type":"image","mimeType":"image/png","data":png}]}));
    }
    Ok(json!({"content":[{"type":"text","text":data.to_string()}]}))
}
fn guard() -> Result<File> {
    let dir = local::home()?.join("installers");
    fs::create_dir_all(&dir)?;
    manage::lock(&dir).map_err(anyhow::Error::msg)
}
fn tools(method: &str, params: &Value) -> Result<Value> {
    let _guard = guard()?;
    let p = policy()?;
    let list = method == "tools/list";
    let name = params["name"].as_str().unwrap_or_default();
    let mut catalog = vec![];
    if p.prompts {
        if list {
            catalog.extend(prompt_tools::catalog());
        } else if prompt_tools::NAMES.contains(&name) {
            drop(_guard);
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let result = prompt_tools::call(name, args, crate::prompts::run)?;
            return Ok(json!({"content":[{"type":"text","text":result.to_string()}]}));
        }
    }
    for product in &PRODUCTS[2..] {
        let prefix = format!("{}.", product.id);
        if !(list || name.starts_with(&prefix))
            || !standalone_access(&local::home()?, product.id, None).is_ok_and(|s| s != "off")
        {
            continue;
        }
        if let Some(exe) = standalone_exe(product) {
            let msg = json!({"jsonrpc":"2.0","id":2,"method":method,"params":params});
            if !list {
                drop(_guard);
                return sound::editor_rpc(&exe, msg, product);
            }
            match sound::editor_rpc(&exe, msg, product) {
                Ok(v) => catalog.extend(
                    v["tools"]
                        .as_array()
                        .with_context(|| format!("Invalid {} catalog", product.id))?
                        .iter()
                        .filter(|t| t["name"].as_str().is_some_and(|s| s.starts_with(&prefix)))
                        .cloned(),
                ),
                Err(e) => eprintln!("{} unavailable: {e}", product.editions[0].0),
            }
        }
    }
    if p.projects {
        if list {
            catalog.push(json!({"name":"studio.list_projects","description":"List Universal Projects with approved timing revisions.","inputSchema":{"type":"object","properties":{},"additionalProperties":false}}));
            catalog.push(json!({"name":"studio.project_timing","description":"Read a project's latest approved timing map, source spans, creative locks and asset references. Respect timing owners. End samples are exclusive.","inputSchema":{"type":"object","properties":{"project":{"type":"string"}},"required":["project"],"additionalProperties":false}}));
        } else if matches!(name, "studio.list_projects" | "studio.project_timing") {
            let project = if name == "studio.project_timing" {
                Some(
                    params["arguments"]["project"]
                        .as_str()
                        .context("Choose a project ID")?,
                )
            } else {
                None
            };
            let result =
                crate::library::approved(&local::home()?.join("Library/library.sqlite"), project)?;
            return Ok(json!({"content":[{"type":"text","text":result.to_string()}]}));
        }
    }
    if p.film && (list || name.starts_with("film.")) {
        if let Some(exe) = installed(0) {
            catalog.extend(film_tools()?);
            if !list && catalog.iter().any(|t| t["name"] == name) {
                let args = params.get("arguments").cloned().unwrap_or(json!({}));
                ensure!(args.is_object(), "Expected tool arguments");
                if p.background {
                    start_minimized(&exe)?
                } else {
                    ensure!(
                        window(&exe).is_some(),
                        "Open Film or enable background launch"
                    )
                }
                let dir =
                    PathBuf::from(std::env::var_os("APPDATA").context("Missing Film profile")?)
                        .join("com.deepaktiwari09.videoagentstudio/MCP/Live");
                drop(_guard);
                return film_call(&dir, &name[5..], &args);
            }
        }
    }
    if (list || name.starts_with("audio.")) && sound_access(&sound_db()?, None).unwrap_or(false) {
        if let Some(exe) = installed(1) {
            let polling = matches!(
                name,
                "audio.list_jobs" | "audio.cancel_job" | "audio.get_job_status"
            );
            if !list && p.background && !polling {
                start_minimized(&exe)?;
            }
            let msg = json!({"jsonrpc":"2.0","id":2,"method":method,"params":params});
            // Long polls must not block Settings, other clients or job cancellation.
            if polling {
                drop(_guard);
            }
            let result = sound::rpc(&exe, msg);
            if !list {
                return result;
            }
            match result {
                Ok(v) => catalog.extend(
                    v["tools"]
                        .as_array()
                        .context("Invalid Sound catalog")?
                        .iter()
                        .cloned(),
                ),
                Err(e) if !catalog.is_empty() => eprintln!("Sound unavailable: {e}"),
                Err(e) => return Err(e),
            }
        }
    }
    ensure!(list, "Unknown or disabled tool. Check Studio Settings.");
    Ok(json!({"tools":catalog}))
}
fn dispatch(msg: Value) -> Option<Value> {
    let id = &msg["id"];
    let err = |code, message: &str| json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}});
    if msg["jsonrpc"] != "2.0" || !msg["method"].is_string() {
        return Some(err(-32600, "Invalid request"));
    }
    msg.get("id")?;
    let params = &msg["params"];
    let result = match msg["method"].as_str()? {
        "initialize" => {
            let version = params["protocolVersion"]
                .as_str()
                .filter(|v| ["2024-11-05", "2025-03-26", "2025-06-18"].contains(v))
                .unwrap_or("2025-11-25");
            json!({"protocolVersion":version,"serverInfo":{"name":"veenara-studio","version":env!("CARGO_PKG_VERSION")},"capabilities":{"tools":{}},"instructions":"Use film.list_projects then film.open_project before project tools. Sound jobs follow the editor's approval settings. Poll audio.get_job_status or motion.get_job."})
        }
        "ping" => json!({}),
        m @ ("tools/list" | "tools/call") => match tools(m, params) {
            Ok(v) => v,
            Err(e) if m == "tools/call" => {
                json!({"isError":true,"content":[{"type":"text","text":format!("{e:#}")}]})
            }
            Err(e) => return Some(err(-32603, &format!("{e:#}"))),
        },
        _ => return Some(err(-32601, "Unknown method")),
    };
    Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
}
pub fn serve() -> Result<()> {
    let mut input = io::stdin().lock();
    let mut out = io::stdout().lock();
    loop {
        let mut line = Vec::new();
        let n = input
            .by_ref()
            .take(34 * 1024 * 1024 + 1)
            .read_until(b'\n', &mut line)?;
        if n == 0 {
            return Ok(());
        }
        ensure!(n <= 34 * 1024 * 1024, "MCP request too large");
        let reply = match serde_json::from_slice(&line) {
            Ok(msg) => dispatch(msg),
            Err(_) => Some(
                json!({"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}),
            ),
        };
        if let Some(reply) = reply {
            writeln!(out, "{reply}")?;
            out.flush()?;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_project_access_does_not_expose_prompts() {
        let policy: Policy = serde_json::from_value(json!({
            "film":true, "projects":true, "background":false
        })).unwrap();
        assert!(!policy.prompts);
    }
    #[test]
    #[ignore = "packaged Canvas with isolated VEENARA_CANVAS_HOME"]
    fn canvas_adapter_bridge() -> Result<()> {
        let exe = PathBuf::from(std::env::var_os("VEENARA_CANVAS_TEST_EXE").context("Set Canvas test executable")?);
        let home = PathBuf::from(std::env::var_os("VEENARA_CANVAS_HOME").context("Set isolated home")?);
        ensure!(home.starts_with(std::env::temp_dir()) && !home.join("mcp-access.json").exists(), "Use isolated MCP-off profile");
        let call = |name: &str, args: Value| sound::adapter_rpc(&exe, json!({"name":name,"args":args}));
        assert!(call("generate_image", json!({"prompt":"test"})).is_err());
        assert!(call("list_adapters",json!({}))?["items"].is_array());
        let stack = call("get_adapters",json!({"model":"h3"}))?;
        let updated = call("set_adapters",stack.clone())?;
        assert_ne!(updated["rev"],stack["rev"]);
        assert!(call("set_adapters",stack).is_err());
        Ok(())
    }
    #[test]
    fn settings_change_only_sound_access() -> Result<()> {
        let root = tempfile::tempdir()?;
        let path = root.path().join("studio.sqlite");
        assert!(!sound_access(&path, None)?);
        assert!(!path.exists());
        let db = Connection::open(&path)?;
        db.execute_batch("PRAGMA user_version=3;CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);INSERT INTO settings VALUES('workspace','keep');")?;
        assert!(sound_access(&path, Some(true))?);
        assert!(!sound_access(&path, Some(false))?);
        assert_eq!(
            db.query_row(
                "SELECT value FROM settings WHERE key='workspace'",
                [],
                |r| r.get::<_, String>(0)
            )?,
            "keep"
        );
        db.execute_batch("PRAGMA user_version=4")?;
        assert!(sound_access(&path, Some(true)).is_err());
        Ok(())
    }
    #[test]
    fn live_bridge_routes_to_editor_windows() -> Result<()> {
        let args = json!({"project":2});
        assert_eq!(target("open_project", &args)?, "main");
        assert_eq!(target("inspect_project", &args)?, "project-2");
        assert!(target("inspect_project", &json!({"project":"../"})).is_err());
        let dir = tempfile::tempdir()?;
        let path = dir.path().to_owned();
        let client = std::thread::spawn(move || film_call(&path, "inspect_project", &args));
        for _ in 0..100 {
            if let Some(file) = fs::read_dir(dir.path())?
                .flatten()
                .map(|f| f.path())
                .find(|f| f.extension().is_some_and(|s| s == "request"))
            {
                assert!(file
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with("project-2-"));
                let msg: Value = serde_json::from_reader(File::open(&file)?)?;
                assert_eq!(msg["args"]["project"], 2);
                fs::remove_file(&file)?;
                fs::write(file.with_extension("reply"), br#"{"data":{"ok":true}}"#)?;
                assert_eq!(
                    client.join().unwrap()?["content"][0]["text"],
                    r#"{"ok":true}"#
                );
                return Ok(());
            }
            sleep(Duration::from_millis(20));
        }
        bail!("Missing request")
    }
    #[test]
    fn standalone_permissions_are_independent_and_fail_closed() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let access = |mode| standalone_access(dir.path(), "forge", mode);
        assert_eq!(access(None)?, "off");
        standalone_access(dir.path(), "worlds", Some("edit"))?;
        assert_eq!(access(None)?, "off");
        for mode in ["read", "edit", "off"] {
            access(Some(mode))?;
            assert_eq!(access(None)?, mode);
        }
        assert!(access(Some("admin")).is_err());
        fs::write(dir.path().join("forge-mcp-v1.json"), b"true")?;
        assert!(access(None).is_err());
        assert_eq!(standalone_access(dir.path(), "worlds", None)?, "edit");
        Ok(())
    }
    #[test]
    fn motion_permissions_are_independent_and_fail_closed() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let access = |mode| standalone_access(dir.path(), "motion", mode);
        assert_eq!(access(None)?, "off");
        standalone_access(dir.path(), "worlds", Some("edit"))?;
        standalone_access(dir.path(), "forge", Some("read"))?;
        let canvas_before = if std::env::var_os("VEENARA_CANVAS_HOME").is_none() {
            Some(standalone_access(dir.path(), "canvas", Some("read"))?)
        } else {
            None
        };
        assert_eq!(access(None)?, "off");
        for mode in ["read", "edit", "off"] {
            access(Some(mode))?;
            assert_eq!(access(None)?, mode);
        }
        assert!(access(Some("admin")).is_err());
        fs::write(dir.path().join("motion-mcp-v1.json"), b"true")?;
        assert!(access(None).is_err());
        assert_eq!(standalone_access(dir.path(), "worlds", None)?, "edit");
        assert_eq!(standalone_access(dir.path(), "forge", None)?, "read");
        if let Some(before) = canvas_before {
            assert_eq!(standalone_access(dir.path(), "canvas", None)?, before);
        }
        Ok(())
    }
    #[test]
    #[ignore = "isolated stdio harness for scripts/check-canvas.mjs --test-bridge"]
    fn canvas_stdio_bridge() -> Result<()> {
        assert!(std::env::var_os("VEENARA_CANVAS_TEST_EXE").is_some());
        assert!(std::env::var_os("VEENARA_CANVAS_HOME").is_some());
        serve()
    }
    #[test]
    #[ignore = "requires VEENARA_FORGE_TEST_EXE and an isolated read-enabled profile"]
    fn forge_editor_bridge() -> Result<()> {
        let path = PathBuf::from(std::env::var_os("VEENARA_FORGE_TEST_EXE").expect("Forge path"));
        let product = &PRODUCTS[3];
        assert_eq!(product.id, "forge");
        let result = sound::editor_rpc(&path,
            json!({"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}), product)?;
        let tools = result["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 3);
        assert!(tools.iter().all(|tool| tool["name"].as_str().unwrap().starts_with("forge.")));
        let caps = sound::editor_rpc(&path,
            json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"forge.get_capabilities","arguments":{}}}), product)?;
        let data: Value = serde_json::from_str(caps["content"][0]["text"].as_str().unwrap())?;
        assert!(data["runtime"].is_string());
        Ok(())
    }
    #[test]
    fn no_control_methods_or_notification_side_effects() {
        assert!(dispatch(
            json!({"jsonrpc":"2.0","method":"tools/call","params":{"name":"audio.snapshot"}})
        )
        .is_none());
        let denied = dispatch(json!({"jsonrpc":"2.0","id":"x","method":"connections"})).unwrap();
        assert_eq!(denied["error"]["code"], -32601);
    }
}

use super::*;
use std::{
    os::windows::process::CommandExt,
    process::{Command, Stdio},
    time::{Duration, Instant},
};

fn request(exe: &Path, method: &str, args: Value) -> Result<Value> {
    let result = rpc(
        exe,
        json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":format!("audio.{method}"),"arguments":args}}),
    )?;
    let content = result["content"][0]["text"]
        .as_str()
        .context("Invalid response from Sound")?;
    ensure!(result["isError"] != true, "Sound: {content}");
    Ok(serde_json::from_str(content)?)
}

pub(crate) fn rpc(exe: &Path, request: Value) -> Result<Value> {
    editor_rpc(exe, request, &PRODUCTS[1])
}
pub(crate) fn editor_rpc(exe: &Path, request: Value, product: &crate::Product) -> Result<Value> {
    let editor = product.editions[0].0;
    let expected = format!("veenara-{}", product.id);
    // Canvas SAM has its own 300-second deadline including cold model loading.
    let timeout = match (product.id, request["params"]["name"].as_str()) {
        ("canvas", Some("canvas.mask_sam" | "canvas.click_to_edit" | "canvas.board_export" | "canvas.board_generate")) => 320,
        _ => 40,
    };
    ensure!(
        serde_json::to_vec(&request)?.len() < if product.id == "sound" { 262144 } else { 16 * 1024 * 1024 },
        "{editor} request too large"
    );
    let text = exchange(exe, editor, "--mcp", timeout, [
        json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"veenara-studio","version":env!("CARGO_PKG_VERSION")}}}),
        json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
        request,
    ])?;
    parse_replies(&text, product, editor, &expected)
}

pub(crate) fn adapter_rpc(exe: &Path, request: Value) -> Result<Value> {
    ensure!(serde_json::to_vec(&request)?.len() < 128 * 1024, "Adapter request too large");
    let text = exchange(exe, "Canvas", "--adapters", 90, [request])?;
    let response: Value = serde_json::from_str(&text)
        .context("Canvas did not respond. Select an image model and choose Set up to prepare its runtime.")?;
    if let Some(error) = response["error"].as_str() {
        bail!("{error}");
    }
    response.get("result").cloned().context("Invalid Canvas adapter response")
}

fn exchange(exe: &Path, editor: &str, mode: &str, timeout: u64, messages: impl IntoIterator<Item=Value>) -> Result<String> {
    let mut child = Command::new(exe)
        .arg(mode)
        .creation_flags(0x08000000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let mut input = child.stdin.take().unwrap();
    for msg in messages {
        writeln!(input, "{msg}")?;
    }
    drop(input);
    let output = child.stdout.take().unwrap();
    let reader = std::thread::spawn(move || {
        let mut text = String::new();
        output.take(34 * 1024 * 1024).read_to_string(&mut text)?;
        Ok::<_, std::io::Error>(text)
    });
    let start = Instant::now();
    while child.try_wait()?.is_none() {
        if start.elapsed() > Duration::from_secs(timeout) {
            let _ = child.kill();
            let _ = child.wait();
            bail!("{editor} timed out. Inspect the library and queue before retrying.");
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let text = reader
        .join()
        .map_err(|_| anyhow!("{editor} connection failed"))??;
    Ok(text)
}

fn parse_replies(text: &str, product: &crate::Product, editor: &str, expected: &str) -> Result<Value> {
    let replies = text
        .lines()
        .map(serde_json::from_str::<Value>)
        .collect::<serde_json::Result<Vec<_>>>()?;
    ensure!(
        replies.iter().any(|r| {
            let name = &r["result"]["serverInfo"]["name"];
            r["id"] == 1 && (name == expected || (product.id == "sound" && name == "audio-agent-studio"))
        }),
        "{editor} did not complete the MCP handshake."
    );
    let result = &replies
        .iter()
        .find(|r| r["id"] == 2)
        .with_context(|| format!("Missing {editor} response"))?;
    ensure!(
        result.get("result").is_some(),
        "{editor}: {}",
        result["error"]["message"]
    );
    Ok(result["result"].clone())
}

fn binding(id: &str, lib: &Library) -> Result<(&'static str, Value)> {
    let all = catalog();
    let path = |key: &str| {
        all.iter()
            .find(|p| p.id == key)
            .and_then(|p| p.valid_record(lib))
            .with_context(|| format!("Verify {key} in Studio before connecting."))
    };
    let root = path(id)?;
    let file = || root.join(&all.iter().find(|p| p.id == id).unwrap().files[0].name);
    Ok(match id {
        "moss" => ("setup_moss", json!({"path":root})),
        "drama" => (
            "connect_drama",
            json!({"model":file(),"runtime":path("runtime")?}),
        ),
        "translation" => ("setup_translation", json!({"folder":root})),
        "tools" => (
            "setup_tools",
            json!({"folder":root,"runtime":path("runtime")?}),
        ),
        "seed" => (
            "setup_seed",
            json!({"model":file(),"runtime":path("runtime")?}),
        ),
        "alignment" | "whisper" => {
            let base = path("whisper")?;
            let advanced = path("alignment").is_ok_and(|d| d == base);
            ensure!(
                id != "alignment" || advanced,
                "Whisper and alignment must be in the same folder."
            );
            let mut args = json!({"folder":base});
            if advanced {
                args["runtime"] = json!(path("runtime")?);
            }
            ("setup_asr", args)
        }
        _ => bail!("Select a model package."),
    })
}

#[tauri::command]
pub async fn connect_sound(app: tauri::AppHandle, id: String) -> Result<String, String> {
    blocking(move || {
        let _guard = manage::launch_guard(&app).map_err(|e| anyhow!(e))?;
        let (method, args) = binding(&id, &Library::load(&home()?)?)?;
        let sound = PRODUCTS
            .iter()
            .find(|p| p.id == "sound")
            .unwrap()
            .installed()
            .context("Install Veenara Sound first.")?;
        crate::mcp::prepare_sound(&sound.path)?;
        let jobs = request(&sound.path, "list_jobs", json!({}))?;
        ensure!(
            !jobs
                .as_array()
                .context("Cannot inspect Sound jobs")?
                .iter()
                .any(|j| matches!(
                    j["status"].as_str(),
                    Some("running" | "pending" | "canceling")
                )),
            "Another Sound job is active. Finish it in Sound first."
        );
        let job = request(&sound.path, method, args)?["job"]
            .as_u64()
            .context("Missing Sound job number")?;
        Ok(format!(
            "Sent Sound job #{job}. Open Sound → Agent to review or check completion."
        ))
    })
    .await
}

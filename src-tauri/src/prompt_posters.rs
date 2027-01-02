//! Studio-only poster thumbnail downloader for imported prompt packs.
//! Canvas and Motion stay offline and read cached files via `prompts::run` (`thumbs`).
use crate::prompts;
use reqwest::{blocking::Client, redirect::Policy, Url};
use serde::Serialize;
use serde_json::json;
use std::{
    collections::HashSet,
    io::Read,
    net::IpAddr,
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::Emitter;

const MAX_BYTES: usize = 2 * 1024 * 1024;
const WORKER_COUNT: usize = 6;
const MAX_REDIRECTS: usize = 5;

static CANCEL: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Debug, Serialize)]
pub struct Progress {
    pub done: usize,
    pub total: usize,
    pub cached: usize,
    pub failed: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct Summary {
    pub total: usize,
    pub cached: usize,
    pub failed: usize,
    pub canceled: bool,
}

#[tauri::command]
pub fn prompt_cancel_posters() {
    CANCEL.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub async fn prompt_download_posters(
    app: tauri::AppHandle,
    ids: Option<Vec<String>>,
) -> Result<Summary, String> {
    CANCEL.store(false, Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || {
        cache_posters(ids, &CANCEL, |progress| {
            let _ = app.emit("prompt-posters-progress", &progress);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn is_disallowed_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_documentation()
                || v4.is_unspecified()
                || v4.is_multicast()
                || (v4.octets()[0] == 100 && (64..=127).contains(&v4.octets()[1]))
        }
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_disallowed_ip(IpAddr::V4(mapped));
            }
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || v6.is_unique_local()
                || v6.is_unicast_link_local()
        }
    }
}

fn validate_poster_url(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw.trim()).map_err(|e| format!("Invalid URL: {e}"))?;
    if url.scheme() != "https" {
        return Err("Only HTTPS preview URLs are allowed.".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Preview URLs must not include credentials.".into());
    }
    let host = url.host_str().ok_or("Missing URL host.")?.to_ascii_lowercase();
    if host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
    {
        return Err("Local preview hosts are not allowed.".into());
    }
    if let Ok(ip) = host.trim_matches(|c| c == '[' || c == ']').parse::<IpAddr>() {
        if is_disallowed_ip(ip) {
            return Err("Private or loopback preview IPs are not allowed.".into());
        }
    }
    Ok(url)
}

fn detect_extension(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else if bytes.len() >= 3 && bytes[0..3] == [0xFF, 0xD8, 0xFF] {
        Some("jpg")
    } else if bytes.len() >= 8 && bytes[0..8] == [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A] {
        Some("png")
    } else {
        None
    }
}

fn thumb_key_for(id: &str, ext: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in id.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    let mut slug = String::with_capacity(id.len().min(64));
    for ch in id.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            slug.push(ch);
        } else {
            slug.push('_');
        }
        if slug.len() >= 64 {
            break;
        }
    }
    let slug = slug.trim_matches(|c: char| !c.is_ascii_alphanumeric());
    let prefix = if slug.is_empty() { "preset" } else { slug };
    format!("{prefix}_{hash:016x}.{ext}")
}

fn build_client() -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(Policy::custom(|attempt| {
            if attempt.previous().len() >= MAX_REDIRECTS {
                return attempt.error("Too many redirects");
            }
            if let Err(err) = validate_poster_url(attempt.url().as_str()) {
                return attempt.error(err);
            }
            attempt.follow()
        }))
        .user_agent("Veenara-Studio-Poster-Cache/1.0")
        .build()
        .map_err(|e| e.to_string())
}

fn download_one(client: &Client, url: &str) -> Result<Vec<u8>, String> {
    let parsed = validate_poster_url(url)?;
    let resp = client.get(parsed).send().map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    if let Some(len) = resp.content_length() {
        if len > MAX_BYTES as u64 {
            return Err("Preview image exceeds 2 MiB limit.".into());
        }
    }
    let mut buf = Vec::new();
    resp.take((MAX_BYTES + 1) as u64)
        .read_to_end(&mut buf)
        .map_err(|e| e.to_string())?;
    if buf.len() > MAX_BYTES {
        return Err("Preview image exceeds 2 MiB limit.".into());
    }
    if detect_extension(&buf).is_none() {
        return Err("Downloaded file is not a valid WebP, JPEG or PNG image.".into());
    }
    Ok(buf)
}

fn write_atomic(dir: &Path, key: &str, bytes: &[u8]) -> Result<(), String> {
    if !prompts::valid_thumb_key(key) {
        return Err("Invalid thumbnail filename.".into());
    }
    let target = dir.join(key);
    let mut tmp = tempfile::Builder::new()
        .prefix("poster-")
        .suffix(".tmp")
        .tempfile_in(dir)
        .map_err(|e| e.to_string())?;
    std::io::Write::write_all(&mut tmp, bytes).map_err(|e| e.to_string())?;
    tmp.persist(&target).map_err(|e| e.error.to_string())?;
    Ok(())
}

fn attach_thumb_key(id: &str, key: &str) -> Result<(), String> {
    for attempt in 0..2 {
        let rows = prompts::run(json!({"action":"list","kind":"preset"}))?;
        let Some(mut item) = rows
            .as_array()
            .and_then(|arr| arr.iter().find(|r| r["id"] == id))
            .cloned()
        else {
            return Err("Preset no longer exists.".into());
        };
        if item["builtin"] == true {
            return Ok(());
        }
        item["thumbKey"] = json!(key);
        match prompts::run(json!({"action":"save","item":item})) {
            Ok(_) => return Ok(()),
            Err(err) if attempt == 0 && err.contains("Revision conflict") => continue,
            Err(err) => return Err(err),
        }
    }
    Ok(())
}

pub fn cache_posters(
    ids: Option<Vec<String>>,
    cancel: &AtomicBool,
    on_progress: impl Fn(Progress) + Sync,
) -> Result<Summary, String> {
    let dir = prompts::thumbs_dir()?;
    let filter: Option<HashSet<String>> = ids.map(|list| list.into_iter().collect());
    let rows = prompts::run(json!({"action":"list","kind":"preset"}))?;
    let mut queue = Vec::<(String, String)>::new();
    for row in rows.as_array().ok_or("Invalid preset list")? {
        if row["builtin"] == true || row["archived"] == true {
            continue;
        }
        let Some(id) = row["id"].as_str() else {
            continue;
        };
        if let Some(set) = &filter {
            if !set.contains(id) {
                continue;
            }
        }
        if let Some(key) = row["thumbKey"].as_str().filter(|k| prompts::valid_thumb_key(k)) {
            if dir.join(key).is_file() {
                continue;
            }
        }
        let Some(url) = row["sourceInfo"]["poster"].as_str() else {
            continue;
        };
        if validate_poster_url(url).is_ok() {
            queue.push((id.to_owned(), url.to_owned()));
        }
    }
    let total = queue.len();
    on_progress(Progress {
        done: 0,
        total,
        cached: 0,
        failed: 0,
    });
    if total == 0 {
        return Ok(Summary {
            total: 0,
            cached: 0,
            failed: 0,
            canceled: false,
        });
    }
    let client = build_client()?;
    let next = AtomicUsize::new(0);
    let done = AtomicUsize::new(0);
    let cached = AtomicUsize::new(0);
    let failed = AtomicUsize::new(0);
    let save_lock = Mutex::new(());
    let workers = WORKER_COUNT.min(total);

    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| loop {
                if cancel.load(Ordering::Relaxed) {
                    break;
                }
                let index = next.fetch_add(1, Ordering::Relaxed);
                let Some((id, url)) = queue.get(index) else {
                    break;
                };
                let ok = match download_one(&client, url) {
                    Ok(bytes) => match detect_extension(&bytes) {
                        Some(ext) => {
                            let key = thumb_key_for(id, ext);
                            write_atomic(&dir, &key, &bytes).and_then(|_| {
                                let _guard = save_lock.lock().unwrap_or_else(|e| e.into_inner());
                                attach_thumb_key(id, &key)
                            })
                        }
                        None => Err("Unsupported image format.".into()),
                    },
                    Err(e) => Err(e),
                };
                if ok.is_ok() {
                    cached.fetch_add(1, Ordering::Relaxed);
                } else {
                    failed.fetch_add(1, Ordering::Relaxed);
                }
                let d = done.fetch_add(1, Ordering::Relaxed) + 1;
                if d == total || d % 4 == 0 {
                    on_progress(Progress {
                        done: d,
                        total,
                        cached: cached.load(Ordering::Relaxed),
                        failed: failed.load(Ordering::Relaxed),
                    });
                }
            });
        }
    });

    Ok(Summary {
        total,
        cached: cached.load(Ordering::Relaxed),
        failed: failed.load(Ordering::Relaxed),
        canceled: cancel.load(Ordering::Relaxed),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_urls_magic_bytes_and_safe_keys() {
        assert!(validate_poster_url("https://topview-frontend.topviewai.app/a.webp").is_ok());
        assert!(validate_poster_url("http://topview-frontend.topviewai.app/a.webp").is_err());
        assert!(validate_poster_url("https://user:pass@example.com/a.webp").is_err());
        assert!(validate_poster_url("https://localhost/a.webp").is_err());
        assert!(validate_poster_url("https://127.0.0.1/a.webp").is_err());
        assert!(validate_poster_url("https://192.168.1.5/a.webp").is_err());
        assert!(validate_poster_url("https://[::1]/a.webp").is_err());
        assert!(validate_poster_url("https://169.254.169.254/latest").is_err());

        assert_eq!(detect_extension(b"RIFF\x01\x02\x03\x04WEBPdata"), Some("webp"));
        assert_eq!(detect_extension(b"\xFF\xD8\xFF\xE0jpg"), Some("jpg"));
        assert_eq!(detect_extension(b"\x89PNG\r\n\x1a\npng"), Some("png"));
        assert_eq!(detect_extension(b"<svg></svg>"), None);

        let key = thumb_key_for("topview:angle_a01", "webp");
        assert!(key.starts_with("topview_angle_a01_"));
        assert!(prompts::valid_thumb_key(&key));
        let trav = thumb_key_for("../etc/passwd", "png");
        assert!(prompts::valid_thumb_key(&trav));
    }
}

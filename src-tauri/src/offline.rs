use crate::{engine::Ticket, library, local, manage, models, queue, releases, Product, PRODUCTS};
use anyhow::{anyhow, ensure, Context, Result};
use semver::Version;
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
};
use tauri::ipc::Channel;

type Report<'a> = dyn Fn(&str, u64, u64) + 'a;
pub(crate) fn minimum(p: &Product) -> Option<Version> {
    match p.id {
        "film" => Some(Version::new(0, 96, 1)),
        "sound" => Some(Version::new(0, 16, 1)),
        "worlds" => Some(Version::new(1, 0, 0)),
        "forge" => Some(Version::new(0, 1, 0)),
        "canvas" => Some(Version::new(1, 0, 0)),
        "motion" => Some(Version::new(0, 1, 1)),
        _ => unreachable!(),
    }
}

fn folder(path: &Path) -> Result<()> {
    ensure!(
        path.is_absolute()
            && matches!(path.components().next(),Some(std::path::Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_)))
            && path.is_dir()
            && path.ancestors().all(local::plain),
        "Choose a local folder without links or junctions."
    );
    Ok(())
}

// Discover only signed, queue-compatible packages. Do not copy arbitrary kit
// contents or trust the installer name until the publisher signature passes.
fn package(source: &Path, p: &Product) -> Result<(Version, releases::Package)> {
    let mut found = None;
    for entry in fs::read_dir(source)? {
        let path = entry?.path();
        if !path
            .file_name()
            .is_some_and(|s| s.to_string_lossy().ends_with("-Windows-x64.exe.json"))
            || !local::plain(&path)
            || !path.is_file()
            || path.metadata()?.len() > 8192
        {
            continue;
        }
        let Ok(pkg) =
            serde_json::from_reader::<_, releases::Package>(File::open(&path)?.take(8192))
        else {
            continue;
        };
        let Ok(v) = pkg.validate(p) else { continue };
        if minimum(p).is_none_or(|min| v >= min)
            && path == source.join(format!("{}.json", pkg.file))
            && found.as_ref().is_none_or(|(prior, _)| v > *prior)
        {
            found = Some((v, pkg))
        }
    }
    found.with_context(|| {
        format!(
            "Missing valid signed manifest for {}{}. Select the extracted kit folder.",
            p.editions[0].0,
            minimum(p).map_or_else(String::new, |min| format!(" {min} or later"))
        )
    })
}

fn import(source: &Path, cache: &Path, report: &Report) -> Result<Vec<String>> {
    folder(source)?;
    folder(cache)?;
    let stage = tempfile::tempdir_in(cache)?;
    let mut pending = vec![];
    let mut messages = vec![];
    for product in &PRODUCTS {
        // Older kits omit mirrored editors. Partial pairs still fail.
        let prefix = format!("{}-", product.editions[0].0.replace(' ', "-"));
        if product.mirrored()
            && !fs::read_dir(source)?.any(|e| {
                e.is_ok_and(|f| {
                    f.file_name()
                        .to_string_lossy()
                        .starts_with(&prefix)
                })
            })
        {
            messages.push(format!("Legacy kit: {} not included.", product.editions[0].0));
            continue;
        }
        let (version, pkg) = package(source, product)?;
        let title = format!("{} v{version}", product.editions[0].0);
        let path = source.join(&pkg.file);
        ensure!(
            local::plain(&path) && path.is_file() && path.metadata()?.len() == pkg.size,
            "Missing or incomplete installer: {}",
            pkg.file
        );
        report(&format!("Checking {title}"), 0, 0);
        let mut input = pkg.verified(source).map_err(|e| anyhow!("{title}: {e}"))?;
        let reused = local::plain(&cache.join(&pkg.file)) && pkg.verified(cache).is_ok();
        if !reused {
            use std::io::Seek;
            input.rewind()?;
            let mut output = File::create_new(stage.path().join(&pkg.file))?;
            let mut buf = vec![0; 1024 * 1024];
            let mut done = 0;
            loop {
                let n = input.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                output.write_all(&buf[..n])?;
                done += n as u64;
                report(&format!("Caching {title}"), done, pkg.size);
            }
            output.sync_all()?;
            drop(output);
            report(&format!("Verifying {title}"), 0, 0);
            pkg.verified(stage.path()).map_err(anyhow::Error::msg)?;
        }
        let mut manifest = tempfile::NamedTempFile::new_in(cache)?;
        serde_json::to_writer(&mut manifest, &pkg)?;
        manifest.as_file().sync_all()?;
        messages.push(format!(
            "{title} · {}",
            if reused {
                "verified existing installer"
            } else {
                "verified and cached"
            }
        ));
        pending.push((pkg, manifest, reused));
    }
    // Validate the entire kit before publishing anything. A retry after an
    // interrupted publish reuses each already verified installer.
    for (pkg, manifest, reused) in pending {
        if !reused {
            fs::rename(stage.path().join(&pkg.file), cache.join(&pkg.file))?;
        }
        manifest.persist(cache.join(format!("{}.json", pkg.file)))?;
    }
    Ok(messages)
}

fn check_editor(p: &Product, cache: &Path, report: &Report) -> Result<String> {
    let min = minimum(p);
    // Motion uses ComfyUI's own queue, so its installer floor isn't a scheduling check.
    let scheduling_min = min.as_ref().filter(|_| p.id != "motion");
    let installed = match (p.installed(), scheduling_min) {
        (None, _) => "not installed".into(),
        (Some(app), None) => {
            app.version.map_or_else(|| "installed".into(), |v| format!("v{v} installed"))
        }
        (Some(app), Some(min)) => match app
            .version
            .as_deref()
            .and_then(|v| releases::stable(v).ok())
        {
            Some(v) if &v >= min && app.name == p.editions[0].0 => {
                format!("v{v} supports shared scheduling")
            }
            _ => format!("install v{min} or later for shared scheduling"),
        },
    };
    let catalog = releases::catalog(p, cache).map_err(anyhow::Error::msg)?;
    let package = catalog
        .iter()
        .rev()
        .find(|(v, pkg)| min.as_ref().is_none_or(|floor| *v >= floor) && pkg.cached(cache));
    let setup = if let Some((version, pkg)) = package {
        report(&format!("Checking {}", pkg.file), 0, 0);
        if local::plain(&cache.join(&pkg.file)) && pkg.verified(cache).is_ok() {
            format!("v{version} installer verified")
        } else {
            "installer damaged; import the kit again".into()
        }
    } else if p.id == "forge" && catalog.is_empty() {
        "no signed installer discovered".into()
    } else {
        "no compatible offline installer; import the kit".into()
    };
    Ok(format!("{installed} · {setup}"))
}

fn inspect(base: &Path, cache: &Path, report: &Report) -> Vec<String> {
    let mut lines = vec![];
    let mut line = |title: &str, r: Result<String>| {
        lines.push(format!(
            "{title}: {}",
            r.unwrap_or_else(|e| format!("{e:#}"))
        ))
    };
    for p in &PRODUCTS {
        line(p.editions[0].0, check_editor(p, cache, report));
    }
    report("Checking library index", 0, 0);
    line("Library", library::offline_summary(base));
    report("Checking local model records", 0, 0);
    line("AI models",models::inventory(base).map(|data|{
        let packages=data["packages"].as_array().unwrap();
        format!("{} of {} packages present · {} with current verification records. Use AI models → Verify offline for full checks.",
            packages.iter().filter(|p|p["found"]==true).count(),packages.len(),packages.iter().filter(|p|p["verified"]==true).count())
    }));
    line(
        "Engine queue",
        queue::update(&base.join("Engines"), "list", "*", None).map(|v| {
            let holds = v["holds"].as_array().unwrap();
            if holds.is_empty() {
                "available · one heavy task at a time".into()
            } else {
                format!(
                    "Paused: {}",
                    holds
                        .iter()
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join(", ")
                )
            }
        }),
    );
    lines
}

fn run(base: &Path, source: Option<&Path>, report: &Report) -> Result<Vec<String>> {
    let cache = base.join("installers");
    fs::create_dir_all(&cache)?;
    folder(&cache)?;
    let _lock = manage::lock(&cache).map_err(anyhow::Error::msg)?;
    let mut ticket = Ticket::at(
        base.join("Engines"),
        env!("CARGO_PKG_NAME"),
        "Offline setup",
    )
    .map_err(anyhow::Error::msg)?;
    if !ticket.claim().map_err(anyhow::Error::msg)? {
        ticket.finish("cancelled").map_err(anyhow::Error::msg)?;
        anyhow::bail!("Engine queue busy or paused. Retry when Offline setup can run.")
    }
    let result = match source {
        Some(path) => import(path, &cache, report),
        None => Ok(inspect(base, &cache, report)),
    };
    ticket
        .finish(if result.is_ok() {
            "completed"
        } else {
            "failed"
        })
        .map_err(anyhow::Error::msg)?;
    result
}

pub(crate) fn cli() -> Result<()> {
    let dir = PathBuf::from(
        std::env::args_os()
            .nth(2)
            .context("Provide an absolute kit directory")?,
    );
    for line in run(&local::home()?, Some(&dir), &|_, _, _| {})? {
        println!("{line}")
    }
    Ok(())
}
#[tauri::command]
pub async fn offline_setup(
    import_kit: bool,
    progress: Channel<Value>,
) -> Result<Vec<String>, String> {
    local::blocking(move || {
        let source = if import_kit {
            let Some(dir) = rfd::FileDialog::new()
                .set_title("Select the extracted Veenara offline kit")
                .pick_folder()
            else {
                return Ok(vec![]);
            };
            Some(dir)
        } else {
            None
        };
        run(
            &local::home()?,
            source.as_deref(),
            &|stage, bytes, total| {
                let _ = progress.send(json!({"stage":stage,"bytes":bytes,"total":total}));
            },
        )
    })
    .await
}

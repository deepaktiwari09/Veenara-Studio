use super::*;
use ring::digest;
use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
use std::time::{Duration, Instant};

type Report<'a> = dyn Fn(&str, &str, u64, u64) + 'a;

pub(super) fn partial(path: &Path) -> PathBuf {
    let mut s = path.as_os_str().to_owned();
    s.push(".part");
    s.into()
}
fn active() -> Result<()> {
    ensure!(
        !PAUSED.load(Ordering::Relaxed),
        "Paused. Select Set up again to resume."
    );
    Ok(())
}

fn verify(path: &Path, a: &Asset, report: &Report) -> Result<File> {
    ensure!(plain(path), "Missing or linked file: {}", path.display());
    let mut f = File::options().read(true).share_mode(1).open(path)?;
    ensure!(f.metadata()?.len() == a.size, "Unexpected size: {}", a.name);
    let mut hash = digest::Context::new(&digest::SHA256);
    let mut buf = vec![0; 1024 * 1024];
    let mut done = 0;
    let mut tick = Instant::now();
    report("Verifying", &a.name, 0, a.size);
    loop {
        active()?;
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
        done += n as u64;
        if tick.elapsed() > Duration::from_millis(180) {
            report("Verifying", &a.name, done, a.size);
            tick = Instant::now();
        }
    }
    let hex: String = hash
        .finish()
        .as_ref()
        .iter()
        .map(|v| format!("{v:02x}"))
        .collect();
    ensure!(
        hex.eq_ignore_ascii_case(&a.hash),
        "SHA-256 mismatch: {}",
        a.name
    );
    Ok(f)
}

fn check_range(status: u16, range: Option<&str>, offset: u64, size: u64) -> Result<()> {
    if status == 200 && offset == 0 {
        return Ok(());
    }
    ensure!(
        status == 206 && range == Some(format!("bytes {offset}-{}/{size}", size - 1).as_str()),
        "Server did not return the requested byte range. No data appended."
    );
    Ok(())
}

fn fetch(a: &Asset, path: &Path, budget: &mut u64, report: &Report) -> Result<()> {
    let part = partial(path);
    if part.try_exists()? {
        ensure!(plain(&part) && part.is_file(), "Invalid partial file");
    }
    let offset = length(&part);
    ensure!(
        offset <= a.size,
        "Oversized partial file: {}",
        part.display()
    );
    if offset < a.size {
        ensure!(
            *budget >= a.size - offset,
            "Review the updated download size before continuing."
        );
        *budget -= a.size - offset;
        report("Downloading", &a.name, offset, a.size);
        let client = reqwest::blocking::Client::builder()
            .https_only(true)
            .user_agent(concat!("Veenara-Studio/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(6 * 3600))
            .build()?;
        let mut request = client.get(&a.url);
        if offset > 0 {
            request = request.header("Range", format!("bytes={offset}-"));
        }
        let mut response = request
            .send()
            .and_then(|r| r.error_for_status())
            .map_err(|e| e.without_url())?;
        check_range(
            response.status().as_u16(),
            response
                .headers()
                .get("content-range")
                .and_then(|v| v.to_str().ok()),
            offset,
            a.size,
        )?;
        let mut out = File::options()
            .create(true)
            .append(true)
            .share_mode(0)
            .open(&part)?;
        let mut info =
            windows_sys::Win32::Storage::FileSystem::BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: the exclusive file handle is live and info is a valid output buffer.
        let ok = unsafe {
            windows_sys::Win32::Storage::FileSystem::GetFileInformationByHandle(
                out.as_raw_handle(),
                &mut info,
            )
        };
        ensure!(
            ok != 0 && info.nNumberOfLinks == 1,
            "Refusing to append to a linked file"
        );
        ensure!(out.metadata()?.len() == offset, "Partial download changed");
        let mut buf = vec![0; 256 * 1024];
        let mut done = offset;
        let mut tick = Instant::now();
        loop {
            active()?;
            let n = response.read(&mut buf)?;
            if n == 0 {
                break;
            }
            done += n as u64;
            ensure!(done <= a.size, "Unexpected response size");
            out.write_all(&buf[..n])?;
            if tick.elapsed() > Duration::from_millis(180) {
                report("Downloading", &a.name, done, a.size);
                tick = Instant::now();
            }
        }
        out.sync_all()?;
        ensure!(done == a.size, "Download interrupted. Resume to finish.");
    }
    if let Err(e) = verify(&part, a, report) {
        if !PAUSED.load(Ordering::Relaxed) {
            fs::remove_file(&part)?;
        }
        return Err(e);
    }
    fs::rename(part, path)?;
    Ok(())
}

fn unpack(p: &Package, folder: &Path, a: &Asset, mut file: File, report: &Report) -> Result<()> {
    use std::io::Seek;
    file.rewind()?;
    let mut zip = zip::ZipArchive::new(file)?;
    if p.binaries.is_empty() {
        // Sound extracts these verified archives on demand into isolated directories.
        let required: &[&str] = if p.id == "whisper" {
            &["Release/whisper-cli.exe", "Release/whisper.dll"]
        } else {
            &["llama-completion.exe"]
        };
        for name in required {
            ensure!(zip.by_name(name)?.size() > 0, "Incomplete {}", a.name);
        }
        return Ok(());
    }
    let runtime = p.runtime(folder);
    fs::create_dir_all(&runtime)?;
    ensure!(plain(&runtime), "Invalid runtime folder");
    for entry in &p.binaries {
        active()?;
        let mut src = zip.by_name(&entry.name)?;
        ensure!(src.size() == entry.size, "Unexpected runtime file size");
        let mut temp = tempfile::NamedTempFile::new_in(&runtime)?;
        std::io::copy(&mut src, &mut temp)?;
        temp.flush()?;
        let path = temp.into_temp_path();
        verify(&path, entry, report)?;
        path.persist(runtime.join(&entry.name))?;
    }
    Ok(())
}

// Sound requires the optional alignment assets beside Whisper. Never write into a discovered source.
pub(super) fn assemble(p: &Package, source: &Path, dest: &Path, report: &Report) -> Result<()> {
    fs::create_dir_all(dest)?;
    ensure!(plain(dest), "Invalid transcription destination");
    for a in &p.files {
        active()?;
        let target = dest.join(&a.name);
        if target.try_exists()? {
            continue;
        }
        let mut temp = tempfile::NamedTempFile::new_in(dest)?;
        report("Copying locally", &a.name, 0, a.size);
        std::io::copy(
            &mut File::open(source.join(&a.name))?.take(a.size),
            &mut temp,
        )?;
        let path = temp.into_temp_path();
        verify(&path, a, report)?;
        path.persist_noclobber(target)?;
    }
    Ok(())
}

pub(super) fn prepare(
    p: &Package,
    folder: &Path,
    install: bool,
    budget: &mut u64,
    report: &Report,
) -> Result<()> {
    if install {
        fs::create_dir_all(folder)?;
    }
    ensure!(
        plain(folder) && folder.is_dir(),
        "Package not found. Select Set up to install."
    );
    let assets = p.assets(folder);
    for (a, path) in assets {
        active()?;
        if !path.try_exists()? {
            ensure!(install, "Missing {}. Select Set up.", a.name);
            fetch(a, &path, budget, report).with_context(|| a.name.clone())?;
        }
        let file = verify(&path, a, report)?;
        if a.name.ends_with(".zip") {
            ensure!(p.binaries.is_empty() || install, "Runtime needs setup.");
            unpack(p, folder, a, file, report)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn offline_registration_and_corrupt_partial() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut p = order(&["whisper".into()])?.remove(0);
        p.files = vec![Asset {
            name: "fixture.bin".into(),
            size: 3,
            hash: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".into(),
            url: String::new(),
        }];
        let folder = dir.path().join("external");
        fs::create_dir(&folder)?;
        let target = folder.join("fixture.bin");
        let report = |_: &str, _: &str, _: u64, _: u64| {};
        fs::write(partial(&target), "bad")?;
        assert!(prepare(&p, &folder, true, &mut 0, &report).is_err());
        assert!(!target.exists());
        fs::write(partial(&target), "abc")?;
        prepare(&p, &folder, true, &mut 0, &report)?;
        let dest = dir.path().join("transcription");
        assemble(&p, &folder, &dest, &report)?;
        prepare(&p, &dest, false, &mut 0, &report)?;
        let mut lib = Library::default();
        lib.verified.insert(
            p.id.clone(),
            Record {
                folder: dest.clone(),
                stamps: p.stamps(&dest).unwrap(),
            },
        );
        lib.save(dir.path())?;
        let saved = Library::load(dir.path())?;
        assert_eq!(p.valid_record(&saved), Some(dest.clone()));
        fs::remove_file(dest.join("fixture.bin"))?;
        assert!(p.valid_record(&saved).is_none());
        assert_eq!(fs::read(target)?, b"abc");
        Ok(())
    }
    #[test]
    #[ignore = "downloads only pinned Windows runtime archives to temporary storage"]
    fn archives() -> Result<()> {
        let dir = tempfile::tempdir()?;
        for mut p in catalog()
            .into_iter()
            .filter(|p| matches!(p.id.as_str(), "whisper" | "translation" | "moss"))
        {
            p.files.retain(|a| a.name.ends_with(".zip"));
            let folder = dir.path().join(p.subdir());
            prepare(&p, &folder, true, &mut 32_000_000, &|_, _, _, _| {})?;
            prepare(&p, &folder, false, &mut 0, &|_, _, _, _| {})?;
        }
        Ok(())
    }
    #[test]
    fn reject_wrong_or_ignored_resume_offsets() {
        assert!(check_range(206, Some("bytes 2-4/5"), 2, 5).is_ok());
        assert!(check_range(200, None, 2, 5).is_err());
        assert!(check_range(206, Some("bytes 0-4/5"), 2, 5).is_err());
        assert!(check_range(206, Some("bytes 2-4/9"), 2, 5).is_err());
    }
    #[test]
    #[ignore = "read-only verification of installed weights and portable runtime"]
    fn local_models() -> Result<()> {
        let base = home()?;
        let lib = Library::load(&base)?;
        for p in order(&["drama".into(), "moss".into()])? {
            let folder = p.locate(&base, &lib);
            prepare(&p, &folder, false, &mut 0, &|_, _, _, _| {})?;
            println!("Verified {}", folder.display());
        }
        println!("{}", hardware(&base)?);
        Ok(())
    }
    #[test]
    #[ignore = "downloads small runtime and cleanup packages into temporary directories"]
    fn runtime_install() -> Result<()> {
        let temp = tempfile::tempdir()?;
        for p in order(&["tools".into()])? {
            let folder = temp.path().join(p.subdir());
            prepare(&p, &folder, true, &mut 180_000_000, &|_, _, _, _| {})?;
            prepare(&p, &folder, false, &mut 0, &|_, _, _, _| {})?;
            assert!(p.stamps(&folder).is_some());
        }
        Ok(())
    }
}

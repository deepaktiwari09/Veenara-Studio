use crate::Product;
pub mod studio;
use reqwest::blocking::{Client, Response};
use ring::{digest, signature};
use semver::Version;
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    os::windows::fs::OpenOptionsExt,
    path::Path,
    time::Duration,
};

pub type Result<T> = std::result::Result<T, String>;
const OWNER: &str = "deepaktiwari09";
const LIMIT: u64 = 1024 * 1024 * 1024;

#[derive(Deserialize, Serialize, Clone, Debug)]
pub struct Package {
    pub file: String,
    pub size: u64,
    sha256: String,
    signature: Vec<u8>,
}

fn repo(p: &Product) -> String {
    p.editions[0].0.replace(' ', "-")
}

fn source(p: &Product) -> String {
    if p.mirrored() {
        "Veenara-Studio".into()
    } else {
        repo(p)
    }
}

pub fn stable(text: &str) -> Result<Version> {
    let v = Version::parse(text).map_err(|_| "Invalid version")?;
    if !v.pre.is_empty() || !v.build.is_empty() {
        return Err("Only stable releases are supported".into());
    }
    Ok(v)
}

impl Package {
    pub fn validate(&self, p: &Product) -> Result<Version> {
        let version = self
            .file
            .strip_prefix(&format!("{}-", repo(p)))
            .and_then(|s| s.strip_suffix("-Windows-x64.exe"))
            .ok_or("Unexpected installer name")?;
        let v = stable(version)?;
        if !(1..=LIMIT).contains(&self.size) || self.sha256.len() != 64 {
            return Err("Invalid installer metadata".into());
        }
        let text = format!(
            "veenara-v1\n{}\n{}\n{}\n",
            self.file, self.size, self.sha256
        );
        signature::UnparsedPublicKey::new(
            &signature::ECDSA_P256_SHA256_FIXED,
            include_bytes!("../releases/publisher.bin"),
        )
        .verify(text.as_bytes(), &self.signature)
        .map_err(|_| "Invalid publisher signature")?;
        Ok(v)
    }

    pub fn cached(&self, dir: &Path) -> bool {
        fs::metadata(dir.join(&self.file)).is_ok_and(|m| m.is_file() && m.len() == self.size)
    }

    // Keep this handle alive through process creation: disallow writes and deletes.
    pub fn verified(&self, dir: &Path) -> Result<File> {
        let mut file = OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(dir.join(&self.file))
            .map_err(io)?;
        verify(&mut file, self.size, &self.sha256)?;
        Ok(file)
    }

    pub fn prepare(&self, p: &Product, dir: &Path, report: impl Fn(&str, u64)) -> Result<File> {
        let version = self.validate(p)?;
        report("Verifying cache", 0);
        if let Ok(handle) = self.verified(dir) {
            return Ok(handle);
        }
        let route = match p.id {
            "worlds" if version == Version::new(1, 0, 0) => "download/v1.4.0".into(),
            "forge" if version == Version::new(0, 1, 0) => "download/v1.5.0".into(),
            "canvas" if version == Version::new(1, 0, 0) => "download/v1.6.0".into(),
            "canvas" if version == Version::new(1, 1, 0) => "download/v1.6.1".into(),
            "canvas" if version == Version::new(1, 2, 0) => "download/v1.7.0".into(),
            "canvas" if version == Version::new(1, 2, 1) => "download/v1.7.1".into(),
            "canvas" if version == Version::new(1, 3, 0) => "download/v1.7.2".into(),
            "canvas" if version == Version::new(1, 4, 0) => "download/v1.7.3".into(),
            "canvas" if version == Version::new(1, 5, 0) => "download/v1.9.2".into(),
            "canvas" if version == Version::new(1, 5, 1) => "download/v1.9.4".into(),
            "motion" if version == Version::new(0, 1, 1) => "download/v1.7.4".into(),
            "motion" if version == Version::new(0, 2, 0) => "download/v1.8.0".into(),
            "motion" if version == Version::new(0, 2, 1) => "download/v1.8.1".into(),
            "motion" if version == Version::new(0, 3, 0) => "download/v1.8.2".into(),
            "motion" if version == Version::new(0, 4, 0) => "download/v1.9.0".into(),
            "motion" if version == Version::new(0, 5, 0) => "download/v1.9.1".into(),
            "motion" if version == Version::new(0, 6, 0) => "download/v1.9.2".into(),
            "motion" if version == Version::new(0, 6, 1) => "download/v1.9.3".into(),
            "motion" if version == Version::new(0, 6, 2) => "download/v1.9.5".into(),
            "canvas" if version == Version::new(1, 6, 0) => "download/v1.10.0".into(),
            "motion" if version == Version::new(0, 7, 0) => "download/v1.10.0".into(),
            "canvas" if version == Version::new(1, 6, 1) => "download/v1.10.2".into(),
            "motion" if version == Version::new(0, 7, 1) => "download/v1.10.2".into(),
            "canvas" if version == Version::new(1, 6, 2) => "download/v1.10.3".into(),
            "motion" if version == Version::new(0, 7, 2) => "download/v1.10.3".into(),
            "canvas" if version == Version::new(1, 6, 3) => "download/v1.10.4".into(),
            "canvas" if version == Version::new(1, 7, 0) => "download/v1.11.0".into(),
            "motion" if version == Version::new(0, 8, 0) => "download/v1.11.0".into(),
            "canvas" if version == Version::new(1, 7, 1) => "download/v1.11.1".into(),
            _ if p.mirrored() => "latest/download".into(),
            _ => format!("download/v{version}"),
        };
        let url = format!(
            "https://github.com/{OWNER}/{}/releases/{route}/{}",
            source(p),
            self.file
        );
        report("Downloading", 0);
        let mut response = get(&client()?, &url, 1200)?;
        if response.content_length().is_some_and(|n| n != self.size) {
            return Err("Unexpected installer size".into());
        }
        let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(io)?;
        let mut buffer = [0; 65536];
        let mut count = 0;
        let mut percent = 0;
        loop {
            let n = response.read(&mut buffer).map_err(io)?;
            if n == 0 {
                break;
            }
            count += n as u64;
            if count > self.size {
                return Err("Download exceeds signed size".into());
            }
            tmp.write_all(&buffer[..n]).map_err(io)?;
            let progress = count * 100 / self.size;
            if progress != percent {
                percent = progress;
                report("Downloading", count);
            }
        }
        report("Checking SHA-256", count);
        tmp.as_file_mut().sync_all().map_err(io)?;
        verify(File::open(tmp.path()).map_err(io)?, self.size, &self.sha256)?;
        tmp.persist(dir.join(&self.file))
            .map_err(|e| e.to_string())?;
        self.verified(dir)
    }
}

fn io(e: std::io::Error) -> String {
    e.to_string()
}

fn verify(mut reader: impl Read, size: u64, expected: &str) -> Result<()> {
    let mut digest = digest::Context::new(&digest::SHA256);
    let mut buffer = [0; 65536];
    let mut total = 0;
    loop {
        let n = reader.read(&mut buffer).map_err(io)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > size {
            return Err("Installer too large".into());
        }
        digest.update(&buffer[..n]);
    }
    let hex: String = digest
        .finish()
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if total != size || hex != expected {
        return Err("Installer verification failed. No setup was run.".into());
    }
    Ok(())
}

fn client() -> Result<Client> {
    Client::builder()
        .user_agent(concat!("Veenara-Studio/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .connect_timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() < 5
                && matches!(
                    attempt.url().host_str(),
                    Some(
                        "github.com"
                            | "release-assets.githubusercontent.com"
                            | "objects.githubusercontent.com"
                    )
                )
            {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .build()
        .map_err(|e| e.to_string())
}

fn get(client: &Client, url: &str, seconds: u64) -> Result<Response> {
    let r = client
        .get(url)
        .timeout(Duration::from_secs(seconds))
        .send()
        .map_err(|e| format!("Could not reach GitHub: {}", e.without_url()))?;
    if !r.status().is_success() {
        return Err(format!("GitHub returned {}. Try again later.", r.status()));
    }
    Ok(r)
}

fn bounded(response: Response, limit: u64) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    response
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(io)?;
    if bytes.len() as u64 > limit {
        return Err("GitHub release metadata too large".into());
    }
    Ok(bytes)
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    prerelease: bool,
    draft: bool,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    size: Option<u64>,
    digest: Option<String>,
}

// A single refresh shares the Studio release across all mirrored editors.
pub struct UpdateCheck {
    client: Client,
    limited: bool,
    releases: std::collections::HashMap<String, Result<Release>>,
}

impl UpdateCheck {
    pub fn new() -> Result<Self> {
        Ok(Self {
            client: client()?,
            limited: false,
            releases: Default::default(),
        })
    }

    fn latest(&mut self, repo: &str) -> Result<Release> {
        if !self.limited {
            let response = self
                .client
                .get(format!(
                    "https://api.github.com/repos/{OWNER}/{repo}/releases/latest"
                ))
                .timeout(Duration::from_secs(30))
                .send()
                .map_err(|e| format!("Could not reach GitHub: {}", e.without_url()))?;
            match response.status().as_u16() {
                403 | 429 => self.limited = true,
                200 => {
                    return serde_json::from_slice(&bounded(response, 512 * 1024)?)
                        .map_err(|_| "Invalid GitHub release metadata".into())
                }
                _ => return Err(format!("GitHub returned {}", response.status())),
            }
        }
        self.public_release(repo).map_err(|e| {
            format!("GitHub API limited; public release check failed: {e}. Local catalog retained")
        })
    }

    fn public_release(&self, repo: &str) -> Result<Release> {
        let base = format!("https://github.com/{OWNER}/{repo}/releases");
        let latest = self
            .client
            .head(format!("{base}/latest"))
            .timeout(Duration::from_secs(20))
            .send()
            .and_then(Response::error_for_status)
            .map_err(|e| e.without_url().to_string())?;
        let tag = latest
            .url()
            .as_str()
            .strip_prefix(&format!("{base}/tag/v"))
            .ok_or("Unexpected GitHub release redirect")?;
        let version = stable(tag)?;
        let url = format!("{base}/expanded_assets/v{version}");
        let bytes = bounded(get(&self.client, &url, 30)?, 1024 * 1024)?;
        let html = std::str::from_utf8(&bytes).map_err(|_| "Invalid GitHub release page")?;
        parse_assets(repo, &version, html)
    }

    pub fn check(&mut self, p: &Product, dir: &Path) -> Result<String> {
        let repo = source(p);
        if !self.releases.contains_key(&repo) {
            let release = self.latest(&repo);
            self.releases.insert(repo.clone(), release);
        }
        let release = self.releases[&repo].as_ref().map_err(Clone::clone)?;
        check_release(&self.client, p, dir, release)
    }
}

fn parse_assets(repo: &str, tag: &Version, html: &str) -> Result<Release> {
    // Only extract names and digests, never follow URLs supplied by the page.
    let prefix = format!("href=\"/{OWNER}/{repo}/releases/download/v{tag}/");
    let mut assets = Vec::new();
    for row in html.split("</li>") {
        let Some((_, link)) = row.split_once(&prefix) else {
            continue;
        };
        let Some((name, rest)) = link.split_once('"') else {
            continue;
        };
        if !(name.ends_with("-Windows-x64.exe") || name.ends_with("-Windows-x64.exe.json")) {
            continue;
        }
        let digest = rest
            .split_once(">sha256:")
            .and_then(|(_, tail)| tail.split_once('<'))
            .map(|(hash, _)| format!("sha256:{hash}"));
        assets.push(Asset {
            name: name.to_owned(),
            size: None,
            digest,
        });
    }
    if assets.is_empty() {
        return Err("No Windows assets found on GitHub release page".into());
    }
    Ok(Release {
        tag_name: format!("v{tag}"),
        prerelease: false,
        draft: false,
        assets,
    })
}

pub type Catalog = std::collections::BTreeMap<Version, Package>;

pub fn catalog(p: &Product, dir: &Path) -> Result<Catalog> {
    let seed = match p.id {
        "film" => Some(include_str!("../releases/film.json")),
        "sound" => Some(include_str!("../releases/sound.json")),
        "worlds" => Some(include_str!("../releases/worlds.json")),
        "forge" => Some(include_str!("../releases/forge.json")),
        "canvas" => Some(include_str!("../releases/canvas.json")),
        "motion" => Some(include_str!("../releases/motion.json")),
        _ => return Err("Unknown application".into()),
    };
    let mut releases = Catalog::new();
    if let Some(seed) = seed {
        let pkg: Package = serde_json::from_str(seed).map_err(|e| e.to_string())?;
        releases.insert(pkg.validate(p)?, pkg);
    }
    if let Ok(files) = fs::read_dir(dir) {
        for file in files
            .flatten()
            .filter(|f| f.path().extension().is_some_and(|s| s == "json"))
        {
            let Ok(handle) = File::open(file.path()) else {
                continue;
            };
            let Ok(pkg) = serde_json::from_reader::<_, Package>(handle.take(8192)) else {
                continue;
            };
            if let Ok(v) = pkg.validate(p) {
                if crate::offline::minimum(p).is_none_or(|min| v >= min) {
                    releases.entry(v).or_insert(pkg);
                }
            }
        }
    }
    Ok(releases)
}

fn check_release(client: &Client, p: &Product, dir: &Path, release: &Release) -> Result<String> {
    let product = repo(p);
    if release.prerelease || release.draft {
        return Err("Release is not stable".into());
    }
    let tag = stable(release.tag_name.strip_prefix('v').ok_or("Invalid tag")?)?;
    // Studio mirrors private editor binaries. The editor
    // version comes from the asset and is authenticated by its own manifest.
    let version = if p.mirrored() {
        let prefix = format!("{product}-");
        let mirrored = release
            .assets
            .iter()
            .filter_map(|a| {
                stable(
                    a.name
                        .strip_prefix(&prefix)?
                        .strip_suffix("-Windows-x64.exe")?,
                )
                .ok()
            })
            .max();
        match mirrored {
            Some(version) => version,
            None if p.id == "forge" => {
                return Ok("Veenara Forge: no installer in the latest Studio release".into())
            }
            None => {
                return Err(format!(
                    "{} installer missing from Studio release",
                    p.editions[0].0
                ))
            }
        }
    } else {
        tag.clone()
    };
    let catalog = catalog(p, dir)?;
    if catalog.keys().next_back().is_some_and(|v| v > &version) {
        return Ok(format!(
            "{} · keeping newer local catalog (GitHub v{version})",
            p.editions[0].0
        ));
    }
    let pkg = authenticated_asset(client, p, release, &tag, &version, catalog.get(&version))?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(io)?;
    serde_json::to_writer(&mut tmp, &pkg).map_err(|e| e.to_string())?;
    tmp.persist(dir.join(format!("{}.json", pkg.file)))
        .map_err(|e| e.to_string())?;
    Ok(format!("{} v{version}", p.editions[0].0))
}

fn authenticated_asset(
    client: &Client,
    p: &Product,
    release: &Release,
    tag: &Version,
    version: &Version,
    existing: Option<&Package>,
) -> Result<Package> {
    let name = format!("{}-{version}-Windows-x64.exe", repo(p));
    let repo = source(p);
    let asset = release
        .assets
        .iter()
        .find(|a| a.name == name)
        .ok_or("Windows x64 installer missing")?;
    let base = format!("https://github.com/{OWNER}/{repo}/releases/download/v{tag}");
    let pkg: Package = match existing {
        Some(existing) => existing.clone(),
        None => {
            let sidecar = format!("{name}.json");
            if !release
                .assets
                .iter()
                .any(|a| a.name == sidecar && a.size.is_none_or(|size| size <= 8192))
            {
                return Err(format!("v{version} is missing its signed manifest"));
            }
            let response = get(client, &format!("{base}/{sidecar}"), 30)?;
            serde_json::from_slice(&bounded(response, 8192)?)
                .map_err(|_| "Invalid publisher manifest")?
        }
    };
    // The HTML lists rounded sizes. Obtain the exact byte count without downloading.
    let size = match asset.size {
        Some(size) => size,
        None => client
            .head(format!("{base}/{name}"))
            .timeout(Duration::from_secs(30))
            .send()
            .and_then(Response::error_for_status)
            .map_err(|e| e.without_url().to_string())?
            .headers()
            .get(reqwest::header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok()?.parse::<u64>().ok())
            .ok_or("Missing GitHub installer size")?,
    };
    if &pkg.validate(p)? != version
        || pkg.size != size
        || asset.digest.as_deref() != Some(&format!("sha256:{}", pkg.sha256))
    {
        return Err("GitHub asset does not match the publisher manifest".into());
    }
    Ok(pkg)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::PRODUCTS;

    #[test]
    fn publisher_identity_binds_product_version_and_hash() {
        let dir = tempfile::tempdir().unwrap();
        let (_, mut pkg) = catalog(&PRODUCTS[0], dir.path())
            .unwrap()
            .pop_last()
            .unwrap();
        assert!(pkg.validate(&PRODUCTS[1]).is_err());
        let original = pkg.file.clone();
        pkg.file = "Veenara-Film-9.9.9-Windows-x64.exe".into();
        assert!(pkg.validate(&PRODUCTS[0]).is_err());
        pkg.file = original;
        pkg.sha256 = "0".repeat(64);
        assert!(pkg.validate(&PRODUCTS[0]).is_err());
        assert!(stable("1.0.0-beta.1").is_err());
    }

    #[test]
    fn motion_uses_the_signed_editor_version_on_the_studio_release() {
        let dir = tempfile::tempdir().unwrap();
        let motion = &PRODUCTS[5];
        assert_eq!(source(motion), "Veenara-Studio");
        let (_, pkg) = catalog(motion, dir.path()).unwrap().pop_last().unwrap();
        assert!(pkg.validate(&PRODUCTS[4]).is_err());
        let release = Release {
            tag_name: "v1.11.0".into(),
            prerelease: false,
            draft: false,
            assets: vec![Asset {
                name: pkg.file.clone(),
                size: Some(pkg.size),
                digest: Some(format!("sha256:{}", pkg.sha256)),
            }],
        };
        assert_eq!(
            check_release(&client().unwrap(), motion, dir.path(), &release).unwrap(),
            "Veenara Motion v0.8.0"
        );
        assert!(dir.path().join(format!("{}.json", pkg.file)).is_file());
    }

    #[test]
    fn corrupt_or_truncated_cache_is_not_executable() {
        let hash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert!(verify(&b"abc"[..], 3, hash).is_ok());
        for data in [&b"ab"[..], b"abd", b"abcd"] {
            assert!(verify(data, 3, hash).is_err());
        }
    }

    #[test]
    fn public_assets_bind_digest_to_the_correct_repository_tag_and_row() {
        let html = r#"
          <li><a href="/deepaktiwari09/Veenara-Studio/releases/download/v1.5.0/Old-Windows-x64.exe"></a></li>
          <li><a href="/deepaktiwari09/Other/releases/download/v1.6.0/Other-Windows-x64.exe"></a></li>
          <li><a href="/deepaktiwari09/Veenara-Studio/releases/download/v1.6.0/Veenara-Canvas-1.0.0-Windows-x64.exe"></a></li>
          <li><a href="/deepaktiwari09/Veenara-Studio/releases/download/v1.6.0/Veenara-Canvas-1.0.0-Windows-x64.exe.json"></a><span>sha256:abc</span></li>"#;
        let tag = Version::new(1, 6, 0);
        let release = parse_assets("Veenara-Studio", &tag, html).unwrap();
        assert_eq!(release.assets.len(), 2);
        assert!(release.assets[0].digest.is_none());
        assert_eq!(release.assets[1].digest.as_deref(), Some("sha256:abc"));
        assert!(parse_assets("Veenara-Studio", &tag, "Unavailable").is_err());
    }

    #[test]
    #[ignore = "checks public release metadata without downloading installers"]
    fn live_update_check() {
        let dir = tempfile::tempdir().unwrap();
        let mut updates = UpdateCheck::new().unwrap();
        updates.limited = true;
        for p in &PRODUCTS {
            let message = updates.check(p, dir.path()).unwrap();
            assert!(message.contains(" v"), "{message}");
            println!("{message}");
        }
        assert_eq!(updates.releases.len(), 3);
    }

    #[test]
    #[ignore = "downloads published installers into temporary storage, never runs them"]
    fn live_packages() {
        let mut updates = UpdateCheck::new().unwrap();
        for p in &PRODUCTS {
            let dir = tempfile::tempdir().unwrap();
            let message = updates.check(p, dir.path()).unwrap();
            assert!(!message.contains("no installer"), "{message}");
            println!("{message}");
            let (_, pkg) = catalog(p, dir.path()).unwrap().pop_last().unwrap();
            pkg.prepare(p, dir.path(), |_, _| {}).unwrap();
            pkg.prepare(p, dir.path(), |stage, _| assert_ne!(stage, "Downloading"))
                .unwrap();
        }
    }
}

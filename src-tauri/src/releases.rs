use crate::Product;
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
    if matches!(p.id, "worlds" | "forge" | "canvas") {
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
            "worlds" | "forge" | "canvas" => "latest/download".into(),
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

fn json<T: serde::de::DeserializeOwned>(client: &Client, url: &str) -> Result<T> {
    serde_json::from_reader(get(client, url, 30)?.take(512 * 1024))
        .map_err(|_| "Invalid GitHub release metadata".into())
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
    size: u64,
    digest: Option<String>,
}

pub type Catalog = std::collections::BTreeMap<Version, Package>;

pub fn catalog(p: &Product, dir: &Path) -> Result<Catalog> {
    let seed = match p.id {
        "film" => Some(include_str!("../releases/film.json")),
        "sound" => Some(include_str!("../releases/sound.json")),
        "worlds" => Some(include_str!("../releases/worlds.json")),
        "forge" => Some(include_str!("../releases/forge.json")),
        "canvas" => Some(include_str!("../releases/canvas.json")),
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

pub fn check(p: &Product, dir: &Path) -> Result<String> {
    let client = client()?;
    let product = repo(p);
    let repo = source(p);
    let release: Release = json(
        &client,
        &format!("https://api.github.com/repos/{OWNER}/{repo}/releases/latest"),
    )?;
    if release.prerelease || release.draft {
        return Err("Release is not stable".into());
    }
    let tag = stable(release.tag_name.strip_prefix('v').ok_or("Invalid tag")?)?;
    // Studio mirrors private editor binaries. The editor
    // version comes from the asset and is authenticated by its own manifest.
    let version = if matches!(p.id, "worlds" | "forge" | "canvas") {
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
            None if p.id == "forge" => return Ok("Veenara Forge: no installer in the latest Studio release".into()),
            None => return Err(format!("{} installer missing from Studio release", p.editions[0].0)),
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
    let name = format!("{product}-{version}-Windows-x64.exe");
    let asset = release
        .assets
        .iter()
        .find(|a| a.name == name)
        .ok_or("Windows x64 installer missing")?;
    let pkg = match catalog.get(&version) {
        Some(existing) => existing.clone(),
        None => {
            let sidecar = format!("{name}.json");
            if !release
                .assets
                .iter()
                .any(|a| a.name == sidecar && a.size <= 8192)
            {
                return Err(format!("v{version} is missing its signed manifest"));
            }
            json(
                &client,
                &format!("https://github.com/{OWNER}/{repo}/releases/download/v{tag}/{sidecar}"),
            )?
        }
    };
    if pkg.validate(p)? != version
        || pkg.size != asset.size
        || asset.digest.as_deref() != Some(&format!("sha256:{}", pkg.sha256))
    {
        return Err("GitHub asset does not match the publisher manifest".into());
    }
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(io)?;
    serde_json::to_writer(&mut tmp, &pkg).map_err(|e| e.to_string())?;
    tmp.persist(dir.join(format!("{name}.json")))
        .map_err(|e| e.to_string())?;
    Ok(format!("{} v{version}", p.editions[0].0))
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
    fn corrupt_or_truncated_cache_is_not_executable() {
        let hash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert!(verify(&b"abc"[..], 3, hash).is_ok());
        for data in [&b"ab"[..], b"abd", b"abcd"] {
            assert!(verify(data, 3, hash).is_err());
        }
    }

    #[test]
    #[ignore = "downloads published installers into temporary storage, never runs them"]
    fn live_packages() {
        for p in &PRODUCTS {
            let dir = tempfile::tempdir().unwrap();
            let message = check(p, dir.path()).unwrap();
            assert!(!message.contains("no installer"), "{message}");
            println!("{message}");
            let (_, pkg) = catalog(p, dir.path()).unwrap().pop_last().unwrap();
            pkg.prepare(p, dir.path(), |_, _| {}).unwrap();
            pkg.prepare(p, dir.path(), |stage, _| assert_ne!(stage, "Downloading"))
                .unwrap();
        }
    }
}

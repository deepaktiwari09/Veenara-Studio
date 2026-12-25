# Veenara Studio by OpenSchooler

An offline Windows launcher for [Veenara Film](https://github.com/deepaktiwari09/Veenara-Film) and [Veenara Sound](https://github.com/deepaktiwari09/Veenara-Sound).

## 0.2.0 · Install and manage local applications

Open Studio to check installations. Expand **Installation details** to see the executable, or select **Open** to start an editor. Use **Refresh** after installing or removing an application. Studio can close independently of the editors.

Studio checks Windows uninstall records and standard per-user and Program Files folders. It prefers current editions, falls back to Video Agent Studio and Audio Agent Studio, and excludes preview editions. Versions come from matching Windows registrations. Unregistered installations in default locations can appear without a version.

**Refresh** is local. **Check for updates** contacts the two official GitHub repositories, one at a time, for their latest stable Windows x64 releases. The bundled catalog starts with Film 0.96.0 and Sound 0.16.0. Studio never downloads a new installer just because it found an update.

### Installers and offline use

- **Install** adds a missing application. A legacy edition can still be opened; installing the new edition does not remove the old one.
- **Update** appears for a newer trusted version. Before updating, use **Manage installation → Save installer** for your current version if you want to keep a rollback option.
- **Save installer** downloads without running setup. A copied installer with the exact release filename also works in `%LOCALAPPDATA%\com.openschooler.veenara.studio\installers` when its signed manifest is known. A cached label indicates a size match; Studio checks the full SHA-256 before execution.
- **Repair** reinstalls the registered version when its manifest is available. This can restore a missing executable. **Uninstall** runs the registered per-user NSIS uninstaller without requesting app-data deletion. Neither operation deletes Studio's installer cache.
- **Roll back** appears when the current and an older release are cached. Studio verifies both before removing the current application, installs the previous one and attempts to reinstall the original if setup fails. This restores application binaries, not databases. Back up projects first; newer project formats may not open in older versions.

Save your work and close the editor before setup. Studio rejects running editor processes, serializes management operations across instances and checks registration and executable presence after setup. Use **Windows Settings → Apps → Installed apps** for MSI, machine-wide or unrecognized installs. Studio does not update itself in this version.

### Publishing a Film or Sound update

Studio validates ECDSA P-256 manifests with the public key in `src-tauri/releases/publisher.bin`. This is separate from Windows Authenticode. The private key is in the signing user's Windows CNG key store as `OpenSchooler.Veenara.Release.v1`, outside Git. Retain access to that Windows profile; losing it requires distributing a Studio build with a new public key. `-Initialize` is only for the original provisioning.

For each new stable `vX.Y.Z` release, sign the final Windows x64 NSIS asset and attach **both** the EXE and its adjacent `.exe.json` to the same GitHub release before publishing. Example from the Studio checkout:

```powershell
$exe = 'C:\releases\Veenara-Film-0.97.0-Windows-x64.exe'
.\scripts\sign-release.ps1 -Installer $exe -Output "$exe.json"
```

Studio checks the signed filename, byte length and SHA-256 against GitHub's asset metadata. The two baseline releases have embedded manifests; subsequent versions require the signed sidecar on first discovery.

## Develop on Windows x64

Requires Node.js 22.12+ or 24+, Rust with the MSVC toolchain, Visual Studio C++ Build Tools, Windows SDK and WebView2. From this repository in PowerShell:

```powershell
npm ci
npm run tauri -- dev
```

Use a separate terminal for checks and close the development instance before packaging:

```powershell
npm test
cargo test --manifest-path src-tauri/Cargo.toml --release local_inventory -- --ignored --nocapture
cargo test --manifest-path src-tauri/Cargo.toml --release local_plans -- --ignored --nocapture
cargo test --manifest-path src-tauri/Cargo.toml --release live_packages -- --ignored --nocapture
npm run tauri -- build --ci
```

The optional local checks print paths and available operations. `live_packages` downloads both installers into temporary storage and checks offline reuse without executing either one. The Windows installer is generated in `src-tauri/target/release/bundle/nsis/`. For a disconnected first install, provision the WebView2 runtime beforehand.

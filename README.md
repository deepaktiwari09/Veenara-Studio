# Veenara Studio by OpenSchooler

An offline Windows launcher for [Veenara Film](https://github.com/deepaktiwari09/Veenara-Film) and [Veenara Sound](https://github.com/deepaktiwari09/Veenara-Sound).

## 0.1.0 · Local applications

Open Studio to check installations. Expand **Installation details** to see the executable, or select **Open** to start an editor. Use **Refresh** after installing or removing an application. Studio can close independently of the editors.

Studio checks Windows uninstall records and standard per-user and Program Files folders. It prefers current editions, falls back to Video Agent Studio and Audio Agent Studio, and excludes preview editions. Versions come from matching Windows registrations. Unregistered installations in default locations can appear without a version.

The launcher accepts product IDs only. No project databases, models or editor settings are modified. Only the last successful process start is remembered locally. Studio does not check whether another instance is already running. Installation, repair and updates are planned for 0.2.0.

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
npm run tauri -- build --ci
```

The optional inventory check prints local paths without launching anything. The Windows installer is generated in `src-tauri/target/release/bundle/nsis/`. For a disconnected first install, provision the WebView2 runtime beforehand.

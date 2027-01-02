# Veenara Studio by OpenSchooler

An offline Windows launcher for [Veenara Film](https://github.com/deepaktiwari09/Veenara-Film), [Veenara Sound](https://github.com/deepaktiwari09/Veenara-Sound), [Veenara Worlds, Forge, Canvas and Motion](https://github.com/deepaktiwari09/Veenara-Studio/releases/latest).

[Suite architecture and per-app roadmap](ARCHITECTURE.md) · [Windows downloads](https://github.com/deepaktiwari09/Veenara-Studio/releases/latest) · [Motion setup](MOTION.md)

## 1.11.1 · Canvas 1080p defaults, 3K, variations, text on image & multi-angle studio

Ships signed **Veenara Canvas 1.7.1** with default `1920 × 1080` (`16:9`) across all models, `3K` (`3072 px`) resolution support, **Variations** (`1`–`6` diverse reproducible seeds), **Text on image** with model-aware typography prompting, and **Photo Angle Studio** with catalog angle presets, preview thumbnails, multi-select, and sequential 1-by-1 generation. Carries **Motion 0.8.0** unchanged.

## 1.11.0 · Project workspaces and timelines

Update Canvas to 1.7.0 and Motion to 0.8.0 from Applications. Both editors now have project galleries, multi-select history, editable timelines and automatic sampling. Canvas accepts image references; Motion can extend shots with references and save standalone continuations.

## 1.10.4 · Canvas 100 px to 4K sizes & ratios

Ships signed **Veenara Canvas 1.6.3** with Ratio (`1:1`–`21:9`, `Custom`), Resolution (`100 px`–`4K DCI / 4096 px`), Width/Height inputs and Swap (`100 × 100` to `4096 × 4096`, up to `16 MP`), rendering at a safe 32-aligned native resolution with automatic Real-ESRGAN (when installed) or Lanczos fitting.

## 1.10.3 · Dynamic preset categories & subcategory filtering

Update Canvas to 1.6.2 and Motion to 0.7.2. The shared Prompt Library now discovers custom preset categories from imported packs automatically across Studio, Canvas and Motion (with category-scoped subcategory filtering and scrollable drawer pills).

## 1.10.2 · Offline prompt preview cache & live composition

Update Canvas to 1.6.1 and Motion to 0.7.1. Studio can download and cache imported prompt pack preview images locally into the shared Prompt Library so Canvas and Motion stay offline. Both editors also compose active preset selections automatically on generate and Extend.

## 1.10.1 · Studio self-updates

Install 1.10.1 manually once. Studio will download verified stable updates from GitHub and offer **Restart to update**. For manual checks only, turn off **Automatically download Studio updates** in Settings.

## 1.10.0 · Prompt Library

Update Canvas to 1.6.0 and Motion to 0.7.0. Save prompts for both editors, compose with 114 original visual presets and document models, checkpoints and LoRAs with thumbnails and usage notes. Studio can be closed while editing. Enable **Prompt Library** in Connections for read-only MCP search and composition. Use the prompt pack export separately from media Library backups.

## 1.9.5 · Motion 0.6.2 (25 s clips & Extend)

Ships signed **Veenara Motion 0.6.2**, raising Native H3 duration up to **`600` frames (`25.00 s`)** at `24 fps` and adding **Extend…** to extract a clip's exact last frame, generate the next segment with a new prompt, and save the full combined video as a new chainable entry in History.

## 1.9.4 · Canvas 1.5.1 dynamic base models

Ships signed **Veenara Canvas 1.5.1**, adding header-based discovery and **Base model** selection across all Canvas image families (including Krea 2 checkpoints such as `lustify-v10-krea-turbo-fp8.safetensors` alongside MiniMax H3 `FineView v2 · Q6_K`).

## 1.9.3 · Motion 0.6.1 & native W3/W5/W6 H3 quantization

Ships signed **Veenara Motion 0.6.1** and the side-by-side `stable-diffusion.cpp-400a530-wxa8-windows-vulkan` runtime (`sd-400a530-wxa8-bin-win-vulkan-x64.zip`, with `wxa8-400a530.patch` source diff), adding native Vulkan + CPU support for ComfyUI-packed **`w3a8_int8`**, **`w5a8_int8`**, and **`w6a8_int8`** H3 checkpoints (such as `10Eros_Max_8stepTurbo_v1.0_ref2va_w3_Micro.safetensors`) while keeping upstream `400a530` untouched for Canvas and Forge.

## 1.9.2 · Shared AI upscaling and project folders

Studio manages Real-ESRGAN for Canvas 1.5.0 and Motion 0.6.0. Organize History into projects in either editor. Motion also supports recoverable deletion, custom output folders, H3 base model selection and direct frame selection from Canvas.

## 1.9.1 · Motion 0.5.0 clock, thumbnails, analytics & history prefill

Ships signed **Veenara Motion 0.5.0**, adding a live generation timestamp/elapsed clock, FFmpeg JPEG thumbnails in History (with lazy backfill for existing clips), History sorting (`Newest`, `Oldest`, `Status`, `Longest`, `Shortest`) and grouping (`Base model`, `LoRA used`, `Resolution`, `Steps`) with per-group average render times, a **Generation Analytics** modal (averages per resolution, base model, steps, LoRA, and `+s per +1s video`), and full shot + native LoRA stack prefill on History selection.

## 1.9.0 · Tabbed AI models UI and Motion 0.4.0 MCP

Reorganizes **AI models** into seven accessible tabs (`Overview`, `Video`, `Image`, `Audio`, `3D`, `LoRAs`, `Runtimes`) with a compact hardware strip, search and status filters, deduplicated runtime/terms banners, **Profile** scoped to `Audio`, human-readable `GiB`/`MiB` sizes in **Video**, read-only Motion LoRA discovery alongside **Image LoRAs (Canvas)**, copyable storage paths, a contextual bottom action bar that hides when idle and empty, and direct deep links from **Applications** cards.

Ships signed **Veenara Motion 0.4.0** with standalone headless MCP (`--mcp`) and detached `--render-job` worker support, plus **Settings → Local assistant (MCP) → Motion · video tools** (`Off` / `Read only` / `Read and edit`, stored in `%LOCALAPPDATA%\OpenSchooler\Veenara\motion-mcp-v1.json`, fail-closed on every call, gated to Motion `>= 0.4.0`). See [MOTION.md](MOTION.md) for tool names and setup details.

## 1.8.2 · Motion 0.3.0 in-app player, LoRAs and generation controls

Ships signed **Veenara Motion 0.3.0**, adding an integrated MP4 video player with built-in transport controls (`motion://` Range streaming), manual + Hugging Face / Civitai Red LoRA management (`C:\AI-Models\LoRA\MiniMax-H3-Video` plus existing ComfyUI H3 video LoRAs), `144p–768p` H3-aligned resolution & aspect-ratio presets, and Steps / CFG controls.

## 1.8.1 · Motion 0.2.1 Windows record-save race fix

Ships signed **Veenara Motion 0.2.1**, fixing a Windows `failed to persist temporary file: Access is denied. (os error 5)` race when saving job JSON records concurrently with status polling or external file readers, plus an updated six-editor offline kit.

## 1.8.0 · Native Motion models & tools

Install Studio 1.8.0, then choose **Applications → Motion → Install** or **Update** for Motion 0.2.0. Open **Motion models & tools** on the Motion card (under **AI models**) to inspect local file inventory, verify SHA-256 hashes offline without downloading, or run resumable setup with MiniMax H3 license consent and cancel support.

Motion 0.2.0 uses **Native Vulkan** by default (no ComfyUI required), powered by `stable-diffusion.cpp` (`400a530`) and FFmpeg `9.1`, with four modes: **Text to Video**, **Image to Video** (first frame, last frame or both), **Video to Video** (first 2 seconds of a reference video; source audio ignored) and **References** (1–3 images). Native jobs share Studio's engine queue under **Motion H3**. Models default to `C:\AI-Models\Video\MiniMax-H3` and runtimes to `C:\AI-Models\Runtimes` (override with `VEENARA_MOTION_ROOT`). ComfyUI remains available as an optional advanced engine with its own separate queue. Text to Video, Image to Video and Video to Video were verified live on RX 7900 XT Vulkan (see [MOTION.md](MOTION.md) for exact filenames, timings, limits, license terms and verification scope).

## 1.7.4 · Motion joins Applications

Choose **Applications → Motion → Install** or **Update** for Motion 0.1.1. Check your local ComfyUI connection and MiniMax H3 model files before opening the editor. The six-editor offline kit includes Motion's installer and signed manifest. ComfyUI, WebView2 and model weights are provisioned separately.

## 1.7.3 · Canvas FineView v2, sampling controls and large seeds

Install Studio 1.7.3, then choose **Applications → Canvas → Install** or **Update** for Canvas 1.4.0. Select the local FineView v2 checkpoint under MiniMax H3, add optional negative prompts, tune per-model `Steps` and `CFG scale` with defaults, and use exact integer seeds up to `9,007,199,254,740,991`. Scroll to zoom, drag to pan and press **I** for viewer shortcuts. Left-click a History item to reveal **Delete** and restore it from **History → Trash**. Follow the [setup guide](OFFLINE.md#canvas-140) for prerequisites, manual LoRAs and offline use.

**Settings → Local assistant** and Canvas → Connections share `Canvas\mcp-access.json` under the Veenara data folder. `canvas.*` is off by default. Read exposes job prompts, asset locations and installed adapters. Edit also permits online searches, downloads, adapter changes, generation, reference editing and cancellation. Keep the Canvas installer and its signed `.exe.json` together in subsequent Studio releases, alongside Worlds and Forge.

## 1.5.0 · Forge integration

Applications detects `Veenara Forge\veenara-forge.exe` locally. Studio includes the signed Forge 0.1.0 manifest. Mirror the matching EXE and manifest together in each stable Studio release alongside Worlds. Older kits can omit both. See [the setup guide](OFFLINE.md) for runtime prerequisites.

**Settings → Local assistant (MCP)** stores Forge access separately in `%LOCALAPPDATA%\OpenSchooler\Veenara\forge-mcp-v1.json` as `"off"` (default), `"read"` or `"edit"`. Studio delegates `forge.*` requests to the registered `veenara-forge.exe --mcp`. Read permits capabilities and job inspection; edit also permits starting and cancelling jobs.

Select [optional Forge models](FORGE-MODELS.md) individually in **AI models**. They are excluded from presets and Sound connections.

## 1.4.0 · Worlds in Applications

Install Worlds from Applications, inspect pinned Film visits in Library and manage Worlds MCP permissions in Settings. Studio releases host the public Worlds installer and its signed `.exe.json` manifest. Include both assets in each subsequent stable Studio release for update discovery.

## 1.1.0 · Studio navigation, offline Help and welcome tour

- **Applications** opens installed editors directly. Expand **Manage** for repair, rollback and uninstall, or **Offline setup** for kit import and checks.
- **Library** starts with searchable projects. Open a project for **Files**, **Timing** and revision **History**. Use **Assets** for all files, or the top-level **History** for editor records and Film pack import. Storage and backup controls are in the Library toolbar.
- Click the **Veenara logo** to toggle sidebar labels. Settings groups related controls into rows, with switches under **Local assistant (MCP)**.
- Projects and assets remember their own card/list choices. Select a row or card for the right-hand inspector. A project can be opened there or by double-clicking. The inspector becomes a drawer on narrow windows. Supported local images and video clips up to 24 MiB supply thumbnails; other files use type covers.
- **AI models** shows packages first. Select a profile or individual models, review the download total and expand **System details** for hardware and paths.
- Check **Queue** during a transfer. An amber dot marks the page with work in progress. Return there to see progress and controls.

Open **Help** near the bottom of the sidebar to browse all topics. The **?** button or **F1** starts with the current page. Search matches titles, instructions and alternate terms across all sections, entirely on this PC. Expand a result to read the steps. Close Help to return to the same page without losing unsaved fields.

The six-step tour appears on first use in a local Studio profile. **Skip tour**, **Finish** or Escape dismisses it for that profile. Choose **Help → Welcome tour** to replay it at any time.

## 1.0.0 · Integrated offline kit

Use **Studio 1.4.0**, **Film 0.98.0**, **Sound 0.16.1** and **Worlds 1.0.0** together on Windows x64. See [the offline installation guide](OFFLINE.md). Importing verifies the editor installers and their publisher manifests before making them available in Applications. It never runs an installer. A later online discovery leaves a cached installation option available. Editor updates are separate, explicit actions.

**Check offline setup** checks each editor's registered version, verifies the newest compatible cached installer for each editor, checks the shared index and references, counts local model package records and reports engine holds. Full media and model hashing remain separate commands. The check uses a shared engine slot and never contacts GitHub or model hosts.

For managed provisioning, run `veenara-studio.exe --import-kit "D:\Veenara-1.4.0"` with an absolute local path. Exit 0 means the included editor packages were verified and cached for the current user. Legacy two-editor kits omit Worlds. Exit 1 indicates failure (including a held or occupied engine slot). Re-run to reuse verified content and repair damaged copies. No kit path is persisted.

For release QA, run `node scripts/check-kit.mjs <path-to-veenara-studio.exe> <extracted-kit-folder>` on Windows. This uses a temporary profile, corrupts only its own copies and verifies rejection, staging, cache reuse and recovery. A clean-machine setup and uninstall exercise is separate.

## 0.9.0 · Backup and recovery

1. Save in Film and Sound. In **Library**, refresh and check any import errors. For embedded Film media, import a verified `.vagent` pack under **Editor history**. Studio reports outstanding Film media references separately.
2. Choose **Create backup** and select a local destination, preferably another drive. Keep the entire dated `Veenara-Backup-*` folder together. It contains a consistent SQLite snapshot, one copy per unique file, and `veenara-backup.json` with the index size and SHA-256 digest. The snapshot covers Studio projects, asset links, imported editor records, media and timing history, including approvals. It excludes live editor databases, external files, models, credentials and application settings.
3. Use **Verify backup** on the copied folder before relying on it. Checks detect corruption, not authorship. Use trusted backups. Backup, verification and recovery require a free, unpaused engine slot.
4. **Restore backup** works even if the active index cannot open. Allow space for a full staging copy. Studio verifies the index, database relationships and media, then asks before replacing the shared library. Cancel to discard staging. This is a whole-library replacement, not a merge. Film and Sound keep their own databases; refreshing can re-index newer editor saves.
5. To roll back, choose **Restore backup** and select the retained `%LOCALAPPDATA%\OpenSchooler\Veenara\Previous-Library-*` folder shown after the switch. Retained libraries must also pass validation. A damaged prior library remains on disk for separate recovery. If interrupted between renames, Studio reinstates the prior library on the next Library open.

## 0.8.0 · Universal projects

Save your timelines in Film and Sound. In **Library → Universal projects**, select an existing project or create one, then choose the source timelines. Studio suggests an unambiguous name match. Refresh to pick up editor saves.

- **Audio Master** keeps the exact mix length. Picture covers the last sample, rounding up to a full frame.
- **Video Master** uses the cut length. Check the displayed difference before trimming or extending the mix in Sound.
- **Hybrid** needs both timelines. Add sections, set each owner and enter increasing end frames. End frames are exclusive: a section ending at 30 covers frames 0–29 if it starts at 0. The last section must cover the longer timeline.

Save a draft or approve to lock a revision. **Timing history** lets you export a JSON handoff or restore an earlier revision as a new draft. Saved maps pin source hashes, cue ranges, locks and project asset references. A new save uses the editor versions shown in the form. The map describes timing; it does not retime editor content or bundle media. Coordinates are zero-based, start-inclusive and end-exclusive, at 48,000 samples/second and 30 frames/second.

Enable **Settings → Local assistant (MCP) → Approved project timing** to give local clients read-only `studio.list_projects` and `studio.project_timing` access. A newer draft does not replace the latest approval. This setting defaults to off.

## 0.7.0 · Engine queue

Shared scheduling requires **Studio 0.7.0 or later**, **Film 0.96.1 or later** and **Sound 0.16.1 or later**. Each editor joins the queue itself, including when opened directly or through MCP. Older editors do not participate. Studio can be closed while work runs.

**Engine queue** displays active work, waiting tasks and the 40 most recent outcomes. Pause the whole queue or individual engines under **Manage engines**. Pausing holds new starts and lets active work finish. Held engines do not block other eligible jobs. Cancel a waiting task from Studio; use the originating editor's controls for active work. Resume held engines in Studio, even after a restart.

The queue covers Film frame rendering through encoding, Blender, Foley, speech and ComfyUI submissions, Sound synthesis, conversion, transcription, translation, dubbing, local LLM calls, mixes and exports, and Studio model preparation. Multi-stage productions can release the slot between stages. Editor approval and local render queues precede this queue. Film progress measures frame rendering, reserving the last part for encoding; model setup shows current file progress. Engines without progress reports display their state.

`%LOCALAPPDATA%\OpenSchooler\Veenara\Engines\queue.sqlite` records engine names, app IDs, times, progress and status, without prompts or credentials. An immediate SQLite transaction selects the oldest eligible ticket and a unique index enforces one running ticket. OS file locks identify live owners. If an editor exits, the next queue check marks abandoned work interrupted. Check outputs before resubmitting; Studio does not replay jobs automatically. External servers or subprocesses can outlive an editor crash, disconnect or timeout. Unrelated jobs started outside the integrated apps are outside this queue.

Developers: run `scripts/sync-engines.ps1` after changing `src-tauri/src/engine.rs`, `scripts/engine_client.rs` or `scripts/engine.ts` to refresh the two sibling editor checkouts. Commit the vendored copies in each independent repository. Building an individual app needs no sibling checkout.

## One local MCP connection

Open **Settings → Local assistant (MCP)**. Enable the editors you want, then copy **Connect your assistant** into your client's MCP server configuration. Use the installed Studio executable for a stable path. Reconnect the client to refresh its tool list. Access is checked again on every call.

- `veenara-studio.exe --mcp` serves newline-delimited JSON-RPC over standard input/output without starting the launcher UI or opening a network port. Each connection handles one request at a time.
- **Film live tools** exposes `film.*` through Film 0.96's live mailbox. Start with `film.list_projects`, then `film.open_project` before project-specific calls. Film validates calls in the receiving window. Standalone scene-file tools remain in Film's separate Node adapter. The bundled schema snapshot can be regenerated with `../Veenara-Film/node_modules/.bin/tsx.cmd scripts/film-tools.ts` from the Studio repo.
- **Sound local clients** controls the same `agent_enabled` preference as Sound 0.16 (schema 3). Studio discovers `audio.*` from the installed editor. Sound's automatic execution is session-specific; pending jobs still require review in Sound when automatic execution is off. Studio does not grant microphone access. `audio.list_jobs`, `audio.get_job_status` and `audio.cancel_job` work without launching a desktop window.
- **Launch editors minimized when needed** starts a missing desktop editor for live work, including Sound model connections. Existing windows are reused. Choose **Open** in Applications to restore an editor. Editors remain independent when the client disconnects. Project windows and interactive prompts may still appear. Film access and minimized launch are off by default and saved in `%LOCALAPPDATA%\OpenSchooler\Veenara\mcp-v1.json`.

## Film and Sound migration

Studio keeps one library per Windows user under `%LOCALAPPDATA%\OpenSchooler\Veenara\Library`. Opening **Library**, returning focus or selecting **Refresh** checks Film then Sound, one at a time. **Editor history → Recheck sources** forces a full read. The migration is one-way: SQLite sources are opened read-only; each editor continues saving in its native format. Identical stored bytes share one SHA-256 file in the library. Studio keeps imported history after an editor prunes its local revisions.

- **Film** (schema 2): each saved library revision retains its ID, time, label and original JSON, including global definitions and project dependencies. Current characters, stories and clips also appear as individual assets. Film 0.96 uses project and story names, so renamed items can appear alongside earlier records.
- **Film media**: the editor's private IndexedDB is separate. For missing references choose **Collect and verify portable pack** in Film, then **Library → Editor history → Import Film pack** in Studio. Import checks the VAS1 manifest and SHA-256 of each 8 MiB chunk. **Export pack** assembles an independent `.vagent` from the original header and verified media. A pack only supplies its included files; older revisions may reference other media.
- **Sound** (schema 3): projects, timeline snapshots, timeline media, speech recipes and parts, voice profiles and aliases, effects, voice changes, dubbing, transcripts, screenplays, productions and workflow checkpoints are imported. Audio bytes appear as original binary assets. A JSON record references its binary columns by SHA-256 and byte count. Settings, model files and agent jobs are excluded. Paths to external files remain references.
- **Export JSON** writes one history record, not a standalone editor project. For a complete library copy keep the database and blobs together. A stamp is recorded after each successful editor pass. If a source changes during import, refresh again. Previously imported records remain accessible when an editor is unavailable.

On first use Studio imports the last selected legacy workspace from `workspace-v1.json` if present, verifying the SQLite snapshot and each file before publishing the central library. Existing legacy folders are not deleted. Later opens always use the central library. **Settings → Open Studio on** can open the library at startup.

1. Create a project or leave **All assets** selected. **Import files** copies files one at a time. Original files stay in place. Each successful import is committed separately.
2. Select a file and use **Use in projects** in the inspector to share an asset between projects. Removing a link keeps the asset in the library. Identical content under different names has separate entries but uses one stored copy. Changed content with the same filename creates another entry.
3. **Verify library** checks SQLite integrity, references, byte lengths and SHA-256 hashes. **Export copy** verifies content before publishing a separate file outside the library. It never overwrites an existing file.

The workspace contains Studio's `library.sqlite` (schema 1, stable workspace/project/asset IDs) and immutable `blobs/<first two hex digits>/<sha256>` files. Asset identity is scoped to a workspace. Studio writes and verifies new content before committing references, so an interrupted import may leave unreferenced files. There is no automatic purge. Keep the entire folder together; close Studio before copying it. AI model packages use the separate model registry.

## Shared AI models

**Applications → Canvas → Canvas model setup** opens the AI models catalog.
Select MiniMax H3 Image Q6_K or Ming-Image 0.2 Design Q4_K_M individually.
Studio checks and installs these under `C:\AI-Models\Images\<package-id>` or
`%VEENARA_FORGE_AI_ROOT%\Images\<package-id>` so Canvas and Forge use the
same files. Use **Verify offline** for existing weights. The [Python and Vulkan
runtime setup](OFFLINE.md#canvas-110) is separate.

Use the left sidebar to switch between **Applications**, **Library** and **AI models**. The top button collapses the sidebar to icons or expands it again. Studio remembers your choice. **Settings** lets you choose the startup page. **About** shows the version and dedication.

Open **AI models** at any time or after installing an editor. **Minimal** leaves the editors app-only. **Recommended** selects core packages based on RAM and GPU/loader detection. **Complete** includes eight packages (30.39 GB before reuse); **Custom** lets you choose individual features. Hardware estimates are guidance, not an inference benchmark. Expand a package to inspect its location and pinned sources. Check upstream terms, including Fish Audio's restrictions on commercial and hosted use.

- **Find existing** adds a package folder to local discovery. Studio also checks Sound's default package folders and the standard `C:\AI-Models` layout. New downloads go to `%LOCALAPPDATA%\OpenSchooler\Veenara\Models`; the adjacent `models-v1.json` records locations and verification metadata.
- **Verify offline** checks SHA-256 without downloading. **Set up** downloads missing assets one at a time, verifies them and prepares runtimes. Resume by selecting the same packages and choosing **Set up** again. Studio leaves damaged existing files in place: move the affected file aside and retry. Setup repeats full verification; the inventory uses size and modification times to display previous results.
- **Connect** submits one configuration job through the installed Sound editor's local Agent. Enable Sound local clients in Studio Settings. Sound's approval settings apply. Film uses this configuration through its Sound integration; standalone ComfyUI workflows have separate settings. Whisper and alignment require a common directory; Studio copies separated files into managed storage when necessary. Sound extracts verified CPU runtime archives on demand.
- **Uninstall** on an installed editor's card requests confirmation. For externally managed installs, **Uninstall in Windows** opens Installed Apps. Model storage is independent of editor installations.

Optional Rust checks: `local_models` verifies the standard local Drama, MOSS and audio.cpp installation read-only. `archives` and `runtime_install` download pinned runtime archives and cleanup assets into temporary folders. Run each by name with `-- --ignored --nocapture`.

## Install and manage local applications

Open Studio to check installations. Expand **Installation details** to see the executable, or select **Open** to start an editor. Use **Refresh** after installing or removing an application. Studio can close independently of the editors.

Studio checks Windows uninstall records and standard per-user and Program Files folders. It prefers current editions, falls back to Video Agent Studio and Audio Agent Studio, and excludes preview editions. Versions come from matching Windows registrations. Unregistered installations in default locations can appear without a version.

**Refresh** is local. **Check for updates** checks Studio and the editors for stable Windows x64 releases on GitHub. On API 403/429, Studio falls back to GitHub's public release pages. Editor downloads remain manual.

From 1.10.1, Studio checks for its own updates on startup and every six hours while open. It downloads newer stable installers to `%LOCALAPPDATA%\OpenSchooler\Veenara\StudioUpdates` and verifies the publisher signature, size and SHA-256. Choose **Restart to update** in Applications or Settings to install and relaunch. Close other Studio windows and Studio MCP clients first. Disable **Settings → Automatically download Studio updates** for manual checks only. Earlier Studio versions require one manual upgrade.

### Installers and offline use

- **Install** adds a missing application. A legacy edition can still be opened; installing the new edition does not remove the old one.
- **Update** appears for a newer trusted version. Before updating, use **Manage → Save installer** for your current version if you want to keep a rollback option.
- **Save installer** downloads without running setup. A copied installer with the exact release filename also works in `%LOCALAPPDATA%\OpenSchooler\Veenara\installers` when its signed manifest is known. A cached label indicates a size match; Studio checks the full SHA-256 before execution.
- **Repair** reinstalls the registered version when its manifest is available. This can restore a missing executable. **Uninstall** runs the registered per-user NSIS uninstaller without requesting app-data deletion. Neither operation deletes Studio's installer cache.
- **Roll back** appears when the current and an older release are cached. Studio verifies both before removing the current application, installs the previous one and attempts to reinstall the original if setup fails. This restores application binaries, not databases. Back up projects first; newer project formats may not open in older versions.

Save your work and close the editor before setup. Studio rejects running editor processes, serializes management operations across instances and checks registration and executable presence after setup. Use **Windows Settings → Apps → Installed apps** for MSI, machine-wide or unrecognized installs.

### Publishing a Studio or editor update

Studio validates ECDSA P-256 manifests with the public key in `src-tauri/releases/publisher.bin`. This is separate from Windows Authenticode. The private key is in the signing user's Windows CNG key store as `OpenSchooler.Veenara.Release.v1`, outside Git. Retain access to that Windows profile; losing it requires distributing a Studio build with a new public key. `-Initialize` is only for the original provisioning.

For each new stable `vX.Y.Z` release, sign the final Windows x64 NSIS asset and attach **both** the EXE and its adjacent `.exe.json` to the same GitHub release before publishing. Example from the Studio checkout:

```powershell
$exe = 'C:\releases\Veenara-Studio-1.11.1-Windows-x64.exe'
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

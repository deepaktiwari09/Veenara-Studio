# Veenara architecture and roadmap

**Studio coordinates the suite. Film owns the cut.** Canvas supplies stills, Motion generates footage, Forge builds objects, Worlds preserves places and their history, and Sound owns the mix. The roadmap connects these editors through versioned media and timing records so a director can replace one shot without rebuilding the episode.

**Snapshot · 1 January 2027.** “Current” describes the local repositories or explicitly identified companion releases. “Proposed” describes work to build and verify. Versions identify the baseline, not a tested compatibility matrix.

> **Studio 1.8.0 manages Motion 0.2.0**, which uses **Native Vulkan** by default (managed under **AI models → Motion models & tools**, sharing Studio's engine queue under **Motion H3**) and keeps **ComfyUI** as an optional advanced backend with a separate queue. Project sync and Motion MCP are future work. Film’s ComfyUI bridge is a separate path.

## System map

| Application | Current baseline | Owns | Boundary today |
| --- | --- | --- | --- |
| [Studio](README.md) | 1.8.0 | Installation, shared library, timing approvals, model setup and access | Manages six editors on Windows |
| [Canvas](#canvas) | 1.4.0 | Still images, selections, style references and boards | Direct Forge reference submission; file bundles for other consumers |
| [Motion](#motion) | 0.2.0 | Local H3 video generation (native Vulkan default; optional ComfyUI) | Native runs share the `Motion H3` queue; transfer rendered media manually |
| [Film](#film) | 0.96.1 local source | Scripts, shots, editorial timing, graphics and delivery | Imports media, submits trusted ComfyUI workflows and exchanges project data |
| [Forge](#forge) | 0.1.0 | Single-object geometry, UVs and materials | Accepts references and exports GLB, maps and reports |
| [Sound](#sound) | 0.16.1 | Performances, cues, stems, dubbing and mix | Exchanges audio and timeline packages; participates in Studio timing |
| [Worlds](#worlds) | 1.0.0 | World state, history, visits and continuity decisions | Shares the library; Film features depend on companion version |

**Version boundary.** Worlds documents location checks and pinned visits with Film 0.97.0, then lasting events and alternate histories with Film 0.98.0. The local Film package reports 0.96.1. Check the installed pair before offering these actions. The six-editor kit includes Motion; [its inference prerequisites](MOTION.md) are separate.

## A shot through the suite

**Current workflow.** Assemble a rough cut in Film. Design a keyframe in Canvas and export it. For a reusable object, send its image to Forge, inspect the reference, then build and export the mesh. On compatible versions, pin a Worlds visit in Film. Generate a clip separately in Motion and import a compatible MP4 or WebM into Film. Bring in the Sound mix, save both timelines and review their timing in Studio. Approving a timing map records an agreement; it does not move clips.

**Proposed workflow.** A director selects shot 12, locks its dialogue and duration, then requests a different camera angle:

1. Film snapshots the shot, approved timing revision, cast, prop and location references. Canvas can supply an endpoint; Worlds can supply a camera guide for the pinned visit.
2. Motion checks the requested inputs against the installed workflow and returns a draft take. Film compares it with the selected take at the same timeline position. Generated audio is available for audition separately.
3. If the duration differs, Film shows the discrepancy before applying a trim, hold or timing revision. A stale result stays available as an alternate if the shot changed while the job ran.
4. Approval changes only shot 12’s selected take. The original remains recoverable. Shots 11 and 13, the approved Sound mix and the world revision keep their identities and timing.

## Application roadmaps

### Studio

**Current.** Applications discovers, installs, repairs and rolls back editors. Offline kits stage verified installers. Library indexes projects, assets, saved editor records and timing history. AI models manages packages and local registrations. Transfers, engine scheduling and assistant permissions have separate controls.

**Proposed.** Extend the Motion connection and file checks with workflow validation. Let Library trace a take back to its recipe, source revisions and consumers. Show which episodes would be affected before replacing a shared reference.

**Dependencies.** Motion release metadata, a versioned capability response, compatible library migrations and a tested offline kit that still accepts older app sets. See [offline setup](OFFLINE.md) and [application management](src-tauri/src/manage.rs).

### Canvas

**Current.** Generate or edit an image, compare it with the source, save references and styles, group storyboard panels and export numbered PNGs. Selections support brush refinement, optional SAM, inpainting and foreground/background separation. Editable text and upscale produce export copies. Sending to Forge starts a reference job, not a completed mesh.

**Proposed.** Publish approved turnarounds, expression sheets, palettes, products, masks and first/last frames to a shared reference tray. Preserve input order and distinguish a subject reference from a fixed frame. Link each board panel to a Film shot; revising a panel should offer a new reference revision rather than change an approved take.

**Dependencies.** Stable asset IDs, image dimensions, crop and alpha metadata, plus [image profiles](IMAGE-PROFILES.md) and [adapter compatibility](IMAGE-ADAPTERS.md). Generated angles and relighting are visual suggestions; calibrated camera placement belongs in Worlds.

### Motion

**Current.** Motion 0.2.0 defaults to local **Native Vulkan** (`stable-diffusion.cpp` `400a530` + FFmpeg `9.1`) for **Text to Video**, **Image to Video** (first/last/both), **Video to Video** (first 2 seconds of a reference video; source audio ignored) and **References** (1–3 images). Native runs share Studio's engine queue under **`Motion H3`**, allow canceling queued or running jobs, and validate/save H.264/AAC MP4 files with local history. ComfyUI remains an optional advanced backend for **Text**, **Frames**, **References** and the optional FL2V Turbo 8-step LoRA on ComfyUI's separate queue. See [MOTION.md](MOTION.md) for paths, limits and license terms. The following table describes the broader **upstream model capabilities**. Audio reference inputs and larger multi-clip reference sets are future work.

| Direction | Required family | Proposed binding |
| --- | --- | --- |
| Generate from a description | FL2VA · `t2va` | Prompt without an image |
| Start or finish at a specific composition | FL2VA · `fl2va` | First frame, last frame or both |
| Guide appearance, action or voice | Ref2VA · `ref2va` | Ordered image, video and audio references |

Choose the family before quantization. A smaller FL2VA checkpoint cannot supply Ref2VA inputs. The [upstream H3 specification](https://huggingface.co/MiniMaxAI/MiniMax-H3) describes 4–15 second outputs at 24 fps with 32 kHz stereo audio. Ref2VA allows up to nine images, three videos and three audio clips, **12 files combined**. Each clip is 2–15 seconds; video and audio each have a separate 15-second aggregate limit. Apply stricter local limits when needed.

**Proposed.** Bind inputs to validated [ComfyUI H3 nodes](https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_extras/nodes_minimax_h3.py). Record workflow version, model files, seed, sampling settings, references and actual output properties per take. Support drafts, comparison, cancellation, recovery and explicit retry. Offer a higher-resolution regeneration separately from an upscale of an approved take. For continuation, overlap footage or share an endpoint, then check the picture seam and audio join in Film.

**Dependencies.** For the optional ComfyUI backend, probe the server, installed nodes, transformer, encoder, video/audio VAEs and optional accelerators. The local inventory found both pruned INT8 transformers and an INT8 encoder, while some templates expect NVFP4 or absent LoRAs. For ComfyUI, file presence does not establish inference support. Native Vulkan Text to Video, Image to Video and Video to Video were verified on RX 7900 XT (see [MOTION.md](MOTION.md)). Latent upscaling requires compatible latents; the upstream hosted 2K pipeline is outside the offline baseline.

### Film

**Current.** Script, Storyboard and Series tools feed a 30 fps timeline. Film supports catalog snapshots, camera and acting direction, takes, trimming, captions, graphics, audio tracks, review and FFmpeg delivery. Its [existing ComfyUI workflow binding](https://github.com/deepaktiwari09/Veenara-Film/blob/main/src/comfy.ts) substitutes `$prompt`, `$seed` and one `$reference` image name.

**Proposed.** Give the board, camera inspector and timeline one shot record. Expose framing, lens, light, movement and tempo, distinguishing measured guide data from prompt suggestions. Compare and replace individual takes. Keep titles, charts, prices, logos and calls to action editable on Film tracks. Assemble long sequences from short takes.

Add a reshoot track above the original. Start with trim, keying, grading and compositing. Later, support a selected frame range, tracked mask, before/after toggle and reversible revisions. Preserve original sound by default. Treat inferred viewpoints, recasting, motion transfer and temporal relighting as experiments until they pass the reshoot checks below.

**Dependencies.** Motion job and take exchange, FFprobe media inspection, explicit frame-rate conversion, Sound cue locks and optional Worlds guides. Masked video edits additionally need tracking, temporal inpainting and compositing; an image mask alone is insufficient.

### Forge

**Current.** Start from a prompt, isolated object image or existing mesh. Review the cutout, generate or prepare geometry, simplify, paint and inspect the GLB and material maps. Keep the original mesh: cleanup can flatten transforms and painting creates new UVs. Job folders retain parameters, map provenance and stage reports.

**Proposed.** Publish a reviewed object revision with units, bounds, pivot, orientation, material provenance and preview. Worlds places instances of that revision; Film references the placement. A rebake creates a candidate revision so existing visits keep their original appearance.

**Dependencies.** Separate Python and inference runtimes, Hunyuan3D 2.1 Shape, HunyuanPaint PBR and DINOv2 Giant for the relevant stages. Image input skips prompt-to-image generation; mesh input skips shape generation. See [Forge models](FORGE-MODELS.md).

### Sound

**Current.** Voice Lab profiles, Drama-3 speech, effects, transcription, translation, dubbing, HTDemucs background separation and multitrack editing support dialogue through delivery. Interchange packages include editable timing and full-length 48 kHz stereo PCM stems. Sound retains its own job approvals.

**Proposed.** Pin speaker, voice profile, source take and cue interval to each approved line. Audition an H3 soundtrack as a separate source; let the editor retain production dialogue, replace ambience or use the generated track. Flag drift and collisions when a picture edit changes cue boundaries. Redub one language without rebuilding picture.

**Dependencies.** Sample-accurate cue ranges, source-rate metadata, explicit resampling and a mix revision per language. Separation estimates a background bed; review speech leakage before approving a dub.

### Worlds

**Current.** Atlas, rules, simulation, people, assets, acoustics and branching history describe a place at a particular time. Compatible Film releases can pin visits and propose persistent changes. Worlds reviews the consequences and accepts, refuses or branches the event. Portable packs carry history and permitted dependencies.

**Proposed.** Build a shot guide from a pinned location, date, cast positions, Forge object revisions, camera and lighting. Export a preview and optional depth or pose guides for supported workflows. Keep exploratory blocking separate from canonical events: generating a destroyed bridge must not change the next episode’s world.

**Dependencies.** Revision-aware lookup, coordinate and unit conventions, a guide renderer and explicit continuity decisions. A rendered guide can constrain composition; it cannot guarantee generated pixels match the scene.

## Shared services and contracts

### Existing services

| Service | Current behavior | Design consequence |
| --- | --- | --- |
| [Library and recovery](src-tauri/src/library) | SQLite index, shared media, editor imports, verified backups and staged restore | Back up native editor databases and external files separately. Studio snapshots exclude those, models, settings and credentials. |
| [Universal timing](src-tauri/src/library/universal.rs) | Audio Master, Video Master or Hybrid sections; drafts and locked approvals pin source hashes | Read the approved revision explicitly. A later draft does not supersede it. |
| [Engine queue](src-tauri/src/engine.rs) | Participating Film, Sound, Worlds, native Motion H3 and Studio work shares one running ticket. Holds block new starts; abandoned owners become interrupted. | Studio can close. External ComfyUI work can continue. Reconcile outputs before retrying. |
| [Model management](src-tauri/src/models.rs) | Packages, hardware information, registered files and verification | Track installed weights separately from runtime and workflow readiness. |
| [Local assistant](src-tauri/src/mcp.rs) | Studio routes permitted tools over stdio and checks access per call | Preserve each editor’s permissions and approval rules. Approved timing is separately opt-in and read-only. |

### Proposed exchange format

Use small, versioned manifests referencing immutable media. Start with folders that can be moved and relinked; add direct app calls using the same records. The originating editor remains responsible for its editable document.

| Record | Authoritative writer | Minimum information |
| --- | --- | --- |
| Asset revision | Producing editor | Stable ID, revision, role, content hash, relative file, media properties, provenance and usage terms |
| Shot revision | Film | Project, episode, shot ID, frame interval, script and board links, reference roles, world pin, cue locks and selected take |
| Generation request | Requesting editor | Request ID, shot revision, ordered inputs, workflow and model identities, parameters, seed and requested output |
| Job and take | Executing editor | Request ID, local job ID, server prompt ID when available, state, output hashes, measured timing, warnings and parent take |
| Timing approval | Studio | Source revisions, master mode, section owners, locked ranges and approval revision |
| Continuity decision | Worlds | Visit revision, proposed event, affected entities, decision and resulting branch or revision |

**Time conversion.** Use zero-based, start-inclusive, end-exclusive intervals. Keep native timestamps and convert absolute boundaries rather than rounding each clip independently. An eight-second H3 take at 24 fps contains 192 frames. It occupies 240 Film frames and 384,000 samples per channel at Studio’s 48 kHz timing rate. Convert cadence and resample audio without changing elapsed time. Record any trim, hold or speed change separately.

**Job recovery.** Validate inputs before queueing. Keep editorial approval distinct from compute state. Persist the request before submission and reconcile the server ID after interruption. Reuse a cached take only when the recipe and input hashes match and its files verify. A retry creates a new attempt; a completed job never approves itself. Native Motion 0.2.0 holds the `Motion H3` engine ticket through inference and supports cancellation; optional ComfyUI runs remain outside the shared queue.

## Delivery phases

These phases are dependency gates, not release dates. The first useful milestone is a reversible shot replacement using files, before automated generation is required.

| Phase | Build in order | Exit test |
| --- | --- | --- |
| **1 · Portable shot** | Film shot identity and timing → Canvas reference bundle → manual Motion take import → Sound locks | Move the bundle, relink it, replace one shot and undo. Verify adjacent frames, cue positions and mix hash. |
| **2 · Motion integration** | Studio installation, native Vulkan setup and `Motion H3` scheduling (0.2.0) → capability checks → automated FL2VA and Ref2VA shot exchange, cache and recovery → opt-in automation | Test each family on AMD (Text, Image and Video modes verified on RX 7900 XT), missing dependencies, cancellation and interrupted jobs. Reopen without duplicate submission. Older kits still load. |
| **3 · Reusable production** | Reference tray → Forge revisions and Worlds guides → series, animation, reference and ad workflows | Reuse a cast and set across two episodes. Change one variant and show exactly which shots need rebuilding. |
| **4 · Controlled reshoots** | Range and mask track → tracking and compositing → optional pose, depth and temporal edits | Compare boundaries, untouched pixels before encoding, subject identity, flicker and audio sync. Disable the revision to recover the source. |
| **5 · Delivery and catalog** | Searchable local scripts and episodes → rights, previews, subtitles, stems and export manifests | Reopen a delivery pack offline, verify media and identify the approved cut, mix and sources. |

### Production workflows unlocked in phase 3

- **Reference breakdown:** detect cuts in local footage, transcribe, estimate framing and action, then show source timing beside an editable board. Lock selected beats and approve the new board before generation. Requires scene detection, speech recognition and visual analysis.
- **Drama and series:** keep source and adaptation side by side. Review extracted cast, locations and props; assign voices; split beats into shots. Connect each ending hook to its pickup and unresolved question. Track ready shots and retry failures by episode.
- **Ads and localization:** lock product images, claims and brand elements. Vary one hook, presenter, line, background or placement at a time. Reuse approved footage and render text overlays and language mixes independently.
- **Animation and explainers:** approve a turnaround, palette, shading, cadence and test shot. Use Film templates for diagrams and typography; request Motion footage only for shots that need it.

For phase 4, the audited installation lacked the optional [ControlNet Union](https://huggingface.co/alibaba-pai/MiniMax-H3-Fun-Controlnet-Union) and [pose workflow dependencies](https://huggingface.co/Comfy-Org/SDPose). Validate tracking and motion on a short test before exposing those controls. URL import, online research, account connections, publishing and marketplace operations each require separate services beyond local generation.

## Evidence and scope

The baseline uses the six local application repositories, [Studio’s integration notes](README.md), [Film](https://github.com/deepaktiwari09/Veenara-Film), [Sound](https://github.com/deepaktiwari09/Veenara-Sound) and [Worlds](https://github.com/deepaktiwari09/Veenara-Worlds) companion documentation. Two Film research notes inform the proposals:

- `docs/h3-upstream.md` distinguishes the [official H3 model families](https://huggingface.co/MiniMaxAI/MiniMax-H3), [ComfyUI weights](https://huggingface.co/Comfy-Org/MiniMax-H3) and local inventory from tested inference.
- `docs/topview-studio-audit.md` records a walkthrough of [Film Studio](https://www.topview.ai/film-studio), [Drama Studio](https://www.topview.ai/drama-studio), [Reshoot Studio](https://www.topview.ai/reshoot-studio) and related workflows. Visible controls informed the roadmap; the walkthrough did not evaluate generation quality or performance.

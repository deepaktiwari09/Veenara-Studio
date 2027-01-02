# Veenara 1.11.0 · Windows x64

The instruments of imagination. Create freely. Work locally. Own your creations.

## Start here · Windows x64

1. Extract the entire kit to a local drive. Keep the `.exe.json` manifests beside the installers. The Microsoft Edge WebView2 Runtime must already be available for a disconnected installation.
2. Run `Veenara-Studio-1.11.0-Windows-x64.exe`. Open **Applications → Offline setup → Import offline kit**. Select the extracted folder. Studio checks publisher signatures and file hashes. The manifests are separate from Windows code signing. For manual checks only, turn off **Automatically download Studio updates** in Settings.
3. Save work and close the editors. Choose **Install** or **Update** marked **Offline** for Film 0.98.0, Sound 0.16.1, Worlds 1.0.0, Forge 0.1.0, Canvas 1.7.0 and Motion 0.8.0, one at a time. Skip current installations.
4. Choose **Offline setup → Check offline setup**. A verified installer alone does not mean the editor has been installed.

Online, use **Applications → Veenara Worlds → Install** directly. Studio retrieves the public installer without a GitHub login. Open Worlds, create the example world and save it. In Film, pin a visit to a location. Studio indexes the saved visits in Library. Review proposed historical changes in Worlds. Worlds MCP is off by default; choose read or edit access in Settings.

## Motion 0.6.2

Raises Native H3 max clip duration to **`600` frames (`25.00 s`)** at `24 fps` (including MCP `maxFrames`) and adds **Extend…** to extract the exact last frame of any completed clip, generate the next segment with a new prompt, trim the seam frame, and save the combined full video as a new chainable History entry (with `48 kHz` stereo AAC audio). AI Video Upscale remains capped at `300` frames (`12.5 s`).

## Motion 0.6.1

Adds native Vulkan and CPU support for ComfyUI-packed **`w3a8_int8`**, **`w5a8_int8`**, and **`w6a8_int8`** H3 checkpoints (including `10Eros_Max_8stepTurbo_v1.0_ref2va_w3_Micro.safetensors`) via the side-by-side `stable-diffusion.cpp-400a530-wxa8-windows-vulkan` runtime installed by **Studio → AI models → Video → Set up Motion**. Upstream `stable-diffusion.cpp-400a530-windows-vulkan` stays intact for Canvas and Forge.

Install the optional shared Real-ESRGAN runtime and models in Studio before disconnecting to use AI upscaling in Motion and Canvas. See `Motion-Setup.md` for project folders, output paths, base models and Canvas image selection.

Motion 0.4.0 adds standalone headless MCP support (`--mcp`, gated in **Studio → Settings → Local assistant (MCP) → Motion · video tools** via `motion-mcp-v1.json`) with a detached `--render-job` worker and cross-process `.cancel` marker support. Motion defaults to **Native Vulkan** (no ComfyUI required) and retains optional **ComfyUI (Advanced)** support. Before disconnecting, open **AI models → Video** (also linked from **Motion models & tools** on the Motion card in **Applications**), accept the MiniMax H3 license terms, and run **Set up Motion** or **Verify Motion files** offline. Models default to `C:\AI-Models\Video\MiniMax-H3` and runtimes (`stable-diffusion.cpp-400a530-windows-vulkan` and `ffmpeg\bin`) default to `C:\AI-Models\Runtimes`. Set `VEENARA_MOTION_ROOT` to override the root. Native Vulkan jobs share Studio's engine queue under **Motion H3**.

For optional ComfyUI use, install ComfyUI and place the H3 `.safetensors` weights under `C:\AI-Models\Video\MiniMax-H3\ComfyUI` or `ComfyUI/models` (hardlinks preserve existing ComfyUI paths), start the local server and check its port and files under **Advanced · Optional ComfyUI readiness**. ComfyUI uses its own queue, separate from Studio scheduling. Older ComfyUI-only Motion installers (0.1.1) remain importable in offline kits, though **Motion 0.2.0** or later is required for shared scheduling. The kit does not contain model weights or inference runtimes. See [MOTION.md](MOTION.md).

## Canvas 1.5.1

Discovers extra local `.gguf` and `.safetensors` base models placed in `C:\AI-Models\Images`, `Images\BaseModels`, or each profile folder across all image families (including Krea 2 checkpoints such as `lustify-v10-krea-turbo-fp8.safetensors` alongside H3 `FineView v2 · Q6_K`).

## Canvas 1.5.0

Use History to sort, filter and group images. Create a project, then drag images onto it or move them with the project control. Removing a project keeps its images.

Canvas 1.4.0 adds the local FineView v2 H3 checkpoint selector (`C:\AI-Models\Images\FineView-MMh3image-v2-Q6_K.gguf` and `C:\AI-Models\minimax_h3_image_vae_fp16.safetensors` with the installed H3 encoder), optional negative prompts, per-model `Steps` (`1`–`150`) and `CFG scale` (`1`–`30`) controls with defaults, and exact integer seeds up to `9,007,199,254,740,991`.

For manual LoRAs, choose **AI models → LoRA adapters** and copy the target folder path. Place the matching `.safetensors` file directly in that folder, for example `C:\AI-Models\LoRA\Anima\`, then refresh and attach. Discovery works offline.

Use **Applications → Canvas → Canvas model setup** to select image models or verify existing weights offline. Back up the entire Canvas home, including `workspace.sqlite`, before updating.

Before going offline, install Canvas and CPython 3.12 x64. In **AI models**, select a model and choose **Set up** to prepare Python, Vulkan and the weights. **LoRA adapters** can search Hugging Face or Civitai Red while online. Download the files you need before disconnecting. Review the individual terms, including MiniMax territory restrictions, Qwen research restrictions and Anima non-commercial terms. No weights are in this kit. See `Canvas-Setup.md`.

Use **Settings → Local assistant** to control Canvas tools. Access starts off and is shared with Canvas → Connections. The image worker uses the Forge queue slot. Back up Canvas jobs and its WebView profile separately from Studio Library.

## Forge 0.1.0

Online, choose **Applications → Forge → Install**. Review `Runtime-Setup.txt` and `docs/runtime.md` in the Forge installation folder. The installer is the desktop app, not the AI runtime. Before disconnecting, provision Python 3.12, compatible AMD drivers, ROCm dependencies and, where licensed, the pinned Tencent source and separate model files. The tested GPU is the Radeon RX 7900 XT.

Use **AI models → Custom** to select Hunyuan3D Shape, Paint PBR and DINOv2 Giant. Existing files can be verified in place. Hunyuan3D 2.1 excludes the EU, UK and South Korea, including outputs. Read the licence before use. Prompt input additionally needs the local Qwen Image 2.1 profile described in `docs/reference.md` (evaluation only unless separately licensed). An image bypasses Qwen. Forge MCP is off by default.

## Work locally

- **Help:** Press F1 for the current page. Open Help to search offline or replay the tour. Click the Veenara logo to toggle the sidebar.
- **Queue:** Heavy participating jobs run one at a time, including when Studio is closed. If work is paused, resume the queue or the individual engine. Independently started external tools are outside this queue.
- **AI models:** Model weights and optional runtimes are separate from the app kit. Reuse existing local files and choose **Verify offline**. Set up missing packages while connected before going offline.
- **Library:** Save in Film or Sound and refresh. Select a card or list row to see details. Choose **Open project → Timing** to set Audio Master, Video Master or Hybrid timing. Approve a revision to lock its timing. The timing map does not automatically recut the editors.
- **Backup and recovery:** Import a verified Film portable pack for embedded media. Create and verify a backup on a separate drive. Studio backs up its shared library, not independent editor databases or external model folders.
- **Settings:** Local MCP access is optional. Existing editor approval and microphone controls still apply.

Studio stores shared data in `%LOCALAPPDATA%\OpenSchooler\Veenara`. Keep `SHA256SUMS.txt` with the extracted files.

# Veenara Motion 0.8.0 · Windows x64

[Download installer](https://github.com/deepaktiwari09/Veenara-Studio/releases/download/v1.11.0/Veenara-Motion-0.8.0-Windows-x64.exe) · [Checksums and release notes](https://github.com/deepaktiwari09/Veenara-Studio/releases/tag/v1.11.0) · [Architecture](ARCHITECTURE.md)

Use Studio 1.11.0 and Canvas 1.7.0 to share a local Prompt Library. Open a project's gallery to create timelines and export MP4s. Shift-click selects a range, Ctrl-click toggles shots, and double-click opens a shot. In Extend, choose image guidance and clear **Combine with source clip** to save the continuation separately.

**Powered by MiniMax H3.** Choose **Applications → Motion → Install** or **Update** in Studio 1.11.0, import the six-editor kit, or run the direct installer. Windows WebView2 is required. **Native Vulkan is the default engine** and needs no ComfyUI server. The installer itself contains no inference runtime, model weights or cloud credentials.

## 25-second native duration & Extend · Motion 0.6.2

- **25-second clips (`600` frames):** Native H3 generation, validation, duration picker, and MCP (`motion.generate_video` / capabilities) now support up to **`600` frames (`25.00 s` exact)** at `24 fps` on the `17k + 5` grid (e.g. `10Eros` W3 Micro at `480p` uses ~`17.1 GiB` inside the `18 GiB` budget; `Q6_K` at `480p` `600` frames exceeds `20 GiB` VRAM).
- **Extend & combine:** Click **Extend…** on any completed clip in History to extract its exact last frame, generate the next segment (up to `25.00 s`) with a new prompt, trim the duplicate boundary frame, normalize audio to `48 kHz` stereo AAC (synthesizing silence for silent clips), and save the **full combined video** as a new History entry (chainable across multiple extends). Source clips stay untouched and are protected from deletion while an extend is active.
- AI Video Upscale currently remains capped at `300` frames (`12.5 s`).

## Packed W3 / W5 / W6 model support · Motion 0.6.1

- Adds native Vulkan and CPU support for ComfyUI-packed **`w3a8_int8`**, **`w5a8_int8`**, and **`w6a8_int8`** H3 checkpoints (such as `10Eros_Max_8stepTurbo_v1.0_ref2va_w3_Micro.safetensors`) via the side-by-side `stable-diffusion.cpp-400a530-wxa8-windows-vulkan` runtime (`sd-400a530-wxa8-bin-win-vulkan-x64.zip`, with `wxa8-400a530.patch` included).
- Upstream `stable-diffusion.cpp-400a530-windows-vulkan` remains untouched for Canvas and Forge compatibility. Run **Studio → AI models → Video → Set up Motion** (or **Verify Motion files**) to install and SHA-256-verify both runtimes automatically.
- If only the upstream `400a530` runtime is present, Motion rejects packed W3/W5/W6 checkpoints before queueing with a clear message telling you to install the `wxa8` runtime or choose Default Q6_K.

## Projects, models and Canvas images · Motion 0.6.0

- Create a project with **+** beside Projects. Drop History shots on a folder or use **Move to project**. Removing a folder leaves its clips in **Unfiled**. These folders organize History without moving video files.
- Use **Trash** to restore deleted shots. For custom output folders, keep the drive connected: the video stays on that drive in `.motion-trash` until restored or permanently deleted. Changing the output folder applies to new renders.
- Click a frame or image reference and choose **Canvas Images** or **From device**. For AI upscaling, install and select a Real-ESRGAN model in Studio before using Upscale.
- Choose an H3 **Base model** independently of LoRAs. Native scans `Video\MiniMax-H3`, its `BaseModels` folder and `ComfyUI\diffusion_models`. Hybrid files such as PinkCherry can appear without FL2VA or REF2VA tags. Check the model author's supported modes. ComfyUI lists its own installed checkpoints.
- MCP: `motion.list_base_models` lists native options. Pass the exact filename as `model` to `motion.generate_video`, or omit it to use the mode default.

## History, live clock, thumbnails & analytics · Motion 0.5.0

- **Live timestamp clock & render durations:** Displays elapsed/waiting time and start time during generation, plus recorded durations and finish timestamps in History and shot metadata (legacy clips parse `DGL execution completed in … s` from `.log` files read-only).
- **FFmpeg video thumbnails:** Automatically generates `320px` JPEG thumbnails (`<id>.jpg`) on completion and lazily backfills existing MP4 clips via `ensure_thumbnail`, served over `http://motion.localhost/<id>.jpg`.
- **Sorting & grouping:** Sort History by `Newest`, `Oldest`, `Status`, `Longest`, or `Shortest`; group by `Base model`, `LoRA used`, `Resolution`, or `Steps` with per-group counts and average render times.
- **Generation Analytics modal:** Summarizes measured shots, overall average, average per step, average per video second, OLS `+s per +1s video`, and breakdown tables by resolution, base model, steps, LoRA, and duration delta.
- **Full History prefill:** Selecting a History item loads its video plus all shot settings and exact native LoRA stack/strengths (in-memory without overwriting saved defaults).

## Local assistant (MCP) · Motion 0.4.0

Enable **Studio → Settings → Local assistant (MCP) → Motion · video tools** (`Off` by default, `Read only`, or `Read and edit`). Studio delegates `motion.*` requests to `veenara-motion.exe --mcp`, gated by `%LOCALAPPDATA%\OpenSchooler\Veenara\motion-mcp-v1.json` (fail-closed on every call). Older Motion builds (< `0.4.0`) remain disabled in Studio Settings.

- **Read tools:** `motion.capabilities`, `motion.list_jobs`, `motion.get_job` (includes trailing `.log` output), `motion.list_loras`.
- **Edit tools:** `motion.generate_video` (spawns a detached headless `--render-job <id>` worker that runs through Studio's `Motion H3` queue slot; pass `adapters` from `motion.list_loras` to apply LoRAs), `motion.cancel_job` (cross-process `.cancel` marker, idempotent for terminal native jobs).

## Native Vulkan (default)

Native Vulkan runs locally using `stable-diffusion.cpp` (`400a530`), FFmpeg `9.1` and MiniMax H3 GGUF/VAE weights. Manage setup in **Studio → AI models → Video** (also reachable from **Motion models & tools** on the Motion card in **Applications**):

- **Refresh file list** performs a quick local inventory check by file size.
- **Verify Motion files** checks SHA-256 hashes offline without downloading.
- **Set up Motion** requires reviewing and accepting the MiniMax H3 terms checkbox, downloads missing or incomplete files with resume support (`.motion-part`), verifies hashes and can be canceled in the same panel. Verified FFmpeg `9.1` essentials or full binaries already on `PATH` are reused when present. Setup and verification run under Studio's **Model setup** queue slot.

### Default model and runtime layout

Default root is `C:\AI-Models`. Set the `VEENARA_MOTION_ROOT` environment variable to an absolute path and restart Studio and Motion to use another root.

| Folder | Files | Use |
| --- | --- | --- |
| `C:\AI-Models\Video\MiniMax-H3` | `minimax_h3_fl2va_pruned-Q6_K.gguf` | Text to Video and Image to Video |
| `C:\AI-Models\Video\MiniMax-H3` | `minimax_h3_ref2va_pruned-Q6_K.gguf` | Video to Video and References |
| `C:\AI-Models\Video\MiniMax-H3` | `qwen3vl_32b_minimax_h3-Q4_K_M.gguf` | All native modes |
| `C:\AI-Models\Video\MiniMax-H3` | `minimax_h3_video_vae_fp16.safetensors` | All native modes |
| `C:\AI-Models\Video\MiniMax-H3` | `minimax_h3_audio_vae_fp32.safetensors` | All native modes |
| `C:\AI-Models\Runtimes\stable-diffusion.cpp-400a530-windows-vulkan` | `sd-cli.exe` and its Vulkan DLLs | Native Vulkan inference |
| `C:\AI-Models\Runtimes\ffmpeg\bin` | `ffmpeg.exe` and `ffprobe.exe` (`9.1`) | Input decoding, H.264/AAC encoding and validation |

### Generate a shot (Native Vulkan)

- **Text to Video:** describe the subject, movement, camera, lighting and sound.
- **Image to Video:** choose a first frame, a last frame or both (PNG, JPEG or WebP).
- **Video to Video:** choose a local 2–15 second reference video (`mp4`, `mov`, `m4v`, `mkv`, `webm` or `avi`) for a reference-guided shot, not a pixel edit. Only the first 2 seconds guide visual motion (up to 48 frames at 24 fps, scaled within 960×960 preserving aspect ratio, at least 5 frames required). Source audio is ignored.
- **References:** add one to three images and refer to them by order, e.g. `A slow camera move around the vase from <Picture 1> on the table in <Picture 2>.`

Prompt tags are restricted to matching `<Picture n>` tags in **References** and `<Video 1>` in **Video to Video** (missing tags for supplied inputs are appended automatically; other `<...>` directives are rejected).

Native limits and behavior:

- **Resolution:** up to `800 × 480` landscape or `480 × 800` portrait (read-only in Native mode; use **⇄** to swap).
- **Duration:** `107`–`600` frames following `17k + 5` at 24 fps (`107`–`600` frames; about 4.46–25.00 s). The initial setting is `124` frames (about 5.17 s).
- **Sampling & seed:** fixed at `4` steps, CFG `1`, Euler sampler and a 31-bit nonnegative integer seed (`0`–`2,147,483,647`). Optional LoRAs are not used in Native mode.
- **Memory & queue:** preflight requires at least `20 GiB` available physical RAM (and stops if free RAM stays below `2 GiB` for 3 seconds). Native jobs share Studio's engine queue under **`Motion H3`**, one heavy job at a time across participating apps. Up to 16 active or queued native shots can be held at once. Both queued and running native jobs can be canceled from Motion.
- **Outputs:** `ffmpeg` encodes validated H.264 MP4 (`yuv420p`, 24 fps, `+faststart`) with stereo AAC audio (192 kbps) and writes a `.log` file beside the clip. **Open video** launches the system player; **Show in folder** locates your clip for import into Film. Motion keeps MP4s and JSON recipes, including prompts and source paths, under `%LOCALAPPDATA%\com.openschooler.veenara.motion\Clips`. Keep original input files available for reuse.

## Advanced · Optional ComfyUI backend

ComfyUI remains available as an optional engine for users who want ComfyUI workflows, larger dimensions, longer clips or the Turbo 8-step LoRA. Switch **Engine** in Motion to **ComfyUI (Advanced)**, or check readiness under **Studio → AI models → Motion models & tools → Advanced · Optional ComfyUI readiness**.

1. Start a local [ComfyUI](https://github.com/Comfy-Org/ComfyUI) installation with native MiniMax H3 video nodes. Motion only connects to `127.0.0.1` (usually port `8188`; some desktop installations use `8000`). Use a trusted local server.
2. Place [Comfy-Org H3 files](https://huggingface.co/Comfy-Org/MiniMax-H3) (`.safetensors`, not GGUF) under `C:\AI-Models\Video\MiniMax-H3\ComfyUI` or `ComfyUI/models`. Existing ComfyUI paths can be preserved with hardlinks when sharing storage. Keep the original filenames:

| Folder | File | Use |
| --- | --- | --- |
| `diffusion_models` | `minimax_h3_fl2va_pruned_int8_convrot.safetensors` | Text and Frames |
| `diffusion_models` | `minimax_h3_ref2va_pruned_int8_convrot.safetensors` | References |
| `text_encoders` | `qwen3vl_32b_minimax_h3_int8_convrot.safetensors` | All ComfyUI modes |
| `vae` | `minimax_h3_video_vae_int8_convrot.safetensors` and `minimax_h3_audio_vae_fp32.safetensors` | All ComfyUI modes |
| `loras` | `minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors` | Optional 8-step Text/Frames sampler |

3. Refresh in Motion and select a mode: **Text**, **Frames** (first, last or both) or **References** (1–3 images). **Video to Video** requires Native Vulkan. Input images must be PNG, JPEG or WebP (up to 32 MiB each); Motion uploads copies to the local ComfyUI input directory.
4. Size controls accept multiples of 32 (`256`–`2048`), frame counts follow `17k + 5` from `107` to `362` at 24 fps, and base sampling uses 20 steps (or 8 steps with the optional FL2V Turbo LoRA for Text/Frames). ComfyUI uses its own queue, separate from Studio's **`Motion H3`** slot. Cancel in Motion only removes a waiting ComfyUI job by ID; use ComfyUI to stop already-running work. Closing Motion leaves ComfyUI jobs running; reopen the shot in **History** on the original port before clearing ComfyUI history. Saved MP4s (up to 1 GiB each) and JSON recipes are stored in `%LOCALAPPDATA%\com.openschooler.veenara.motion\Clips`; ComfyUI also keeps its input copies and original outputs.

Stop other heavy workloads before starting either engine. Detection of files or nodes does not guarantee a given GPU can run inference.

**Verification scope:** automated unit tests, packaged UI checks, and live RX 7900 XT Vulkan runs passed for **Text to Video** (`640×384`, 22 frames in 42.8 s; `800×480`, 107 frames in 178.7 s), **Image to Video** (`640×384`, 22 frames in 46.1 s) and **Video to Video** (`640×384`, 22 frames in 104.1 s, `ref2va` Q6_K), each producing validated H.264 MP4 output with non-silent stereo AAC audio. **References** shares `ref2va` Q6_K and passed unit checks but was not separately GPU-timed in this run. The optional ComfyUI backend passed workflow/fixture validation without live ComfyUI GPU inference. See the [MiniMax H3 license](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE) before use. The license excludes the US, EU, UK and South Korea, including output use. Clearly disclose AI generation when sharing publicly. Review additional terms for commercial use, hosted services and adapters.

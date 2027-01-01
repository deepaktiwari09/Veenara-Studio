# Veenara Motion 0.1.1 · Windows x64

[Download installer](https://github.com/deepaktiwari09/Veenara-Studio/releases/download/v1.7.4/Veenara-Motion-0.1.1-Windows-x64.exe) · [Checksums and release notes](https://github.com/deepaktiwari09/Veenara-Studio/releases/tag/v1.7.4) · [Architecture](ARCHITECTURE.md)

**Powered by MiniMax H3.** Choose **Applications → Motion → Install** or **Update** in Studio 1.7.4, import the six-editor kit, or run the direct installer. Windows WebView2 and a working local [ComfyUI](https://github.com/Comfy-Org/ComfyUI) installation with native MiniMax H3 video nodes are required. The installer contains no runtime for inference, model weights or cloud credentials.

## Connect the engine

1. Start ComfyUI on this computer. Confirm the native H3 templates load. For offline use, prepare the runtime and models first.
2. Use [Comfy-Org H3 files](https://huggingface.co/Comfy-Org/MiniMax-H3) in ComfyUI's `models` folders. Existing installations pointing to a shared model directory work too. Examples below use INT8 ConvRot. This first release uses `.safetensors` and native ComfyUI loaders, not the separate GGUF/Vulkan workflow.

| Folder | File | Use |
| --- | --- | --- |
| `diffusion_models` | `minimax_h3_fl2va_pruned_int8_convrot.safetensors` | Text and Frames |
| `diffusion_models` | `minimax_h3_ref2va_pruned_int8_convrot.safetensors` | References |
| `text_encoders` | `qwen3vl_32b_minimax_h3_int8_convrot.safetensors` | All modes |
| `vae` | `minimax_h3_video_vae_int8_convrot.safetensors` and `minimax_h3_audio_vae_fp32.safetensors` | All modes |
| `loras` | `minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors` | Optional 8-step Text/Frames sampler |

3. In Motion, enter the local port shown by ComfyUI (usually 8188; some desktop installations use 8000) and refresh. Motion only connects to `127.0.0.1`. Use a trusted local server. Missing nodes mean you need a compatible ComfyUI build; missing files mean the server cannot see matching filenames. Keep the original file names.

## Generate a shot

- **Text:** describe the subject, movement, camera, lighting and sound.
- **Frames:** choose a first frame, last frame or both. Motion uploads a copy to the local ComfyUI input directory.
- **References:** add one to three images and refer to them by order, e.g. `A slow camera move around the vase from <Picture 1> on the table in <Picture 2>.` Input images must be PNG, JPEG or WebP, up to 32 MiB each.

Choose a seed, size and duration. The initial 800 × 480 setting uses 124 frames (about 5.17 seconds). Frame counts follow `17k + 5` from 107 to 362 at 24 fps. The size controls accept multiples of 32; large settings can exhaust memory. Base sampling uses 20 steps. Stop other heavy workloads before starting. The transformer and encoder are large; detection does not guarantee a given GPU can run them.

Select **Generate video**. Motion tracks the selected job. Cancel only removes a waiting job by ID; use ComfyUI for already-running work. Closing Motion leaves ComfyUI jobs running. Reopen the shot in **History** to resume tracking on the original port before clearing ComfyUI history. If the connection drops during submission, check the server queue before retrying.

Motion requests H.264 MP4 with generated stereo audio. **Open video** launches the system player; **Show in folder** locates your clip for import into Film. Motion keeps MP4s (up to 1 GiB each) and JSON recipes, including prompts and source paths, under `%LOCALAPPDATA%\com.openschooler.veenara.motion\Clips`. ComfyUI also keeps its input copies and original outputs. Keep the original images available for reuse.

**Verification scope:** native ComfyUI workflow validation and fixture output transfer, not a GPU inference or quality benchmark. See the [MiniMax H3 license](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE) before use. The license excludes the US, EU, UK and South Korea, including output use. Clearly disclose AI generation when sharing publicly. Review additional terms for commercial use, hosted services and adapters.

# Forge models on Windows

In Studio, choose the parent directory or an individual named package and **Verify**
to register existing files in place. For the local reference installation the parent
is `C:\Projects\Games\models`. No model, Python code or checkpoint is executed by
verification. Studio checks the byte length and SHA-256 of every listed file, including
Paint's nested configs, tokenizer and Python modules. Inventory uses cached file
timestamps and sizes; verify again after changing a source or before loading untrusted
files. Unlisted files are not covered.

| Package ID and directory | Files | Bytes | Use |
| --- | ---: | ---: | --- |
| `hunyuan3d-dit-v2-1` | 2 | 7,366,391,846 | Shape |
| `hunyuan3d-paintpbr-v2-1` | 19 | 6,887,587,640 | Paint PBR |
| `dinov2-giant` | 3 | 4,546,006,416 | Required alongside Paint; select separately |

`src-tauri/models.json` pins each Hugging Face resolve URL to a commit. Studio checks
the registered path first, then `%LOCALAPPDATA%\OpenSchooler\Veenara\Models\<id>`,
configured sources and shared locations, then the Games reference tree. Only the
managed directory receives downloads. A missing or incomplete external tree is never
patched in place. A same-size corrupt file fails verification; it isn't overwritten.

## Forge resolution

`VEENARA_FORGE_MODELS`, when set, points
to their **parent**, overriding all Studio records. Otherwise Forge's `forge/jobs.py`
looks up existing folders by directory name in
`%LOCALAPPDATA%\OpenSchooler\Veenara\models-v1.json` (`verified.<id>.folder`) and
falls back to the managed `Models` directory. `VEENARA_FORGE_HOME` controls the
runtime/job home, not the managed model directory. For split installations,
the supervisor passes each package's resolved folder to its worker. Forge's
presence checks alone do not establish file integrity.

## Runtime and terms

Use Forge's separate Windows Python 3.12 / PyTorch ROCm 7.2.1 environment and a
supported Radeon and driver. Check `torch.version.hip` and `torch.cuda.is_available()`
in that environment. Vulkan availability does not establish ROCm support.
[Tencent's estimates](https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1#readme)
are 10 GB VRAM for Shape, 21 GB for Paint and 29 GB combined. Forge's staged
execution and CPU baking can change peak memory. RAM and VRAM values are guidance.

Exclude `optional` packages from all presets and Sound connections. Studio prompts
before each optional download or resume. Review the
[Tencent license and acceptable use policy](https://huggingface.co/tencent/Hunyuan3D-2.1/blob/0b94677654c57bb9a6b6845cd7b704ccf551d327/LICENSE)
before downloading or using existing files. The grant excludes the EU, UK and
South Korea, including use and display of outputs. Section 4 requires separate
authorization above one million monthly active users across products and services
in the calendar month preceding release. Sections 3 and 5 cover distribution,
notices and restrictions on improving other AI models. Review the
[third-party notices](https://huggingface.co/tencent/Hunyuan3D-2.1/blob/0b94677654c57bb9a6b6845cd7b704ccf551d327/Notice.txt).
[DINOv2 Giant](https://huggingface.co/facebook/dinov2-giant/tree/611a9d42f2335e0f921f1e313ad3c1b7178d206d)
is Apache-2.0. Download consent does not authorize Forge inference or install the runtime.

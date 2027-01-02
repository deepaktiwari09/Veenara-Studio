# Optional text-to-image profiles

`src-tauri/image-profiles.json` and `Veenara-Canvas/canvas/image_profiles.json` must be byte-identical. Install each `files[].name` relative to `Images/<id>/`. Resolve `inputs` against that same directory and pass `args` as separate CLI arguments. The profiles use Euler and the [model-specific scheduler defaults](https://github.com/leejet/stable-diffusion.cpp/blob/400a530/examples/common/common.cpp). RAM values are planning estimates, not measured requirements.

## Recipes at stable-diffusion.cpp `400a530`

The table records original upstream recipes. The packaged `args` now use Veenara Balanced: MOSS 30/3, Anima 10/1, Qwen 25/1, Krea 8/1, Klein 4/1. Canvas resolves the actual schedule from its bundled `sampling.json` and native dimensions. Sizes count only the listed files.

| Model | Encoder and VAE | Steps / CFG | Bytes |
| --- | --- | --- | ---: |
| [MOSS-Image-SFT Q6_K](https://github.com/leejet/stable-diffusion.cpp/blob/400a530/docs/models/moss_image.md) | Qwen3.5 9B Q4_K_M, external Base tokenizer, FLUX.2 VAE | [20 / 3](https://github.com/leejet/stable-diffusion.cpp/blob/400a530/dgl-templates/moss_image/moss-image-sft-txt2img.dgl) | 10,590,367,977 |
| [Krea 2 Turbo INT8 convrot](https://github.com/leejet/stable-diffusion.cpp/blob/400a530/docs/models/krea2.md) | Qwen3-VL 4B Instruct Q4_K_M, Wan 2.1 VAE | [8 / 1](https://github.com/leejet/stable-diffusion.cpp/blob/400a530/dgl-templates/krea2/krea2-turbo-txt2img.dgl) | 16,243,783,478 |
| [Anima Turbo v1.2b](https://github.com/leejet/stable-diffusion.cpp/blob/400a530/docs/models/anima.md#anima-turbo) | Qwen3 0.6B Base, Qwen Image VAE | [8 / 1](https://huggingface.co/circlestone-labs/Anima) | 5,628,171,998 |
| [FLUX.2 Klein 4B Q8_0](https://github.com/leejet/stable-diffusion.cpp/blob/400a530/docs/models/flux2.md) | Qwen3 4B Q4_K_M, FLUX.2 VAE | [4 / 1](https://github.com/leejet/stable-diffusion.cpp/blob/400a530/dgl-templates/flux2/flux2-klein-4b-txt2img.dgl) | 7,134,122,044 |
| [Qwen-Image-2.1 Q6_K](https://github.com/leejet/stable-diffusion.cpp/blob/400a530/docs/models/qwen_image_2.1.md) | Qwen3-VL 8B INT8 convrot, dedicated 2.1 BF16 VAE | [20 / 6](https://github.com/leejet/stable-diffusion.cpp/blob/400a530/dgl-templates/qwen_image_2.1/qwen-image-2-1-txt2img.dgl) | 15,863,302,800 |

These presets target generation from text. They do not install editing LoRAs, separate vision projectors or prompt enhancers. MOSS needs the external tokenizer even for text. Qwen uses the standard model, not Turbo; its VAE cannot be replaced with Anima's. The local `Qwen-Image-2.1-GGUF-Q6_K/PACKAGE.json` records a prior evaluation on `5a1ba5d`, not a test on this revision. Its documentation files are not runtime inputs.

## Terms and verification

- [MOSS SFT](https://huggingface.co/OpenMOSS-Team/MOSS-Image-SFT) and [distilled Klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) are Apache-2.0. Klein uses the public 4B repack's VAE, not a gated dev download.
- [Krea Turbo](https://huggingface.co/krea/Krea-2-Turbo) is gated upstream. The public [Comfy-Org repack](https://huggingface.co/Comfy-Org/Krea-2) carries the [Krea 2 Community License](https://huggingface.co/Comfy-Org/Krea-2/blob/588feaf955b08b9ac4723eeb751752ab045dba71/LICENSE.pdf). Commercial use at or above $1 million trailing 12-month revenue requires an enterprise license (§2.3, including common control). Content filtering, acceptable use and applicable disclosure requirements apply (§4).
- [CircleStone's license](https://huggingface.co/circlestone-labs/Anima/blob/1bb9a04f43992ebb2ad28bcdb79bf14fc6ddf101/LICENSE.md) restricts model use to non-commercial, non-production purposes. The [model card](https://huggingface.co/circlestone-labs/Anima#license) distinguishes commercial use of outputs and identifies NVIDIA derivative terms.
- [Qwen Research License](https://huggingface.co/Qwen/Qwen-Image-2.1/blob/d26bb61231c349cf6b7896fa83353113880e1ba3/LICENSE): research/evaluation only without separate commercial permission.

For each URL, the Hugging Face API `GET /api/models/<repo>/revision/<commit>?blobs=true` exposes `siblings[].rfilename`, `size` and `lfs.sha256`. Check the pinned `resolve` URL anonymously with `HEAD` and compare `X-Linked-Size` and `X-Linked-ETag` before following the CDN redirect. All 16 entries were checked against public metadata; the three installed Qwen files were also hashed locally. No weights were fetched or inference run during this check.

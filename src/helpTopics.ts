export const sections = [
  "Applications",
  "Library",
  "AI models",
  "Queue",
  "Settings",
  "About",
] as const;
export type Section = (typeof sections)[number];

type Guide = { title: string; keywords: string; steps: string[] };
function guide(title: string, keywords: string, ...steps: string[]): Guide {
  return { title, keywords, steps };
}

export const topics: Record<Section, Guide[]> = {
  Applications: [
    guide(
      "Open Film, Sound, Worlds, Forge or Canvas",
      "launch start video audio editing",
      "Choose Worlds for places, people and history. Choose Film for storyboards, animation and video. Choose Sound for voices, effects and mixing.",
      "For Canvas, choose Canvas model setup for Ming or MiniMax. Install Python 3.12 and follow docs/setup.md in the Canvas installation folder to prepare the runtime.",
      "Select Open on the editor card. If the editor is already running in the background, Studio brings it back.",
      "You can also start any editor directly. Studio does not need to stay open.",
    ),
    guide(
      "Install the offline kit",
      "zip windows webview2 signature manifest internet setup",
      "Extract the entire Windows x64 kit to a local drive. Keep all .exe.json manifests beside their installers. A disconnected PC needs the WebView2 Runtime already installed.",
      "Open Offline setup → Import offline kit and select the extracted folder. Studio verifies publisher signatures and file hashes before caching the installers.",
      "Close the editors. Choose Install or Update marked Offline for each editor, one at a time. Model weights are separate.",
    ),
    guide(
      "Check offline setup",
      "missing damaged cache offline readiness repair",
      "Choose Offline setup → Check offline setup to check editors, installers, the library index, model records and queue without downloading anything.",
      "A cached installer is not an installed editor. If a file is damaged, import the complete kit again to replace it.",
      "For a full file check, use Library → Storage details → Verify library or Verify offline in AI models.",
    ),
    guide(
      "Get updates and save installers",
      "github online download refresh versions",
      "Refresh checks this PC. Check for updates looks up stable releases on GitHub.",
      "Open Manage and choose Save installer to download a verified copy without running setup.",
      "Save your work and close the editor before choosing Update. Check the version and download size before confirming.",
    ),
    guide(
      "Repair, roll back or uninstall",
      "remove reinstall downgrade previous version",
      "Open Manage under the editor. Repair reinstalls the same version. Roll back needs cached copies of both versions. Back up first: older apps may not read newer projects.",
      "Uninstall removes the application and keeps its data. Confirm only after saving and closing the editor.",
      "For installations managed outside Studio, use Uninstall in Windows. Review any data removal options there.",
    ),
  ],
  Library: [
    guide(
      "Find saved projects and revisions",
      "history automatic discovery sync missing film sound database",
      "Save in Film or Sound, then return to Library and select Refresh. Studio reads saved editor records into one shared library.",
      "Search Projects by name. Select a project and choose Open project. In Library → History, select a saved record to export it from the right panel.",
      "If an item is missing, check that it was saved in the current Windows account. Use Recheck sources to scan again.",
    ),
    guide(
      "Switch between cards and lists",
      "thumbnail preview layout inspector sidebar",
      "Use the grid or list button beside the Library tabs. Studio remembers separate choices for Projects and Assets.",
      "Project covers use a linked image or video when available. Supported photos and video clips up to 24 MiB preview locally. Other items use illustrated covers.",
      "Select a card, row or history entry to see details on the right. Close with × or Escape.",
    ),
    guide(
      "Import, search and share files",
      "assets duplicates deduplicate unlink assign export copy hash sha256",
      "Choose Assets or open a project’s Files view, then Import files. Studio stores a copy and reuses identical content.",
      "Search by filename. Select a file to assign it to projects or inspect its SHA-256 hash in the right panel.",
      "Unchecking a project keeps the file in All assets. Export copy writes a verified copy outside the library.",
    ),
    guide(
      "Create a project and choose timing",
      "universal projects audio video master timeline sync",
      "Open a project or choose New project, enter a name and select Create project. Open Timing to pick saved Film and Sound timelines.",
      "Audio Master preserves the exact mix length and rounds picture up to the final frame. Video Master uses the cut length and shows how much the audio differs.",
      "The timing plan describes the target. Make the actual edits in Film and Sound.",
    ),
    guide(
      "Split Hybrid timing into sections",
      "owner frames samples 30 fps 48 khz end",
      "Select both timelines and choose Hybrid. Add a section, choose its timing owner and enter its end frame.",
      "An end of 30 means frames 0–29. The next section starts at 30. Each frame spans 1,600 samples at 48 kHz.",
      "Use increasing end frames. Each owner must cover its section. End the last section at the displayed final frame.",
    ),
    guide(
      "Approve timing or restore a draft",
      "revision history locks source changed export json",
      "Review timing cues and duration differences. Save draft keeps an editable revision. Approve timing locks the plan to the selected source versions.",
      "If an editor changes, start a new draft to review the latest sources. The previous approval remains in history.",
      "Open the project’s History to export JSON or restore an earlier revision as a draft. The JSON describes timing and references, not the media files.",
    ),
    guide(
      "Include embedded Film media",
      "portable pack vagent missing external references",
      "In Film, use Collect and verify portable pack.",
      "In Library, open History beside Assets and choose Import Film pack. Select the .vagent file.",
      "Check for remaining external media references before creating a backup.",
    ),
    guide(
      "Verify and back up the library",
      "backup recovery storage corruption integrity damaged files",
      "Save editor work, refresh Library and import any needed Film packs. Verify library checks the index and stored files.",
      "Open Backup & recovery → Create backup and select a local destination, ideally another drive. Keep the entire dated folder together.",
      "Choose Verify backup on that folder. Backups include shared media, records, projects and timing history. External media, editor databases, models and settings are separate.",
    ),
    guide(
      "Restore a backup or undo a restore",
      "rollback broken index recovery previous library",
      "Under Backup & recovery choose Restore backup, even if the current index cannot open. Select the trusted folder containing veenara-backup.json. Allow space for a complete copy.",
      "Review the verification summary. Confirm to replace the whole shared library, not merge it. Editor databases stay separate.",
      "To undo, choose Restore backup and select the retained Previous-Library folder shown after restoration. It must pass verification.",
    ),
  ],
  "AI models": [
    guide(
      "Choose a setup profile",
      "minimal recommended complete custom hardware GPU RAM Vulkan disk",
      "Minimal selects no models. Recommended chooses supported core packages based on this PC. Complete selects all standard packages. Choose optional Canvas and Forge models individually under Custom.",
      "Canvas: select MiniMax H3 for image generation and edits, or Ming for transparent images. Choose Verify offline for local files or Set up for missing files. Both editors use C:\\AI-Models\\Images by default. For a different root, set VEENARA_FORGE_AI_ROOT and restart Studio and the editors.",
      "Install Canvas 1.2+ and Python 3.12 x64. Set up prepares the Python environment and shared Vulkan engine. Qwen-Image 2.1, MOSS-Image, Krea 2, Anima and FLUX.2 Klein 4B are optional text-to-image profiles. Review each license before downloading.",
      "Open LoRA adapters, select a target model and search Hugging Face or Civitai Red. Review the source and license before downloading. Attach up to four files per model and adjust strength in Studio or Canvas. MCP Edit allows provider queries, downloads and changes to the saved stack.",
      "Check the download total, available memory and free space. Required runtimes are selected automatically.",
      "Open System details for hardware and storage. Open a package’s Details for license, requirements and sources.",
    ),
    guide(
      "Choose a model for a task",
      "drama 3 moss sfx whisper nemotron qwen hy mt translation seed vc audio.cpp",
      "Use Drama 3 for speech, MOSS for sound effects, and Whisper for transcription. Alignment matches speech to text and also needs Whisper.",
      "Use HY-MT for translation, Audio cleanup for noisy recordings and Seed-VC for voice conversion.",
      "Some packages need the audio.cpp runtime. Check each package’s CPU or Vulkan requirements.",
    ),
    guide(
      "Set up optional Forge models",
      "Hunyuan3D Shape Paint PBR DINOv2 Giant ROCm VRAM Tencent license",
      "Choose Shape for meshes or Paint PBR for textures. Select DINOv2 Giant separately for Paint. Keep their folders together under one parent.",
      "Allow about 10 GB VRAM for Shape, 21 GB for Paint or 29 GB combined. On AMD, check PyTorch ROCm support in Forge’s separate runtime.",
      "Review Tencent’s terms in Details before use. The EU, UK and South Korea are excluded, including use and display of outputs. Studio asks before each optional download or resume. Verify offline checks existing files without downloading.",
    ),
    guide(
      "Reuse or verify existing models",
      "find existing files found locally checksum offline folder",
      "Choose Find existing and select the local folder containing your model files. Select the packages to check.",
      "Found locally means Studio recognizes the files. Choose Verify offline to check their contents without downloading.",
      "Verified files can be reused in place. If verification fails, check the package folder and version before replacing files.",
    ),
    guide(
      "Download, pause and resume",
      "set up install interrupted progress space",
      "Select the packages and choose Set up. Studio downloads missing files and verifies them one at a time.",
      "Choose Pause to stop a transfer. Select the same packages and choose Set up again to resume.",
      "If setup is waiting, check Queue. If space is low, select fewer packages or free disk space.",
    ),
    guide(
      "Connect models to Sound",
      "configuration agent local clients film approval disabled",
      "Install Sound. In Settings → Local assistant (MCP), enable Sound local clients if you want to send configuration jobs.",
      "Verify the package and its runtime. Choose Connect beside the verified package, then review the job in Sound.",
      "Film uses these tools through its Sound integration. Separate ComfyUI workflows have their own settings.",
    ),
  ],
  Queue: [
    guide(
      "See what is running",
      "jobs activity status progress export render serial",
      "Film 0.96.1, Sound 0.16.1 and Worlds 1.0.0 or later share one slot for heavy work. The oldest eligible waiting job starts next, even with Studio closed.",
      "A percentage appears only when the engine reports progress. Completed jobs appear under History. Failed or interrupted jobs appear separately.",
      "Older editors and separately launched external tools do not participate in this queue.",
    ),
    guide(
      "Pause or resume work",
      "stuck busy hold waiting blocked setup",
      "Pause queue holds new work. The running job can finish. Choose Resume queue to allow waiting jobs to start.",
      "Expand Manage engines to pause or resume one engine. Other engines can still run. Holds persist across restarts.",
      "If setup or backup reports a busy queue, wait for the active job to finish and check both pause controls before retrying.",
    ),
    guide(
      "Cancel or recover a job",
      "failed interrupted crash restart stop",
      "Choose Cancel beside a waiting job. To stop a running task, use the editor that started it.",
      "Interrupted jobs are not replayed automatically. Check the output and any external process before starting the job again.",
    ),
  ],
  Settings: [
    guide(
      "Choose a startup page",
      "home sidebar navigation default collapse expand",
      "Use Open Studio on to select Applications, Library, AI models or Queue for the next launch.",
      "Select the Veenara logo to collapse or expand the sidebar. Hover over an icon to see its name.",
    ),
    guide(
      "Connect a local assistant with MCP",
      "agent integration configuration json stdio permissions revoke",
      "MCP lets a local assistant call tools in Studio and the editors. Under Local assistant (MCP), enable only the tools you want to share.",
      "Worlds, Forge and Canvas have independent access levels. Canvas shares this choice with Connections in its own window. Read includes prompts across all Canvas projects.",
      "Expand Connect your assistant. Copy the configuration into your client’s MCP settings and reconnect to refresh the tool list.",
      "Studio’s window can stay closed. Turn a switch off to revoke that access. Use Check status to refresh editor availability.",
    ),
    guide(
      "Control editor access and approvals",
      "film live tools sound local clients microphone automatic permission",
      "Film live tools allows connected clients to read and edit Film projects. Sound local clients uses Sound’s own access switch.",
      "Sound’s job approval and microphone permissions still apply. Enabling a connection does not grant microphone access.",
      "Launch editors minimized when needed lets Studio start editors for requests. Use Open on the Applications page to bring an editor back.",
    ),
    guide(
      "Share approved timing only",
      "mcp project drafts private list_projects project_timing",
      "Enable Approved project timing to let local clients list projects with approvals and read the latest approved timing map and asset references.",
      "Newer drafts remain private through these tools. Film live tools and Sound local clients are separate permissions.",
    ),
    guide(
      "Find local storage",
      "disk location files folder paths localappdata",
      "Studio stores shared files under %LOCALAPPDATA%\\OpenSchooler\\Veenara. Library contains shared content. Models holds managed downloads. Installers are cached separately.",
      "Settings → Storage shows the model download folder. Existing verified models may stay elsewhere. Use Library backup and recovery to copy shared projects.",
    ),
  ],
  About: [
    guide(
      "Use Help and replay the welcome tour",
      "help shortcut start onboarding walkthrough tutorial skip",
      "Press F1 or select the question mark for the current page. Choose Help in the sidebar for all topics.",
      "Search by feature, task or error. Search covers every section and works offline.",
      "Choose Welcome tour in Help to replay it. Skip or finish to dismiss it. Close Help to return to your work.",
    ),
    guide(
      "Find the Studio version",
      "OpenSchooler Veenara Saraswati about release",
      "Choose About at the bottom of the sidebar for the Studio version and dedication. The editor versions are listed separately on Applications.",
      "Veenara by OpenSchooler is dedicated to Maa Saraswati, goddess of knowledge, wisdom, music and creative expression.",
    ),
  ],
};

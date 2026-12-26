# Veenara 1.1.0 by OpenSchooler

The instruments of imagination. Create freely. Work locally. Own your creations.

## Start here · Windows x64

1. Extract the entire kit to a local drive. Leave both `.exe.json` manifests next to the Film and Sound installers. The Microsoft Edge WebView2 Runtime must already be available for a disconnected installation.
2. Run `Veenara-Studio-1.1.0-Windows-x64.exe`. Take the welcome tour or skip it. Open **Applications → Offline setup → Import offline kit**. Select the extracted folder. Studio checks publisher signatures and file hashes. The manifests are separate from Windows code signing.
3. Save work and close the editors. Choose **Install** or **Update** marked **Offline** for Film 0.96.1, then Sound 0.16.1. Wait for each to finish. If both are already installed, skip this step.
4. Choose **Offline setup → Check offline setup**. Both installed versions should support shared scheduling. A verified installer alone does not mean the editor has been installed.

## Work locally

- **Help:** Press F1 for the current page. Open Help to search offline or replay the tour. Click the Veenara logo to toggle the sidebar.
- **Queue:** Heavy participating jobs run one at a time, including when Studio is closed. If work is paused, resume the queue or the individual engine. Independently started external tools are outside this queue.
- **AI models:** Model weights and optional runtimes are separate from the app kit. Reuse existing local files and choose **Verify offline**. Set up missing packages while connected before going offline.
- **Library:** Save in Film or Sound and refresh. Select a card or list row to see details. Choose **Open project → Timing** to set Audio Master, Video Master or Hybrid timing. Approve a revision to lock its timing. The timing map does not automatically recut the editors.
- **Backup and recovery:** Import a verified Film portable pack for embedded media. Create and verify a backup on a separate drive. Studio backs up its shared library, not independent editor databases or external model folders.
- **Settings:** Local MCP access is optional. Existing editor approval and microphone controls still apply.

Studio stores shared data in `%LOCALAPPDATA%\OpenSchooler\Veenara`. Keep `SHA256SUMS.txt` with the extracted files.

$ErrorActionPreference='Stop'
$studio=Split-Path $PSScriptRoot
foreach($editor in 'Veenara-Film','Veenara-Sound'){
  $root=Join-Path (Split-Path $studio) $editor
  Copy-Item "$studio/src-tauri/src/engine.rs" "$root/src-tauri/src/engine.rs"
  Copy-Item "$PSScriptRoot/engine_client.rs" "$root/src-tauri/src/engine_client.rs"
  Copy-Item "$PSScriptRoot/engine.ts" "$root/src/engineQueue.ts"
}

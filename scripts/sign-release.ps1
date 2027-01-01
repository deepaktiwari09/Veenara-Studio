param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$Output,
    [switch]$Initialize
)
# Publisher only. Never ship the private signing key with the launcher.
$ErrorActionPreference = 'Stop'
$file = Get-Item -LiteralPath $Installer
if ($file.Name -cnotmatch '^Veenara-(Film|Sound|Worlds|Forge|Canvas|Motion)-(\d+\.\d+\.\d+)-Windows-x64\.exe$') {
    throw 'Expected a Veenara Film, Sound, Worlds, Forge, Canvas or Motion release installer'
}
$keyName = 'OpenSchooler.Veenara.Release.v1'
$public = Join-Path $PSScriptRoot '..\src-tauri\releases\publisher.bin'
if ($Initialize) {
    if ((Test-Path $public) -or [Security.Cryptography.CngKey]::Exists($keyName)) { throw 'Key already provisioned' }
    $key = [Security.Cryptography.CngKey]::Create([Security.Cryptography.CngAlgorithm]::ECDsaP256, $keyName)
    New-Item -ItemType Directory (Split-Path $public) -Force | Out-Null
    $blob = $key.Export([Security.Cryptography.CngKeyBlobFormat]::EccPublicBlob)
    [IO.File]::WriteAllBytes($public, [byte[]](@(4) + $blob[8..71]))
} else {
    $key = [Security.Cryptography.CngKey]::Open($keyName)
}
$signer = [Security.Cryptography.ECDsaCng]::new($key)
try {
    $blob = $key.Export([Security.Cryptography.CngKeyBlobFormat]::EccPublicBlob)
    if (([byte[]](@(4) + $blob[8..71]) -join ',') -ne ([IO.File]::ReadAllBytes($public) -join ',')) {
        throw 'Signing key does not match Studio'
    }
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName).Hash.ToLowerInvariant()
    $text = "veenara-v1`n$($file.Name)`n$($file.Length)`n$hash`n"
    $signature = $signer.SignData([Text.Encoding]::UTF8.GetBytes($text), [Security.Cryptography.HashAlgorithmName]::SHA256)
    @{file=$file.Name; size=$file.Length; sha256=$hash; signature=$signature} |
        ConvertTo-Json -Compress | Set-Content -LiteralPath $Output -Encoding ascii
} finally {
    $signer.Dispose()
    $key.Dispose()
}

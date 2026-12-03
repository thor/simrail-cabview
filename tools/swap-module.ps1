# Swap a SimRail screen module for a locally built copy (an instrumented build
# from tools/instrument.mjs), or restore the original.
#
#   .\tools\swap-module.ps1 -Module traxx_renderer -Tap build\traxx_renderer.instrumented.wasm
#   .\tools\swap-module.ps1 -Module traxx_renderer -Restore
#
# The original is kept next to it as <module>.wasm.orig. Steam's "Verify
# integrity of game files" also restores it.
param(
    [Parameter(Mandatory)] [string] $Module,
    [string] $Tap,
    [switch] $Restore,
    [string] $Screens = 'E:\SteamLibrary\steamapps\common\SimRail\SimRail_Data\StreamingAssets\screens'
)
$ErrorActionPreference = 'Stop'

$target = Join-Path $Screens "$Module.wasm"
$backup = "$target.orig"
if (-not (Test-Path $target)) { throw "No such module: $target" }

if ($Restore) {
    if (-not (Test-Path $backup)) { throw "No backup at $backup" }
    Move-Item -Force $backup $target
    Write-Host "Restored $target"
    return
}

if (-not $Tap) { throw 'Pass -Tap <file.wasm> or -Restore' }
if (-not (Test-Path $backup)) { Copy-Item $target $backup }
Copy-Item -Force $Tap $target
Write-Host "Installed $Tap as $target (original: $backup)"

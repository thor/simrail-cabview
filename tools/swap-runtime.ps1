# Install the proxy runtime DLL (native/runtime-proxy, docs/bus-hook.md) into
# SimRail, or restore the original.
#
#   .\tools\swap-runtime.ps1            # install target\release build
#   .\tools\swap-runtime.ps1 -Restore
#
# The original is kept next to it as libsimrailwasmruntime_orig.dll (the proxy
# loads it from there). Steam's "Verify integrity of game files" restores the
# original but leaves the _orig copy behind; that is harmless.
param(
    [string] $Proxy = (Join-Path $PSScriptRoot '..\native\runtime-proxy\target\release\libsimrailwasmruntime.dll'),
    [switch] $Restore,
    [string] $Plugins = 'E:\SteamLibrary\steamapps\common\SimRail\SimRail_Data\Plugins'
)
$ErrorActionPreference = 'Stop'

# The game holds the DLL open (and has loaded it), so never swap under it.
if (Get-Process SimRail -ErrorAction SilentlyContinue) { throw 'SimRail is running; close it first' }

$target = Join-Path $Plugins 'libsimrailwasmruntime.dll'
$backup = Join-Path $Plugins 'libsimrailwasmruntime_orig.dll'
if (-not (Test-Path $target)) { throw "No such file: $target" }
# Only the proxy contains the name of the file it forwards to.
$isProxy = { param($f) [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($f)).Contains('_orig.dll') }

if ($Restore) {
    if (-not (& $isProxy $target)) { Write-Host "Already the original: $target"; return }
    if (-not (Test-Path $backup)) { throw "No original at $backup" }
    Move-Item -Force $backup $target
    Write-Host "Restored $target"
    return
}

if (-not (Test-Path $Proxy)) { throw "No proxy build at $Proxy (cargo build --release in native\runtime-proxy)" }
# After a game update the file is a new original: it replaces any old backup.
if (-not (& $isProxy $target)) { Move-Item -Force $target $backup }
Copy-Item -Force $Proxy $target
Write-Host "Installed $Proxy as $target (original: $backup)"

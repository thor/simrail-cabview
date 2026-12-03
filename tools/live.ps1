# Live cab view in one command: build the instrumented modules from the game's
# originals, swap them in, start the live relay, follow the game with memtap,
# and put everything back when it ends (Ctrl+C, game exit, or an error).
#
#   .\tools\live.ps1                  # 127.0.0.1:8080
#   .\tools\live.ps1 -Lan             # also on the LAN (trusted network only: no auth)
#   .\tools\live.ps1 -Restore         # only put the original modules back (after a crash)
#
# Single player only while the modules are swapped (docs/capture.md, "Safety rules").
# Captures go to captures\<session> (about 2.8 GB/h with 36wed's pyscreen + io).
param(
    [string[]] $Modules = @('36wed', 'dmi', 'evc'),
    [switch] $Lan,
    [switch] $Restore,
    [int] $RescanSeconds = 5,
    [int] $Port = 8080,
    # Stop after this many seconds (0 = until Ctrl+C or the game exits).
    [int] $Seconds = 0,
    [string] $Screens = $(if ($env:SIMRAIL_SCREENS) { $env:SIMRAIL_SCREENS } else { 'E:\SteamLibrary\steamapps\common\SimRail\SimRail_Data\StreamingAssets\screens' })
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$captures = Join-Path $root 'captures'
$build = Join-Path $root 'build'

# Put back every module that has a backup; safe to run any number of times.
function Restore-Modules {
    foreach ($m in $Modules) {
        if (Test-Path (Join-Path $Screens "$m.wasm.orig")) {
            & (Join-Path $PSScriptRoot 'swap-module.ps1') -Module $m -Restore -Screens $Screens
        }
        else { Write-Host "$m.wasm is the original" }
    }
}

if ($Restore) { Restore-Modules; return }

New-Item -ItemType Directory -Force $build, $captures | Out-Null
$relay = $null
try {
    foreach ($m in $Modules) {
        # Instrument from the original: <m>.wasm.orig while a build is swapped in.
        $orig = Join-Path $Screens "$m.wasm.orig"
        if (-not (Test-Path $orig)) { $orig = Join-Path $Screens "$m.wasm" }
        $out = Join-Path $build "$m.instrumented.wasm"
        node (Join-Path $root 'tools/instrument.mjs') $orig $out
        if ($LASTEXITCODE) { throw "instrument.mjs failed for $m" }
        & (Join-Path $PSScriptRoot 'swap-module.ps1') -Module $m -Tap $out -Screens $Screens
    }

    $relayArgs = @((Join-Path $root 'server/main.mjs'), '--live', $captures, '--port', $Port, '--screens', $Screens)
    if ($Lan) { $relayArgs += '--lan' }
    # Start node.exe itself, not a shim (mise, scoop): stopping a shim would leave the server running.
    $nodeExe = node -p 'process.execPath'
    $relay = Start-Process $nodeExe -ArgumentList ($relayArgs | ForEach-Object { "`"$_`"" }) -NoNewWindow -PassThru
    Write-Host "Viewer: http://127.0.0.1:$Port/web/picker.html?feed=live"
    Write-Host 'Single player only. Load the cab after this point so it uses the instrumented modules. Ctrl+C stops and restores.'

    while (-not (Get-Process SimRail -ErrorAction SilentlyContinue)) {
        Write-Host 'Waiting for SimRail...'
        Start-Sleep -Seconds 5
    }
    # Runs until Ctrl+C, the game exits, or -Seconds.
    & (Join-Path $PSScriptRoot 'memtap.ps1') -Out $captures -RescanSeconds $RescanSeconds -Seconds $Seconds
}
finally {
    if ($relay -and -not $relay.HasExited) { Stop-Process -Id $relay.Id -Force -ErrorAction SilentlyContinue }
    Restore-Modules
}

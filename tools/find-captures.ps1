# Look for tap_NNNNN.bin files after a capture session. We don't know yet
# where the game's write_file lands, so search the likely places.
param([string] $Game = 'E:\SteamLibrary\steamapps\common\SimRail')

$places = @(
    $Game,
    "$env:USERPROFILE\AppData\LocalLow\SimKol",
    "$env:USERPROFILE\Documents",
    "$env:LOCALAPPDATA",
    "$env:TEMP"
)
foreach ($p in $places) {
    if (Test-Path $p) {
        Get-ChildItem $p -Recurse -Filter 'tap_*.bin' -File -ErrorAction SilentlyContinue |
            Select-Object FullName, Length, LastWriteTime
    }
}

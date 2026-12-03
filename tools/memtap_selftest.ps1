# Offline regression check for memtap (no game needed): runs tools/ring_stress.mjs
# (one fast ring block with sequence-numbered records, plus ballast memory so
# scans take time as in SimRail), follows it with memtap.ps1, then checks the
# session with tools/check_ring_seq.mjs. Two runs:
#   1. -Rate (KiB/s, default 4096, ~5x 36wed): must pass with no torn,
#      reordered or duplicated records. Gaps are reported, not failed (a busy
#      machine can stall the poll loop); expect 0 after the block is found.
#   2. -OverrunRate (default 65536): laps the 1 MiB ring between polls, so
#      gaps are expected and required; still no torn/reordered/duplicate records.
#
#   .\tools\memtap_selftest.ps1
#   .\tools\memtap_selftest.ps1 -Seconds 30 -Rate 780 -OverrunRate 0   # skip run 2
param(
    [int] $Seconds = 15,
    [int] $Rate = 4096,
    [int] $OverrunRate = 65536,
    [int] $RescanSeconds = 1,
    # Committed memory in the stand-in, so scans are slow as in SimRail.
    [int] $BallastMB = 1024,
    [string] $Out = (Join-Path ([IO.Path]::GetTempPath()) 'memtap-selftest')
)
$ErrorActionPreference = 'Stop'

function Test-Run([int] $KiBs, [switch] $ExpectGaps) {
    Write-Host "== ring_stress at $KiBs KiB/s for $Seconds s, memtap -RescanSeconds $RescanSeconds"
    $log = Join-Path ([IO.Path]::GetTempPath()) "ring_stress-$PID.log"
    $env:SECONDS = $Seconds; $env:RATE = $KiBs; $env:BALLAST_MB = $BallastMB
    $node = Start-Process node -ArgumentList (Join-Path $PSScriptRoot 'ring_stress.mjs') -PassThru -NoNewWindow -RedirectStandardOutput $log
    try {
        # Use the pid ring_stress prints (node may be a shim).
        $deadline = (Get-Date).AddSeconds(30)
        while (-not (Select-String -Path $log -Pattern '^pid (\d+)' -Quiet -ErrorAction SilentlyContinue)) {
            if ((Get-Date) -gt $deadline -or $node.HasExited) { throw "ring_stress didn't start (see $log)" }
            Start-Sleep -Milliseconds 100
        }
        $target = [int](Select-String -Path $log -Pattern '^pid (\d+)').Matches[0].Groups[1].Value
        New-Item -ItemType Directory -Force $Out | Out-Null
        $before = @(Get-ChildItem $Out -Directory | ForEach-Object Name)
        & (Join-Path $PSScriptRoot 'memtap.ps1') -ProcessId $target -Seconds ($Seconds + 2) -RescanSeconds $RescanSeconds -Out $Out
        $session = Get-ChildItem $Out -Directory | Where-Object Name -notin $before | Sort-Object Name | Select-Object -Last 1
        if (-not $session) { throw "memtap wrote no session under $Out" }
        $check = @((Join-Path $PSScriptRoot 'check_ring_seq.mjs'), $session.FullName)
        if ($ExpectGaps) { $check += '--expect-gaps' }
        node @check
        if ($LASTEXITCODE) { throw "memtap self-test FAILED at $KiBs KiB/s ($($session.FullName))" }
    }
    finally {
        if (-not $node.HasExited) { Stop-Process -Id $node.Id -ErrorAction SilentlyContinue }
        Remove-Item Env:SECONDS, Env:RATE, Env:BALLAST_MB -ErrorAction SilentlyContinue
    }
}

Test-Run $Rate
if ($OverrunRate -gt 0) { Test-Run $OverrunRate -ExpectGaps }
Write-Host 'memtap self-test passed'

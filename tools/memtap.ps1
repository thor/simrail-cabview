# Follow the instrumented screen modules' ring buffers in the running SimRail
# process (read-only) and append their records to capture files.
#
#   .\tools\memtap.ps1                 # run until Ctrl+C
#   .\tools\memtap.ps1 -Seconds 60
#   node tools/read_tap.mjs captures\<session>
#
# Per ring block (display instance): captures\<session>\prologue_<addr>.bin
# (start-up records) and ring_<addr>.bin (everything from when it was found).
param(
    [int] $Seconds = 0,
    [string] $Out = (Join-Path $PSScriptRoot '..\captures'),
    [int] $PollMs = 50
)
$ErrorActionPreference = 'Stop'
Add-Type -Path (Join-Path $PSScriptRoot 'MemTap.cs')

$proc = Get-Process SimRail -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $proc) { throw 'SimRail is not running' }
$h = [MemTap]::Open($proc.Id)
$session = Join-Path $Out (Get-Date -Format 'yyyyMMdd-HHmmss')
New-Item -ItemType Directory -Force $session | Out-Null
Write-Host "Writing to $session"

$blocks = @{}   # address -> @{ Pos; Stream; Bytes; Lost }
$deadline = if ($Seconds) { (Get-Date).AddSeconds($Seconds) } else { [datetime]::MaxValue }
$lastScan = [datetime]::MinValue
$lastReport = Get-Date

try {
    while ((Get-Date) -lt $deadline -and -not $proc.HasExited) {
        if ($blocks.Count -eq 0 -and ((Get-Date) - $lastScan).TotalSeconds -ge 2) {
            $sw = [Diagnostics.Stopwatch]::StartNew()
            foreach ($a in [MemTap]::Scan($h)) {
                $pos = 0L; $count = 0u
                if ([MemTap]::Header($h, $a, [ref]$pos, [ref]$count)) {
                    $pro = [IO.File]::Create((Join-Path $session ('prologue_{0:x}.bin' -f $a)))
                    $proBytes = [MemTap]::SavePrologue($h, $a, $pro)
                    $pro.Dispose()
                    Write-Host ('Saved {0:N0} prologue bytes' -f $proBytes)
                    $file = Join-Path $session ('ring_{0:x}.bin' -f $a)
                    # Start from the oldest bytes still in the ring.
                    $start = [Math]::Max(0L, $pos - 0x100000)
                    $blocks[$a] = @{ Pos = $start; Stream = [IO.File]::Open($file, 'Append', 'Write', 'Read'); Bytes = 0L; Lost = 0L }
                    Write-Host ('Found ring at 0x{0:x} ({1} records so far)' -f $a, $count)
                }
            }
            if ($blocks.Count -eq 0) { Write-Host "No ring found (scan took $($sw.ElapsedMilliseconds) ms); is an instrumented cab loaded?" }
            $lastScan = Get-Date
        }

        foreach ($a in @($blocks.Keys)) {
            $b = $blocks[$a]
            $pos = 0L; $count = 0u
            if (-not [MemTap]::Header($h, $a, [ref]$pos, [ref]$count) -or $pos -lt $b.Pos) {
                Write-Host ('Ring at 0x{0:x} went away (cab unloaded?); rescanning' -f $a)
                $b.Stream.Dispose(); $blocks.Remove($a); continue
            }
            if ($pos -gt $b.Pos) {
                $b.Lost += [MemTap]::Drain($h, $a, $b.Pos, $pos, $b.Stream)
                $b.Bytes += $pos - $b.Pos
                $b.Pos = $pos
            }
        }

        if (((Get-Date) - $lastReport).TotalSeconds -ge 5) {
            foreach ($a in $blocks.Keys) {
                $b = $blocks[$a]
                Write-Host ('0x{0:x}: {1:N0} bytes captured, {2:N0} lost' -f $a, $b.Bytes, $b.Lost)
            }
            $lastReport = Get-Date
        }
        Start-Sleep -Milliseconds $PollMs
    }
}
finally {
    foreach ($b in $blocks.Values) { $b.Stream.Dispose() }
    [MemTap]::Close($h)
    Write-Host "Done: $session"
}

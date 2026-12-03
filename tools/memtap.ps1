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
    [int] $PollMs = 50,
    # Keep scanning for blocks created later (e.g. a module that starts after
    # the first ones were found). 0 = stop scanning once something is found.
    [int] $RescanSeconds = 10,
    # Another process to read (offline test: tools/ring_host.mjs); default SimRail.
    [int] $ProcessId = 0
)
$ErrorActionPreference = 'Stop'
Add-Type -Path (Join-Path $PSScriptRoot 'MemTap.cs')

$proc = if ($ProcessId) { Get-Process -Id $ProcessId } else { Get-Process SimRail -ErrorAction SilentlyContinue | Select-Object -First 1 }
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
        # Scan every 2 s until something is found, then every $RescanSeconds.
        $interval = if ($blocks.Count -eq 0) { 2 } else { $RescanSeconds }
        if ($interval -gt 0 -and ((Get-Date) - $lastScan).TotalSeconds -ge $interval) {
            $sw = [Diagnostics.Stopwatch]::StartNew()
            foreach ($a in [MemTap]::Scan($h)) {
                if ($blocks.ContainsKey($a)) { continue }
                $pos = 0L; $count = 0u
                if ([MemTap]::Header($h, $a, [ref]$pos, [ref]$count)) {
                    # A block that reappears at the same address (cab reloaded) gets new files.
                    $name = '{0:x}' -f $a
                    for ($n = 2; Test-Path (Join-Path $session "prologue_$name.bin"); $n++) { $name = '{0:x}-{1}' -f $a, $n }
                    $proFile = Join-Path $session "prologue_$name.bin"
                    $pro = [IO.File]::Create($proFile)
                    $proBytes = [MemTap]::SavePrologue($h, $a, $pro)
                    $pro.Dispose()
                    Write-Host ('Saved {0:N0} prologue bytes' -f $proBytes)
                    $file = Join-Path $session "ring_$name.bin"
                    # Start from the oldest bytes still in the ring.
                    $start = [Math]::Max(0L, $pos - 0x100000)
                    $blocks[$a] = @{ Address = $a; Prologue = $proFile; Pos = $start; Stream = [IO.File]::Open($file, 'Append', 'Write', 'Read'); Bytes = 0L; Lost = 0L }
                    Write-Host ('Found ring at 0x{0:x} ({1} records so far)' -f $a, $count)
                }
            }
            if ($blocks.Count -eq 0) { Write-Host "No ring found (scan took $($sw.ElapsedMilliseconds) ms); is an instrumented cab loaded?" }
            elseif ($sw.ElapsedMilliseconds -gt 2000) { Write-Host "Rescan took $($sw.ElapsedMilliseconds) ms; raise -RescanSeconds if rings overrun" }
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
    foreach ($b in $blocks.Values) {
        $b.Stream.Dispose()
        # The prologue fills up after a block is found; save it again at the end.
        $pos = 0L; $count = 0u
        if ([MemTap]::Header($h, $b.Address, [ref]$pos, [ref]$count)) {
            $pro = [IO.File]::Create($b.Prologue)
            try { [void][MemTap]::SavePrologue($h, $b.Address, $pro) } finally { $pro.Dispose() }
        }
    }
    [MemTap]::Close($h)
    Write-Host "Done: $session"
}

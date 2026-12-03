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

$blocks = @{}   # address -> @{ Pos; Stream; Bytes; Lost; ProUsed }

# Save a block's prologue next to the old one, then swap it in, so a reader
# (the live relay) never sees a half-written file.
function Save-Prologue($b) {
    $tmp = "$($b.Prologue).tmp"
    $pro = [IO.File]::Create($tmp)
    try { $b.ProUsed = [MemTap]::SavePrologue($h, $b.Address, $pro) } finally { $pro.Dispose() }
    if (Test-Path $b.Prologue) { [IO.File]::Replace($tmp, $b.Prologue, [NullString]::Value) } else { [IO.File]::Move($tmp, $b.Prologue) }
}
$deadline = if ($Seconds) { (Get-Date).AddSeconds($Seconds) } else { [datetime]::MaxValue }
$lastScan = [datetime]::MinValue
$lastReport = Get-Date
$lastPrologueCheck = Get-Date
$scan = $null   # running background scan (a scan of SimRail takes seconds; rings keep draining meanwhile)

try {
    while ((Get-Date) -lt $deadline -and -not $proc.HasExited) {
        # Scan every 2 s until something is found, then every $RescanSeconds.
        $interval = if ($blocks.Count -eq 0) { 2 } else { $RescanSeconds }
        if (-not $scan -and $interval -gt 0 -and ((Get-Date) - $lastScan).TotalSeconds -ge $interval) {
            $sw = [Diagnostics.Stopwatch]::StartNew()
            $scan = [MemTap]::ScanAsync($h)
        }
        if ($scan -and $scan.IsCompleted) {
            $found = $scan.GetAwaiter().GetResult()
            $scan = $null
            foreach ($a in $found) {
                if ($blocks.ContainsKey($a)) { continue }
                $pos = 0L; $count = 0u
                if ([MemTap]::Header($h, $a, [ref]$pos, [ref]$count)) {
                    # A block that reappears at the same address (cab reloaded) gets new files.
                    $name = '{0:x}' -f $a
                    for ($n = 2; Test-Path (Join-Path $session "prologue_$name.bin"); $n++) { $name = '{0:x}-{1}' -f $a, $n }
                    $file = Join-Path $session "ring_$name.bin"
                    # Start from the oldest bytes still in the ring.
                    $start = [Math]::Max(0L, $pos - 0x100000)
                    $b = @{ Address = $a; Prologue = (Join-Path $session "prologue_$name.bin"); Pos = $start; Stream = [IO.File]::Open($file, 'Append', 'Write', 'Read'); Bytes = 0L; Lost = 0L; ProUsed = 0 }
                    Save-Prologue $b
                    Write-Host ('Saved {0:N0} prologue bytes' -f $b.ProUsed)
                    $blocks[$a] = $b
                    Write-Host ('Found ring at 0x{0:x} ({1} records so far)' -f $a, $count)
                }
            }
            if ($blocks.Count -eq 0) { Write-Host "No ring found (scan took $($sw.ElapsedMilliseconds) ms); is an instrumented cab loaded?" }
            $lastScan = Get-Date
        }

        $checkPrologues = ((Get-Date) - $lastPrologueCheck).TotalSeconds -ge 1
        if ($checkPrologues) { $lastPrologueCheck = Get-Date }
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
            # The prologue fills up after the block is found (the schema, the
            # ETCS join burst); keep the file current for the live relay.
            if ($checkPrologues -and [MemTap]::PrologueUsed($h, $a) -gt $b.ProUsed) { Save-Prologue $b }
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
    # Let a running scan finish before the handle closes under it.
    if ($scan) { try { [void]$scan.Wait(30000) } catch {} }
    foreach ($b in $blocks.Values) {
        $b.Stream.Dispose()
        # Save the prologue once more at the end, if the block is still there.
        $pos = 0L; $count = 0u
        if ([MemTap]::Header($h, $b.Address, [ref]$pos, [ref]$count)) { Save-Prologue $b }
    }
    [MemTap]::Close($h)
    Write-Host "Done: $session"
}

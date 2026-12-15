#MISE description="memtap regression check, no game needed (tools/memtap_selftest.ps1)"
#USAGE flag "--seconds <s>" default="15" help="Seconds per run"
#USAGE flag "--rate <kibs>" default="4096" help="Ring write rate in KiB/s"
#USAGE flag "--overrun-rate <kibs>" default="65536" help="Rate for the ring-overrun run (0 skips it)"
& tools/memtap_selftest.ps1 -Seconds $env:usage_seconds -Rate $env:usage_rate -OverrunRate $env:usage_overrun_rate

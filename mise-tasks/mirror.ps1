#MISE description="Replay a capture block's traffic into a fresh module (default dmi.wasm) and render PNGs (src/mirror.mjs)"
#USAGE arg "<session>" help="Session name in captures/ or a path"
#USAGE arg "[module]" help="Module .wasm (default dmi.wasm)"
#USAGE flag "--block <addr>" help="Block (needed if the session has several)"
#USAGE flag "--at <ms,ms>" help="Recorded times to render"
#USAGE flag "--every-ms <ms>" help="Also render every n ms of recorded time"
#USAGE flag "--from <ms>" help="Start of the recorded range"
#USAGE flag "--to <ms>" help="End of the recorded range"
#USAGE flag "--out <dir>" default="build/mirror" help="PNG folder"
$env:BLOCK = $env:usage_block; $env:AT = $env:usage_at; $env:EVERY_MS = $env:usage_every_ms
$env:FROM = $env:usage_from; $env:TO = $env:usage_to; $env:OUT = $env:usage_out
$a = @(& tools/capture-path.ps1 $env:usage_session)
if ($env:usage_module) { $a += $env:usage_module }
node src/mirror.mjs @a
exit $LASTEXITCODE

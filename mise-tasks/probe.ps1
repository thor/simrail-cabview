#MISE description="Load one module (or replay a capture into it) and render a PNG (src/probe.mjs)"
#USAGE arg "<module>" help="Module .wasm path, or a name in SIMRAIL_SCREENS (e.g. traxx_renderer)"
#USAGE flag "--png <file>" default="build/probe.png" help="PNG of the last frame"
#USAGE flag "--png-scale <n>" default="0.5" help="PNG scale"
#USAGE flag "--frames <n>" default="5" help="Frames to run after init / replay"
#USAGE flag "--frame-ms <ms>" default="50" help="Clock step per frame"
#USAGE flag "--replay <session>" help="Replay this capture (name in captures/ or a path)"
#USAGE flag "--replay-n <n>" help="Messages to replay (200)"
#USAGE flag "--replay-every <n>" help="A frame every n messages (10)"
#USAGE flag "--replay-from <ms>" help="Skip earlier pyscreen snapshots"
#USAGE flag "--replay-block <addr>" help="Block (needed if the session has several)"
#USAGE flag "--simulate" help="Fake join + message on every socket and one input event"
#USAGE flag "--verbose" help="Log every host call (quiet by default)"
$m = $env:usage_module
if (-not (Test-Path $m)) {
    $screens = $env:SIMRAIL_SCREENS ?? 'E:\SteamLibrary\steamapps\common\SimRail\SimRail_Data\StreamingAssets\screens'
    $m = Join-Path $screens "$($m -replace '\.wasm$', '').wasm"
}
$env:PNG = $env:usage_png; $env:PNG_SCALE = $env:usage_png_scale
$env:FRAMES = $env:usage_frames; $env:FRAME_MS = $env:usage_frame_ms
if ($env:usage_replay) { $env:REPLAY = & tools/capture-path.ps1 $env:usage_replay }
$env:REPLAY_N = $env:usage_replay_n; $env:REPLAY_EVERY = $env:usage_replay_every
$env:REPLAY_FROM = $env:usage_replay_from; $env:REPLAY_BLOCK = $env:usage_replay_block
if ($env:usage_simulate -eq 'true') { $env:SIMULATE = '1' }
if ($env:usage_verbose -ne 'true') { $env:QUIET = '1' }
New-Item -ItemType Directory -Force (Split-Path -Parent (Join-Path $PWD $env:PNG)) | Out-Null
node src/probe.mjs $m
exit $LASTEXITCODE

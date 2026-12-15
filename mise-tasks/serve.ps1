#MISE description="Browser view server: replay a capture, follow the hook in the running game, or follow live memtap sessions"
#USAGE flag "--capture <session>" help="Capture session to replay (name in captures/ or a path)"
#USAGE flag "--hook" help="Follow the hook in the running game (simrail-hook inject or the installed proxy DLL)"
#USAGE flag "--live" help="Follow the newest session in captures/ (what memtap writes)"
#USAGE flag "--live-from <session>" help="Follow this session or captures folder instead"
#USAGE flag "--port <port>" default="8080" help="HTTP port"
#USAGE flag "--lan" help="Listen on all interfaces (trusted network only: no authentication)"
#USAGE flag "--screens <dir>" help="Game screens folder (default SIMRAIL_SCREENS or the Steam install)"
$a = @('server/main.mjs', '--port', $env:usage_port)
if ($env:usage_capture) { $a += '--capture', (& tools/capture-path.ps1 $env:usage_capture) }
if ($env:usage_live_from) { $a += '--live', (& tools/capture-path.ps1 $env:usage_live_from) }
elseif ($env:usage_live -eq 'true') { $a += '--live', (& tools/capture-path.ps1) }
if ($env:usage_hook -eq 'true') { $a += '--hook' }
if ($env:usage_lan -eq 'true') { $a += '--lan' }
if ($env:usage_screens) { $a += '--screens', $env:usage_screens }
node @a
exit $LASTEXITCODE

#MISE description="Browser view server: replay a capture or follow live memtap sessions (Node), or follow the hook in the running game (the app's relay)"
#USAGE flag "--capture <session>" help="Capture session to replay (name in captures/ or a path)"
#USAGE flag "--hook" help="Follow the hook in the running game (simrail-hook inject or the installed proxy DLL): runs the app headless (cargo run -- serve --no-attach)"
#USAGE flag "--live" help="Follow the newest session in captures/ (what memtap writes)"
#USAGE flag "--live-from <session>" help="Follow this session or captures folder instead"
#USAGE flag "--port <port>" default="8080" help="HTTP port"
#USAGE flag "--lan" help="Listen on all interfaces (trusted network only: no authentication)"
#USAGE flag "--screens <dir>" help="Game screens folder (default SIMRAIL_SCREENS or the Steam install; not with --hook)"
if ($env:usage_hook -eq 'true') {
  if ($env:usage_capture -or $env:usage_live -eq 'true' -or $env:usage_live_from) { Write-Error '--hook runs the app relay: no --capture or --live with it'; exit 1 }
  $a = @('run', '--manifest-path', 'native/cabview-app/Cargo.toml', '--', 'serve', '--no-attach', '--port', $env:usage_port)
  if ($env:usage_lan -eq 'true') { $a += '--lan' }
  cargo @a
  exit $LASTEXITCODE
}
$a = @('server/main.mjs', '--port', $env:usage_port)
if ($env:usage_capture) { $a += '--capture', (& tools/capture-path.ps1 $env:usage_capture) }
if ($env:usage_live_from) { $a += '--live', (& tools/capture-path.ps1 $env:usage_live_from) }
elseif ($env:usage_live -eq 'true') { $a += '--live', (& tools/capture-path.ps1) }
if ($env:usage_lan -eq 'true') { $a += '--lan' }
if ($env:usage_screens) { $a += '--screens', $env:usage_screens }
node @a
exit $LASTEXITCODE

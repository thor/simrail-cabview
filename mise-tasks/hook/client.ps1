#MISE description="Print the proxy DLL's bus stream and send commands (tools/hook_client.mjs)"
#USAGE arg "[regex]" help="Only lines matching this (channel, kind, peers, payload)"
#USAGE flag "--port <port>" help="Stream port (default: the port the live hook published, else SIMRAIL_HOOK_PORT or 8765)"
#USAGE flag "--raw <file>" help="Also append the raw records to this file"
#USAGE flag "--cmd <command>" var=#true help="Command to send, repeatable: join|leave|send|input (send ... text:hello)"
#USAGE flag "--once" help="Exit after the commands and the snapshot"
# The spec only validates: the raw arguments go to the client unchanged.
node tools/hook_client.mjs @args
exit $LASTEXITCODE

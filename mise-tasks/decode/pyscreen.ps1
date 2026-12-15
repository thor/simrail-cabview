#MISE description="pyscreen captures as named fields"
#USAGE arg "<session>" help="Session name in captures/ or a path"
#USAGE flag "--block <addr>" help="Block (needed if the session has two 36wed blocks)"
#USAGE flag "--field <names>" help="Time series of these fields (a,b), one line per change"
#USAGE flag "--schema" help="List the schema fields"
#USAGE flag "--last" help="Print the last snapshot"
#USAGE flag "--changes" help="Fields that changed, with their range"
$a = @(& tools/capture-path.ps1 $env:usage_session)
if ($env:usage_block) { $a += '--block', $env:usage_block }
if ($env:usage_field) { $a += '--field', $env:usage_field }
foreach ($f in 'schema', 'last', 'changes') { if ((Get-Item "env:usage_$f" -ErrorAction Ignore).Value -eq 'true') { $a += "--$f" } }
node tools/decode_pyscreen.mjs @a
exit $LASTEXITCODE

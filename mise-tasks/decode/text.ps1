#MISE description="Text buses (evc_sim, evc_dmi) of a capture or cohost traffic.tsv, one statement per line"
#USAGE arg "<session>" help="Session name in captures/, a path, or a traffic.tsv"
#USAGE arg "[regex]" help="Only statements (or open-record channels) matching this"
#USAGE flag "--block <addr>" help="Only this block"
#USAGE flag "--full" help="Don't shorten long statements"
#USAGE flag "--changes" help="Only changed fields of the EVC state json"
$a = @(& tools/capture-path.ps1 $env:usage_session)
if ($env:usage_regex) { $a += $env:usage_regex }
if ($env:usage_block) { $a += '--block', $env:usage_block }
if ($env:usage_full -eq 'true') { $a += '--full' }
if ($env:usage_changes -eq 'true') { $a += '--changes' }
node tools/decode_text.mjs @a
exit $LASTEXITCODE

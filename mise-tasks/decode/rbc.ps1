#MISE description="Binary ETCS of an evc block: Euroradio on rbc_<phone> and balise telegrams"
#USAGE arg "<session>" help="Session name in captures/ or a path"
#USAGE flag "--block <addr>" help="evc block"
#USAGE flag "--rbc" help="Only Euroradio messages"
#USAGE flag "--balise" help="Only balise telegrams"
#USAGE flag "--brief" help="One line per message (header and packet ids)"
#USAGE flag "--only <ids>" help="Only these NID_MESSAGE values (a,b; radio)"
$a = @(& tools/capture-path.ps1 $env:usage_session)
if ($env:usage_block) { $a += '--block', $env:usage_block }
if ($env:usage_only) { $a += '--only', $env:usage_only }
foreach ($f in 'rbc', 'balise', 'brief') { if ((Get-Item "env:usage_$f" -ErrorAction Ignore).Value -eq 'true') { $a += "--$f" } }
node tools/decode_rbc.mjs @a
exit $LASTEXITCODE

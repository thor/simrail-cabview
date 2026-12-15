#MISE description="Is a capture trustworthy? read_tap --summary, then check_capture (exit 1 if a block isn't clean)"
#USAGE arg "<session>" help="Session name in captures/ or a path"
#USAGE flag "--block <addr>" help="Only this block (check_capture)"
$s = & tools/capture-path.ps1 $env:usage_session
node tools/read_tap.mjs $s --summary
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$a = if ($env:usage_block) { '--block', $env:usage_block } else { @() }
node tools/check_capture.mjs $s @a
exit $LASTEXITCODE

# Resolve a capture session (name or path) to a full path. Names are looked up
# in the main checkout's captures\ (worktrees have none); no argument gives
# that captures\ folder itself. Used by the mise tasks.
param([string] $Session)
if ($Session -and (Test-Path $Session)) { return (Resolve-Path $Session).Path }
$main = Split-Path (git -C $PSScriptRoot rev-parse --path-format=absolute --git-common-dir)
$path = Join-Path $main 'captures' $Session
if (-not (Test-Path $path)) { throw "No capture session '$Session' (looked in $path)" }
$path

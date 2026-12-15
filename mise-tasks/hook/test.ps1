#MISE description="Offline harness for the proxy DLL: copies the game's runtime and wasmtime.dll (read only) to build/hook-harness and runs it"
#MISE depends=["hook:build"]
#USAGE flag "--plugins <dir>" env="SIMRAIL_PLUGINS" default="E:\\SteamLibrary\\steamapps\\common\\SimRail\\SimRail_Data\\Plugins" help="Game Plugins folder to copy from"
$ErrorActionPreference = 'Stop'
$plugins = $env:usage_plugins
$release = 'native/runtime-proxy/target/release'
$dir = New-Item -ItemType Directory -Force build/hook-harness
# If the proxy is installed in the game, the original is the _orig copy.
$orig = Join-Path $plugins 'libsimrailwasmruntime.dll'
if ([Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($orig)).Contains('_orig.dll')) { $orig = Join-Path $plugins 'libsimrailwasmruntime_orig.dll' }
Copy-Item $orig (Join-Path $dir 'libsimrailwasmruntime_orig.dll')
Copy-Item (Join-Path $plugins 'wasmtime.dll') $dir
Copy-Item "$release/libsimrailwasmruntime.dll" $dir
& "$release/examples/harness.exe" $dir
exit $LASTEXITCODE

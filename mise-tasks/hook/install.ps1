#MISE description="Install the proxy runtime DLL into the game (renames the original to libsimrailwasmruntime_orig.dll; refuses while SimRail runs)"
#USAGE flag "--proxy <dll>" default="native/runtime-proxy/target/release/libsimrailwasmruntime.dll" help="Proxy build to install"
#USAGE flag "--plugins <dir>" env="SIMRAIL_PLUGINS" default="E:\\SteamLibrary\\steamapps\\common\\SimRail\\SimRail_Data\\Plugins" help="Game Plugins folder"
& tools/swap-runtime.ps1 -Proxy $env:usage_proxy -Plugins $env:usage_plugins

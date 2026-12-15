#MISE description="Put the game's original runtime DLL back (safe to repeat)"
#USAGE flag "--plugins <dir>" env="SIMRAIL_PLUGINS" default="E:\\SteamLibrary\\steamapps\\common\\SimRail\\SimRail_Data\\Plugins" help="Game Plugins folder"
& tools/swap-runtime.ps1 -Restore -Plugins $env:usage_plugins

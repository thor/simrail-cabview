# Starting SimRail for tests

How to get from "game closed" to "in the 36WEd or E186 cab, hook injected" as
fast and as repeatably as we can. This was researched on 2026-12-15 from the
install (Steam build 26722938, Unity 2023.1.8f1, IL2CPP metadata v29), the
user's logs and the web. Nothing here was tried against a running game, so
every "untested" item below needs one run to confirm.

## Summary

- No launch argument starts a scenario or picks a train. The game's own
  command-line handler knows exactly two switches, `-skipsplashscreen` and
  `-scene` (both untested).
- The fastest path today is the menu plus the Żmigród test-track scenario
  (Tutorials, "Vehicles tests"). It asks for the train in Lua dialogs.
  Logged timings: about 80 s from start to cab, of which about 45 s is
  clicking.
- To skip the dialogs we would need our own scenario: a copy of the test
  track whose `mission.lua` spawns `Impuls/36wed-001` (or `Traxx/E186-134`)
  directly. Starting that scenario still takes a few menu clicks.
- The hook needs no change. The app's inject loop (`InjectLoop` in
  `native/cabview-app/src/game.rs`; `simrail-cabview serve`) already waits
  for `SimRail.exe` and injects, so `game:start` only has to launch the game.

## Evidence

### The game's command line

`global-metadata.dat` has a class `Command_Line_Processing` with the methods
`RegisterCmds`, `SkipSplashScreen` and `ProcessScene`, plus the fields
`cmdFunctionDic` and `CommandLinesProcessed`. These come from the identifier
table, in order. The only matching string literals are `-skipsplashscreen`
and `-scene`. There are no literals for `-scenario`, `-mission`, `-train`,
`-vehicle`, `-map`, `-autostart`, `-dev`, `-debug`, `-quickstart`,
`-offline` or `-nosteam`; every dash-prefixed literal was checked.

- `-skipsplashscreen` (untested) probably skips the intro video. That would
  save the few seconds the log shows between start and `L Main_Menu` (9 s).
- `-scene <name>` (untested) probably loads a Unity scene by name, such as
  `WorldStreamerPlayer` (the scene every scenery uses, from its
  `SceneryManifest.xml`). It cannot pick a scenario or a train, so it would
  most likely start an empty world or fail. It is worth one try, nothing
  more.

Other names that look promising are not command-line options:

- `Autostart` / `autoStart` / `PlaceVehicle` / `Autostart_Scenario` are a
  scene component used to place vehicles.
- `autoStartServerBuild` is a Mirror NetworkManager field.
- `QuickStart` belongs to the battery model.
- `settings.conf` has `SpawnVehicleGUI=False` and `DBG_Enabled_Menus=ETCS`,
  which look like debug spawn UI and debug menus. Neither was tested, and
  this research did not touch the user's settings.

The web search found no documented SimRail launch options. The only claim it
found, a forum thread, says there is no free or quick drive and that the
intro cannot be skipped (https://forum.simrail.eu/topic/12351-simrail-as-a-sandbox).

### Unity player options

`UnityPlayer.dll` contains the standard switches `-screen-fullscreen`,
`-screen-width`, `-screen-height`, `-popupwindow`, `-window-mode`,
`-monitor`, `-logfile`, `-nolog`, `-force-d3d11`, `-force-d3d12` and
`-single-instance` (`boot.config` already sets `single-instance=`). The game
then applies its own display settings from `settings.conf` (the log shows
`MaximizedWindow is not currently supported ..., setting to
FullsceenWindow`), so the window switches may be overridden right after
start (untested). The game writes its own log to
`%USERPROFILE%\AppData\LocalLow\SimKol\SimRail\logs\SimRail_log_<date>_<time>.txt`;
there is no `Player.log`. The running session's log read 0 bytes, so expect
the text only once it is flushed, at the latest when the game quits.

### Steam

- The appid is 1422130 (`steamapps\appmanifest_1422130.acf`). The game ships
  `SimRail_Data\Plugins\steam_api64.dll` and has no `steam_appid.txt`.
- The metadata has `SteamManager` and `SteamAPI_Init`, plus the message
  `SteamApi_Init returned false. Steam isn't running, ...`. There is no
  `RestartAppIfNecessary` identifier, so a directly started `SimRail.exe`
  probably does not relaunch through Steam.
- Without the Steam launch environment, `SteamAPI_Init` fails. Every session
  logs `Got Steam Encrypted App Ticket` and authorizes against
  `api*.simrail.eu`, so the game needs Steam.
- Use Steam to launch, with
  `steam.exe -applaunch 1422130 [args]`. That command shows no prompt; a
  `steam://run/1422130//<args>/` link makes Steam ask to confirm the
  arguments. Starting `SimRail.exe` directly with `$env:SteamAppId=1422130`
  might work but is untested.

### Scenarios and trains

- Scenarios are plain folders:
  `SimRail_Data\StreamingAssets\Sceneries\<scenery>\Scenarios\<scenario>\`
  holding `ScenarioManifest.xml` (UID, start time, season), `mission.lua`,
  `Timetables\*.xml` and Locales. Built-in ones also have a signed `AppIDs`
  file and the scenery has a `sig`.
- `StreamingAssets\ScenarioTemplate` is the official template, with a
  MoonSharp debugger `launch.json` on port 41912. Lua API:
  `LuaModules\SimRailCore.lua`, https://wiki.simrail.eu/en/LUA/Overview.
- Train names are in `LuaModules\SimRailVehicleEnums.lua`, e.g.
  `_36WEd_001 = "Impuls/36wed-001"` (DLC 4380650) and
  `E186_134 = "Traxx/E186-134"`.
- The test track is
  `Sceneries\0_Tutorials\Scenarios\2_Scenario_TestTrack`: "Vehicles tests",
  Żmigród, all vehicles. Its `StartScenario()` runs a chain of dialogs:
  `SelectLocoFamily` (dropdown over `LocomotiveNames`), `SelectLoco`, then
  season, weather, hour and cold or running start. After that it calls
  `SpawnTrain(loco, IsCold)`, which uses
  `SpawnTrainset("Player", FindTrack("t41559"), ...)`. During a session, a
  radio ZEW call offers "change train". The template's
  `mission_swap_test.lua` shows a dialog-free spawn:
  `SpawnTrainsetOnSignal(..., {CreateNewSpawnVehicleDescriptor(LocomotiveNames.EN76_006, false)})`
  followed by `SetState(DynamicState.dsAccFast, TrainsetState.tsTrain, true)`.
- User-side folders: `LocalLow\SimKol\SimRail\MissionData` exists and is
  empty. Metadata literals show `MissionData`, `Sceneries` and
  Steam Workshop paths (`Workshop`, `SteamWorkshopManifest`). Whether the
  game loads custom scenarios from `MissionData` or the Workshop folder,
  rather than only `StreamingAssets\Sceneries`, is not confirmed. A Czech
  wiki puts custom scenarios in `StreamingAssets\Sceneries`
  (https://wiki.simrail.cz/Custom_Scenarios), and the Steam news for
  22.01.2026 reportedly opens the mission editor and the Workshop.
- There is no "continue last scenario" option. `Save Files\<guid>\<guid>\*.srsav`
  are mid-scenario saves (beta) and must be loaded from the menu. Loading the
  save list also logs a `NullReferenceException` in
  `Scenery_menu_load_game_panel.LoadSaveFiles`.

### Logged timeline (2026-12-15 20:25 session, 36WEd on the test track)

| time | event |
|---|---|
| 20:25:04 | process start |
| 20:25:13 | `L Main_Menu` |
| 20:25:41 | `L WorldStreamerPlayer` (scenario chosen: 28 s of menu) |
| 20:25:58 | `MQTT broker started on port 1883` (broker exists only in a session) |
| 20:26:01 | `Scene Loaded in: 52.31s` |
| 20:26:16-21 | dialogs: `Options: Impuls`, `Options: Impuls/36wed-001`, season, weather, hour |
| 20:26:24 | `RailStockResourceManager loading prefab Prefabs/Vehicles/Impuls/36wed-001` |

## Options compared

| Option | Gets us | Effort | Robustness |
|---|---|---|---|
| Steam `-applaunch` + `-skipsplashscreen` | start without the intro | trivial | depends on the untested switch |
| `-scene WorldStreamerPlayer` | maybe skips the menu | one test | unlikely: no scenario, no train |
| Own test scenario, fixed train in `mission.lua` (copy of the test track, new UID) | no train or weather dialogs; spawns in the cab, running or cold | small (one Lua file + manifest) | good, but needs a writable scenario folder: `StreamingAssets\Sceneries` is in the game install, so it needs a swap-module style install and restore, unless `MissionData` or Workshop folders also load (to confirm). Game updates can change the Lua API |
| UI automation of the menu and dialogs (SendInput/AutoHotkey) | full hands-off start | medium | fragile: resolution, language, mouse positions, load times |
| MQTT external input | drive the train once spawned | already documented (docs/input.md) | good, but it exists only in a session, so it cannot start one |
| Save file (`.srsav`) | resume a known state | none | loaded from the menu only; the beta loader logs exceptions |

## Recommended test start flow (today)

1. Inject on start: `simrail-cabview.exe` (the window) or `simrail-hook inject --wait`.
2. Run `steam.exe -applaunch 1422130 -skipsplashscreen`.
3. In the menu, go to Scenarios, then Tutorials, then "Vehicles tests"
   (Żmigród), then start.
4. In the dialogs, pick `Impuls` and `Impuls/36wed-001` (or `Traxx` and
   `E186-134`), then the defaults.
5. To change train without reloading, use the radio ZEW call and pick
   "change train".

## Proposed `mise run game:start` (not implemented)

```
mise run game:start [-- --train 36wed|e186] [--hook] [--scene <name>]
```

1. Find Steam (`SteamPath` in `HKCU\Software\Valve\Steam`, as `find_game()`
   in `native/cabview-app/src/game.rs` reads it), then run
   `steam.exe -applaunch 1422130 -skipsplashscreen`. With `--scene`, also
   pass `-scene <name>`, as an experiment.
2. With `--hook`, run `simrail-cabview serve` (its inject loop) or
   `simrail-hook inject --wait` alongside.
3. With `--train`, install a generated test scenario (`CabviewTest`, fixed
   UID, `SpawnTrainset` with `LocomotiveNames._36WEd_001` or
   `E186_134`, running state) before the launch, and remove it on exit. Use
   the same install-and-restore discipline as `tools/swap-module.ps1`, or
   use `MissionData` if that turns out to load. The scenario still has to be
   picked in the menu.

Open checks, one game start each:

- Does `-skipsplashscreen` skip the intro?
- What does `-scene WorldStreamerPlayer` do?
- Does a scenario folder in `MissionData` show up in the menu?
- Does an unsigned scenario (no `AppIDs` or `sig`) load from `Sceneries`?
- Does `SimRail.exe` started directly with `SteamAppId=1422130` run?

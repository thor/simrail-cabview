simrail-cabview {version}
=========================

Shows SimRail's cab screens (cab displays, ETCS DMI, radios) in a browser, on
this PC or on a tablet. It runs the game's own screen modules, read from your
SimRail install; nothing from the game is included here.

Files (keep them together in one folder)
  simrail-cabview.exe   the app
  simrail-hook.exe      attaches the hook to the running SimRail
  simrail_hook.dll      the hook: shows the app what the cab screens get

Start
  1. Unzip into one folder.
  2. Double-click simrail-cabview.exe. It finds SimRail in your Steam
     libraries, starts the server and opens http://127.0.0.1:8080/ (if that
     port is busy, another one: the window shows the address).
  3. Start SimRail (or have it running) and load a cab. The hook attaches to
     SimRail whenever it runs; no game file is changed.
  4. Leave the window open while you use it; close it to stop.

  Best: start simrail-cabview before loading the cab. If SimRail already has a
  cab loaded, load (or reload) it after the hook attaches.

  Windows may warn that the app is unrecognised (it is not signed):
  "More info" > "Run anyway".

From a command prompt
  simrail-cabview serve --lan   serve to a tablet on your network; it prints
                                the address to open on the tablet
  simrail-cabview serve --port 8081
  simrail-cabview --version
  Add --game "<SimRail folder>" if SimRail isn't found automatically.

  --lan has no password: use it only on a network you trust.

Alternative: install the hook as a file
  simrail-cabview install       replaces SimRail_Data\Plugins\
                                libsimrailwasmruntime.dll (keeps the original
                                as libsimrailwasmruntime_orig.dll); SimRail
                                must be closed. Then no attaching is needed.
  simrail-cabview uninstall     puts the original back.
  If SimRail is installed under Program Files, run these as administrator.

Uninstall
  Delete the folder. If you used "install", run "simrail-cabview uninstall"
  first (SimRail closed). If the game's original file is ever missing, Steam's
  "Verify integrity of game files" on SimRail restores it.

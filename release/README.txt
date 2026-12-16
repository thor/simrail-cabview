simrail-cabview {version}
=========================

Shows SimRail's cab screens (cab displays, ETCS DMI, radios) in a browser, on
this PC or on a tablet. It runs the game's own screen modules, read from your
SimRail install; nothing from the game is included here.

Files (keep them together in one folder)
  simrail-cabview.exe       the app (a small window, and the command line below)
  simrail-hook.exe          attaches the hook to the running SimRail
  simrail_hook.dll          the hook: shows the app what the cab screens get

Start
  1. Unzip into one folder.
  2. Double-click simrail-cabview.exe. It finds SimRail in your Steam
     libraries and starts the server. The window shows the address
     (http://127.0.0.1:8080/, or another port if that one is busy):
     click "Open in browser".
  3. Start SimRail (or have it running) and load a cab. The hook attaches to
     SimRail whenever it runs; no game file is changed. The window shows
     "hooked" once the screens follow the game.
  4. Leave the window open while you use it; close it to stop.

  Best: start simrail-cabview before loading the cab. If SimRail already has a
  cab loaded, load (or reload) it after the hook attaches.

  Windows may warn that the app is unrecognised (it is not signed):
  "More info" > "Run anyway".

Settings (in the window; kept for the next start)
  LAN      serve to a tablet on your network; the window shows the address
           to open there. No password: use it only on a network you trust.
  Inject   taps on the ETCS screen (DMI) in the browser act in the game
           (experimental, off by default).
  Stored in %APPDATA%\simrail-cabview\settings.json. If SimRail isn't found,
  add "game": "<SimRail folder>" there (backslashes doubled), or set
  SIMRAIL_DIR.

  The log in the window shows what the server and the hook do; "Copy all"
  copies it for a bug report.

From a command prompt (same as the window, without it; Ctrl+C stops it)
  start /b /wait simrail-cabview serve --lan      serve and hook (cmd)
  .\simrail-cabview serve --port 8081 | Out-Host  the same (PowerShell)
  simrail-cabview serve --inject                  with taps into the game
  simrail-cabview --version
  Add --game "<SimRail folder>" if SimRail isn't found automatically.

Alternative: install the hook as a file
  simrail-cabview install         replaces SimRail_Data\Plugins\
                                  libsimrailwasmruntime.dll (keeps the
                                  original as libsimrailwasmruntime_orig.dll);
                                  SimRail must be closed. Then no attaching
                                  is needed.
  simrail-cabview uninstall       puts the original back.
  If SimRail is installed under Program Files, run these as administrator.

Uninstall
  Delete the folder (and %APPDATA%\simrail-cabview). If you used "install",
  run "simrail-cabview uninstall" first (SimRail closed). If the game's
  original file is ever missing, Steam's "Verify integrity of game files" on
  SimRail restores it.

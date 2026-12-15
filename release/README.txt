simrail-cabview {version}
=========================

Shows SimRail's cab screens (cab displays, ETCS DMI, radios) in a browser, on
this PC or on a tablet. It runs the game's own screen modules, read from your
SimRail install; nothing from the game is included here.

Files
  simrail-cabview.exe         the app
  libsimrailwasmruntime.dll   the hook plugin it installs into SimRail

Start
  1. Unzip both files into one folder and keep them together.
  2. Double-click simrail-cabview.exe. It finds SimRail in your Steam
     libraries, asks before installing the hook plugin (close SimRail first),
     starts the server and opens http://127.0.0.1:8080/ in your browser.
  3. Leave the window open while you use it; close it to stop.

  Windows may warn that the app is unrecognised (it is not signed):
  "More info" > "Run anyway".

From a command prompt
  simrail-cabview install       install the hook plugin
  simrail-cabview uninstall     put SimRail's original file back
  simrail-cabview serve --lan   serve to a tablet on your network; it prints
                                the address to open on the tablet
  simrail-cabview serve --port 8081
  simrail-cabview --version
  Add --game "<SimRail folder>" if SimRail isn't found automatically.

  --lan has no password: use it only on a network you trust.

What the hook changes
  It replaces SimRail_Data\Plugins\libsimrailwasmruntime.dll with its own,
  which loads the original (kept as libsimrailwasmruntime_orig.dll next to
  it). If SimRail is installed under Program Files, run as administrator.

Uninstall
  1. Close SimRail.
  2. Run: simrail-cabview uninstall
  3. Delete the folder with simrail-cabview.exe.
  If the original file is ever missing, Steam's "Verify integrity of game
  files" on SimRail restores it.

# Changelog

## [0.1.1](https://github.com/thor/simrail-cabview/compare/v0.1.0...v0.1.1) (2026-12-15)


### Bug Fixes

* dynamic ports for the hook and the server, hook discovery ([a981a6c](https://github.com/thor/simrail-cabview/commit/a981a6c7f8b053ca82a053684d51d42f941c0e75))
* **hook:** hook the runtime at load in injected mode, environment per channel ([f815fdd](https://github.com/thor/simrail-cabview/commit/f815fddfa3cc67a2fbc77412ac2534c9d3970460))
* **hook:** name each instance's module and environment ([e0bd782](https://github.com/thor/simrail-cabview/commit/e0bd7825913ed4c8f042d7b89f9ae6509347a3ca))
* **server:** pick the busiest hook channel, pair io by environment, name unnamed channels by traffic ([5e1b528](https://github.com/thor/simrail-cabview/commit/5e1b528fa86c71ce62903c621e48046f92530ccc))
* **web:** picker headings name the train, not the module; one active mark ([3452327](https://github.com/thor/simrail-cabview/commit/3452327ef155fd16f98db9b1a0368509e80bf47a))
* **web:** picker lists the screens the current cab loaded ([a5733db](https://github.com/thor/simrail-cabview/commit/a5733db95285e1e796ddfc5ce41784d65a40499e))

## 0.1.0 (2026-12-15)

First release: an **experimental preview** of simrail-cabview.

> [!WARNING]
> **Experimental.** This release hooks into the running SimRail to read what
> the cab screens receive. That part is tested only offline, against the
> game's own runtime outside the game, and has **not yet been run in
> SimRail itself**. Expect it not to work in the game yet, and report what you
> see. It changes no game files, and quitting the game removes it: if
> anything looks wrong, close simrail-cabview and restart SimRail.

### What you get

* **SimRail's cab screens in your browser**, on the same PC or a tablet on
  your network. They are drawn by the game's own screen modules, read from
  your SimRail install; nothing from the game is shipped.
* **One download, no setup**: unzip `simrail-cabview-0.1.0-windows-x64.zip`
  and double-click `simrail-cabview.exe`. It finds SimRail in your Steam
  libraries, starts a small local server, opens the cab view, and attaches to
  SimRail whenever the game runs. Start it before loading a cab.
* **Pick your screens**: a picker with live thumbnails; show one screen or
  several and swipe between them. Screens so far: the Impuls 2 (36WEd) main
  display and ETCS DMI, and the E186 main display, speedometer and radio.
* **Tablet**: `simrail-cabview serve --lan` prints the address to open on a
  tablet. No password: use it only on a network you trust.
* **Uninstall**: delete the folder.

### Known limits

* Not yet tried in the game (see the warning above).
* Only the Impuls 2 and E186 screens are mapped in the picker; other trains'
  screens exist but aren't set up yet.
* Touching the DMI in the browser does not yet act in the game.
* The 36WEd main display shows its main page only (menu pages aren't
  followed).
* The exe is not signed: Windows SmartScreen asks first ("More info" > "Run
  anyway").

### Features

* **hook:** injected mode and simrail-hook.exe injector, no game file replaced ([6648ea3](https://github.com/thor/simrail-cabview/commit/6648ea3514837a303bec3663ef259947c2155cf7))
* **release:** double-click injects the hook into SimRail and serves --hook ([a73ff24](https://github.com/thor/simrail-cabview/commit/a73ff248f47495ffe37164fa68782fc03d96d8f4))
* **server:** --hook relay feeds the browser from the proxy DLL; /hook/cmd injection; fake_hook ([a0ddb34](https://github.com/thor/simrail-cabview/commit/a0ddb3466aa8b466d5548604dfc4bf516fd1e8de))
* simrail-cabview.exe (Node SEA): install/uninstall the hook DLL, serve the browser view from the detected SimRail install ([efcc3d5](https://github.com/thor/simrail-cabview/commit/efcc3d52eedf90f98bfffd17808969dc0028a3d4))

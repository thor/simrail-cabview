# Changelog

## [0.2.0](https://github.com/thor/simrail-cabview/compare/v0.1.1...v0.2.0) (2026-12-16)


### Features

* **input:** long presses from the browser into the game ([a320887](https://github.com/thor/simrail-cabview/commit/a3208876c3e2a31fb064c4b08cd643dbd38ef87e))
* **input:** taps on the browser's DMI reach the game's active DMI (--inject) ([0d78b64](https://github.com/thor/simrail-cabview/commit/0d78b64607310c70443a75323fcd8e03815d6dab))
* **input:** taps on the Impuls 2 cab screen go to the game; the page holds a tap like the DLL ([23524bc](https://github.com/thor/simrail-cabview/commit/23524bc4fa492ce4cab82fdccc8296c2e1df7445))
* **release:** simrail-cabview.exe is a small app window ([b67ca3f](https://github.com/thor/simrail-cabview/commit/b67ca3fd61e6edb2530f16505af700fb56c87428))
* **web:** grid layout shows several screens at once ([d851f7a](https://github.com/thor/simrail-cabview/commit/d851f7a6c6d1828aff7ab680667b9db805e78e97))
* **web:** open on the current train's screens and follow train changes ([ff9b214](https://github.com/thor/simrail-cabview/commit/ff9b21469bde6701d64f1b92fc50237d7d406818))
* **web:** the current train shows estimated screens, marked, with a switch to the whole display ([8ba1cc2](https://github.com/thor/simrail-cabview/commit/8ba1cc2a2afa876c389376b1e26ad40b7dfd90b6))


### Bug Fixes

* **hook:** keep late clients' history per sending socket ([dd9c3c0](https://github.com/thor/simrail-cabview/commit/dd9c3c0d34ba6b806044b8ea105ba81763769027))
* **hook:** late clients get each channel's start-up history and joins ([287ec4f](https://github.com/thor/simrail-cabview/commit/287ec4fe445b5cb92ce743a12aaa677b9c6d87c3))
* **hook:** say plainly when the hook got in after the cab loaded ([d7e5a79](https://github.com/thor/simrail-cabview/commit/d7e5a79a9680b91b4e5153d9a8b44f8587c5795e))
* **hook:** the injector starts an already loaded hook instead of skipping it ([e1b1de4](https://github.com/thor/simrail-cabview/commit/e1b1de4492b67fd84153068399dbc76821f65e82))
* **host:** a guest frame between two io messages, so 36wed sees every cab event ([acec918](https://github.com/thor/simrail-cabview/commit/acec9183d1e336510b52a0135859eb2063843c50))
* **input:** one `tap` per DMI tap; the DLL times press and release ([17a43c2](https://github.com/thor/simrail-cabview/commit/17a43c260761a6786edbb7b9be8eb216eccdedba))
* **input:** the page's copy of a tap releases in the next frame again ([8850c91](https://github.com/thor/simrail-cabview/commit/8850c916624d1735c94ecbb42f8a6b8c33f84ba8))
* **relay:** a late page gets the 36wed cab messages raised before it joined ([10a74cf](https://github.com/thor/simrail-cabview/commit/10a74cf8395a2b201c77c8ec923a957e2ae8d1e0))
* **relay:** a new EVC replaces the last on the DMI's channel ([6e7c395](https://github.com/thor/simrail-cabview/commit/6e7c39508992835d1616335c4957785748ae67a1))
* **screens:** Dragon2 shows its main display and TDD as two screens ([a4ff09c](https://github.com/thor/simrail-cabview/commit/a4ff09ce9e3a477a1369c4e334bb26e3a2698979))
* **screens:** the EN76 and Dragon2 regions are confirmed in the game ([66d34a9](https://github.com/thor/simrail-cabview/commit/66d34a9ce24646a48353776752710b241cd83eef))
* **screens:** the Pendolino shows its two stacked displays and the radio, measured ([43c1988](https://github.com/thor/simrail-cabview/commit/43c1988024f353646be5a2edbae701fd8bd54730))
* **web:** bitmap quads after a lone triangle no longer shear dials and text ([aca6cf0](https://github.com/thor/simrail-cabview/commit/aca6cf0f458fc6845533d221e8717a6932dc1fd2))
* **web:** current train view stays put through a train reload ([91b045d](https://github.com/thor/simrail-cabview/commit/91b045d3ba19645e1e1c6ae0dd425ffc1ec47607))
* **web:** the radio shows in the current train without its own traffic ([80f08fa](https://github.com/thor/simrail-cabview/commit/80f08fa5329822bd38e660701d33b2fddeceb1ff))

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

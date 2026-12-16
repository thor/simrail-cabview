# Changelog

## [0.2.0](https://github.com/thor/simrail-cabview/compare/v0.1.1...v0.2.0) (2026-12-16)


### Features

* **input:** long presses from the browser into the game ([144dc39](https://github.com/thor/simrail-cabview/commit/144dc399033e8b02c09a3a004dad69487ae3c1cb))
* **input:** taps on the browser's DMI reach the game's active DMI (--inject) ([7ff0fca](https://github.com/thor/simrail-cabview/commit/7ff0fca4806879b8d276f7298a875a304b685b53))
* **input:** taps on the Impuls 2 cab screen go to the game; the page holds a tap like the DLL ([08d286d](https://github.com/thor/simrail-cabview/commit/08d286d08af5f49c952264a02d998385c67ee568))
* **release:** simrail-cabview.exe is a small app window ([c97da99](https://github.com/thor/simrail-cabview/commit/c97da992d60e1c4119bdb5f832ff0bb0d0f1b6ac))
* **web:** grid layout shows several screens at once ([eb8b789](https://github.com/thor/simrail-cabview/commit/eb8b789f0d96a6dc044dd25960f1354ac27aa5bb))
* **web:** open on the current train's screens and follow train changes ([4c0abd9](https://github.com/thor/simrail-cabview/commit/4c0abd99e79e6f19d5750c768cb5eb998ca75c45))
* **web:** the current train shows estimated screens, marked, with a switch to the whole display ([e03bd96](https://github.com/thor/simrail-cabview/commit/e03bd9660484f4b62eb18cd365b8ae209a37a6af))


### Bug Fixes

* **hook:** keep late clients' history per sending socket ([f46d7ab](https://github.com/thor/simrail-cabview/commit/f46d7ab98893de6ce9a93d32f4dc8d89d28264d9))
* **hook:** late clients get each channel's start-up history and joins ([7fabb66](https://github.com/thor/simrail-cabview/commit/7fabb66178ba9c377e92a5d3f66fec5f9dcb6868))
* **hook:** say plainly when the hook got in after the cab loaded ([2b63525](https://github.com/thor/simrail-cabview/commit/2b6352585f172af3fd641401c5ee9b92655c916e))
* **hook:** the injector starts an already loaded hook instead of skipping it ([5d91238](https://github.com/thor/simrail-cabview/commit/5d91238a1706b6d3443bd3605f046e41214421bc))
* **host:** a guest frame between two io messages, so 36wed sees every cab event ([7e6ccad](https://github.com/thor/simrail-cabview/commit/7e6ccadb33201e1e1db47e86fa7f8fcaeec394db))
* **input:** one `tap` per DMI tap; the DLL times press and release ([13a9cb4](https://github.com/thor/simrail-cabview/commit/13a9cb471942f6d2851ebc7fb69ad62de69505f9))
* **input:** the page's copy of a tap releases in the next frame again ([fa7b3cb](https://github.com/thor/simrail-cabview/commit/fa7b3cbc925fd592b6498ee1c87cb0a83eb0704e))
* **relay:** a late page gets the 36wed cab messages raised before it joined ([9a8f536](https://github.com/thor/simrail-cabview/commit/9a8f536cf2a8047cd22b1f421fe6f310eeafc070))
* **relay:** a new EVC replaces the last on the DMI's channel ([a204830](https://github.com/thor/simrail-cabview/commit/a20483013f786fa1a052b3d3f77923d1ba8a8d05))
* **screens:** Dragon2 shows its main display and TDD as two screens ([00c83a7](https://github.com/thor/simrail-cabview/commit/00c83a737bea7eff3928692924503161317aa6cb))
* **screens:** the EN76 and Dragon2 regions are confirmed in the game ([2dd8b26](https://github.com/thor/simrail-cabview/commit/2dd8b269e29d9eab72ba182cbbc1df8bbe1c3ae0))
* **screens:** the Pendolino shows its two stacked displays and the radio, measured ([377af14](https://github.com/thor/simrail-cabview/commit/377af14ce36d126bc0f8265ca6b0762c885aafdb))
* **web:** bitmap quads after a lone triangle no longer shear dials and text ([ce643ff](https://github.com/thor/simrail-cabview/commit/ce643ff5844614090db92a3c346b9c3ea02386fb))
* **web:** current train view stays put through a train reload ([af1d261](https://github.com/thor/simrail-cabview/commit/af1d2611515f51d06faf93bbbd21b99e2a8e1318))
* **web:** the radio shows in the current train without its own traffic ([fab0cba](https://github.com/thor/simrail-cabview/commit/fab0cba50a00f8f5c9dcbae0be3e53fd8086f115))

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

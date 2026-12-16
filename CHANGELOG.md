# Changelog

## [0.3.0](https://github.com/thor/simrail-cabview/compare/v0.2.0...v0.3.0) (2026-12-16)


### Features

* **app:** the hook relay and server in the app, headless serve ([f68bd3c](https://github.com/thor/simrail-cabview/commit/f68bd3c6bb06cadf2908ebf0239127c939ff1fb1))


### Bug Fixes

* **app:** review findings in the relay and server ([4135e03](https://github.com/thor/simrail-cabview/commit/4135e03a24f8705972df80b91c35472b903503f0))

## [0.2.0](https://github.com/thor/simrail-cabview/compare/v0.1.1...v0.2.0) (2026-12-16)


### Features

* **input:** long presses from the browser into the game ([9c54732](https://github.com/thor/simrail-cabview/commit/9c5473202062048d82b368cb4e6ea4496c03c42a))
* **input:** taps on the browser's DMI reach the game's active DMI (--inject) ([ecebe0e](https://github.com/thor/simrail-cabview/commit/ecebe0ef164a3dfd96224e736e67be04c502dc4a))
* **input:** taps on the Impuls 2 cab screen go to the game; the page holds a tap like the DLL ([a610bfe](https://github.com/thor/simrail-cabview/commit/a610bfe85930bcf290732d8461e1ba46f01181f2))
* **release:** simrail-cabview.exe is a small app window ([336f935](https://github.com/thor/simrail-cabview/commit/336f935b933e62715969fe792aa50f0a31a1e794))
* **web:** grid layout shows several screens at once ([71714fb](https://github.com/thor/simrail-cabview/commit/71714fb4671f30016b8e460c4e009d88a6e27dbe))
* **web:** open on the current train's screens and follow train changes ([b361497](https://github.com/thor/simrail-cabview/commit/b3614971ce4762f6db2eb81e05b9998dc9fb83a7))
* **web:** the current train shows estimated screens, marked, with a switch to the whole display ([34a2240](https://github.com/thor/simrail-cabview/commit/34a2240ef66cd040eddbd528a53143ccd4a3dee5))


### Bug Fixes

* **hook:** keep late clients' history per sending socket ([2ccc564](https://github.com/thor/simrail-cabview/commit/2ccc5647c67ae4871e6d8359e4b7ebcfbe0b824f))
* **hook:** late clients get each channel's start-up history and joins ([78367bc](https://github.com/thor/simrail-cabview/commit/78367bc23a651ac8ee3ab87497e1a8631a76c9bc))
* **hook:** say plainly when the hook got in after the cab loaded ([c31bc6a](https://github.com/thor/simrail-cabview/commit/c31bc6a8aca6422d5282671895388b5f39c95450))
* **hook:** the injector starts an already loaded hook instead of skipping it ([0696fcf](https://github.com/thor/simrail-cabview/commit/0696fcf393bb06b26b8920174544f47924677ad8))
* **host:** a guest frame between two io messages, so 36wed sees every cab event ([7c97eca](https://github.com/thor/simrail-cabview/commit/7c97eca6010801628a515954cda63e705702adbf))
* **input:** one `tap` per DMI tap; the DLL times press and release ([b3aa5f9](https://github.com/thor/simrail-cabview/commit/b3aa5f913ea148ca470095470c0b65c30dc6d20d))
* **input:** the page's copy of a tap releases in the next frame again ([6800cdd](https://github.com/thor/simrail-cabview/commit/6800cdd3799634eb3eae167e6516ea7982043793))
* **relay:** a late page gets the 36wed cab messages raised before it joined ([12cb130](https://github.com/thor/simrail-cabview/commit/12cb130e31196f833fc9d9e5563b367fe9d8de57))
* **relay:** a new EVC replaces the last on the DMI's channel ([296dade](https://github.com/thor/simrail-cabview/commit/296dadec1fc86264fbb7afcefea50bffffb34cc2))
* **screens:** Dragon2 shows its main display and TDD as two screens ([3e542b4](https://github.com/thor/simrail-cabview/commit/3e542b4905e80f888de236435ed0747091daea87))
* **screens:** the EN76 and Dragon2 regions are confirmed in the game ([02f38f5](https://github.com/thor/simrail-cabview/commit/02f38f5d135d91a13bf97b86c0ea9ad41bc8b884))
* **screens:** the Pendolino shows its two stacked displays and the radio, measured ([27e5b24](https://github.com/thor/simrail-cabview/commit/27e5b248ff0f15272c149dd60269f25f531f9e38))
* **web:** bitmap quads after a lone triangle no longer shear dials and text ([6b7ea67](https://github.com/thor/simrail-cabview/commit/6b7ea67a6af75aa670f9a72dcba6f1c302b372db))
* **web:** current train view stays put through a train reload ([da6de7e](https://github.com/thor/simrail-cabview/commit/da6de7ebff864d16a962fa701723f7a0a4757b67))
* **web:** the radio shows in the current train without its own traffic ([d1ad393](https://github.com/thor/simrail-cabview/commit/d1ad393b1fe4798358a5c5d03f6d27492ff22df8))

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

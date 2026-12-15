# simrail-cabview

**Your SimRail cab displays, on a tablet next to you.**

simrail-cabview takes the in-cab screens of SimRail (cab screens, the ETCS DMI,
radios) off your monitor and onto a second device: a tablet in a stand, a
spare laptop, a touchscreen in your home cockpit. It doesn't imitate them. It
runs **the game's own screen modules** in your browser, so what you see on the
tablet is what the cab shows.

- **Real screens, not replicas.** The original WebAssembly modules from your
  SimRail install draw every dial, page and DMI symbol.
- **Live mirror.** A small local server follows the running game and streams
  the screens to any browser on your network.
- **Touch-friendly.** Pick the screens you want and swipe between them; tap the
  DMI like you would in the cab.
- **ETCS sandbox.** Drive the real EVC and DMI with no game running, from start
  of mission up to Level 2 / Full Supervision, to learn or test.
- **Nothing shipped from SimRail.** Modules and assets load from your own
  install; this repo holds only the code that hosts them.

> Work in progress. The live mirror runs in the game for the Impuls 2; other
> trains work from recorded sessions or not yet, and input back into the game
> isn't there yet. See [Status](#status).

## How it works

```
SimRail (cab loaded) ──▶ instrumented screen module ──▶ memtap (reads memory)
                                                             │
tablet browser ◀── WebGL ◀── local server ◀── recorded bus traffic
                    (the same screen module, running in the browser)
```

A cab screen in SimRail is a WebAssembly module that talks to the train over
message buses. simrail-cabview records that traffic from the running game
(read-only) and feeds it into a second copy of the same module, in Node or in
your browser. Details: [docs/architecture.md](docs/architecture.md).

## Install

Windows with SimRail from Steam; nothing else to install.

1. Download `simrail-cabview-<version>-windows-x64.zip` from
   [Releases](https://github.com/thor/simrail-cabview/releases) and unzip it.
2. Double-click `simrail-cabview.exe`. It finds SimRail, starts the server
   and opens the cab view in your browser.
3. Start SimRail and load a cab. The hook attaches to the game while it runs;
   no game file is changed.
4. For a tablet: `simrail-cabview serve --lan` prints the address to open
   there (trusted network only: no password).

Uninstall: delete the folder. More in the zip's `README.txt`, including the
alternative of installing the hook as a game file.

## Quick start (from source)

Needs Node.js, Windows and a SimRail install.

```powershell
npm install

# Watch a recorded session in the browser
node server/main.mjs --capture captures\<session>
# open http://127.0.0.1:8080/web/picker.html?from=40000

# Follow the running game (setup and safety rules: docs/capture.md)
node server/main.mjs --live captures
# open http://127.0.0.1:8080/
```

The server listens on `127.0.0.1` only; add `--lan` to reach it from a tablet
on a network you trust. Screen modules are read from
`SIMRAIL_SCREENS` (default
`E:\SteamLibrary\steamapps\common\SimRail\SimRail_Data\StreamingAssets\screens`).

Recording new sessions swaps game files for a while; follow
[docs/capture.md](docs/capture.md), which restores them afterwards.

## Status

| | |
|---|---|
| Live mirror | Runs in the game (Impuls 2); latency on a real tablet not measured yet |
| ETCS DMI | Mirrors the in-game DMI, Full Supervision included |
| ETCS sandbox | Real EVC + DMI offline, up to Level 2 / FS |
| Touch | In the browser; not yet back into the game |
| Every display, input back into the game | Hook attached to the running game: first in-game run works for the Impuls 2 (main display + DMI); input back into the game not yet tried ([docs/bus-hook.md](docs/bus-hook.md)) |

### Tested

Every train in SimRail that has screen modules, and how far each one works.

| Train | Screen | Recorded in game | Renders (Node, browser) | Live in game |
|---|---|---|---|---|
| Impuls 2 (36WEd) | Main display (`36wed`) | ✅ | ✅ main page; menu pages not followed yet | ✅ with pauses ([backlog D](docs/backlog.md)) |
| Impuls 2 (36WEd) | ETCS DMI (`dmi` + `evc`) | ✅ | ✅ up to Level 2 / FS | ✅ |
| E186 (Traxx); also EU43, likely BR285 | Main, speedometer, radio (`traxx_renderer`) | ✅ (E186) | ✅ | not yet |
| E186, BR285 (likely), ED250, Dragon2 | ETCS DMI (same `dmi` + `evc` as the Impuls 2) | ❌ | not tested | ❌ |
| Dragon2 (E6ACTa, ET25) | Main display (`dragon2`) | ❌ | ⚠️ draws offline with Impuls data, partly | ❌ |
| Pendolino ED250 | Main display, radio (`pendolino`) | ❌ | ⚠️ draws offline with Impuls data | ❌ |
| EN76 / EN96 (Elf) | Status display, speedometer | ❌ | ⚠️ draws offline with Impuls data | ❌ |
| ČD 163 | LCD (`cd_163`), radio (`radio_vo67`, likely) | ❌ | not tested | ❌ |
| Polish cabs (4E, Elf, likely others) | Koliber radio (`koliber`) | ❌ | not tested | ❌ |

Trains with no screen module, so nothing to mirror: EN57 / EN71, 4E
(EU07 / EP07 / EP08), ET22, Ty2. The full list is in
[docs/status.md](docs/status.md); next steps in
[docs/backlog.md](docs/backlog.md).

## Related projects

- [SimRail-MQTT](https://github.com/ValeriyRadchenko/SimRail-MQTT): custom
  train controllers (Arduino, joysticks, gamepads) over SimRail's MQTT
  interface.
- [simrail-streamdeck](https://github.com/sohowaty/simrail-streamdeck): Stream
  Deck plugin for SimRail's built-in MQTT interface.

## Docs

See [docs/](docs/).

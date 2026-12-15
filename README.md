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

> Early and experimental. The live mirror works in the game for the Impuls 2
> (main display and ETCS DMI), without changing any game files. Other trains
> aren't set up yet, and touch doesn't reach the game yet. See
> [Status](#status).

## How it works

```
SimRail ──▶ simrail-cabview listens in on what the cab screens receive
                    │
tablet browser ◀── the same screens, redrawn by the game's own modules
```

Each cab screen in SimRail is a small program that the train feeds with data.
simrail-cabview attaches to the running game, passes that same data to a second
copy of the screen in your browser, and lets it draw. Details:
[docs/architecture.md](docs/architecture.md).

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
| Live mirror | Works in the game for the Impuls 2 (main display and DMI), no game files changed; tablet latency not measured yet |
| ETCS DMI | Mirrors the in-game DMI, Full Supervision included |
| ETCS sandbox | Real EVC + DMI offline, up to Level 2 / FS |
| Touch | In the browser; not yet back into the game |
| Other trains | Most of their screens draw offline; not yet set up for the live mirror |

### Tested

Every train in SimRail that has screen modules, and how far each one works.

| Train | Screen | Recorded in game | Renders (Node, browser) | Live in game |
|---|---|---|---|---|
| Impuls 2 (36WEd) | Main display (`36wed`) | ✅ | ✅ main page; menu pages not followed yet | ✅ |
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

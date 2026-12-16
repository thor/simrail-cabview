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
  the screens to any browser on your network. It opens on the train you're
  driving and switches by itself when you change trains.
- **Touch-friendly.** Pick the screens you want and swipe between them, or
  show several at once; tap the DMI like you would in the cab.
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
2. Double-click `simrail-cabview.exe`. A small window finds SimRail, starts
   the server and shows the address to open, with a live log, Start/Stop and
   two settings: LAN (tablets on your network) and Inject (taps on the ETCS and Impuls 2 screens act in
   the game, experimental).
3. Start SimRail and load a cab. The hook attaches to the game while it runs;
   no game file is changed. Started after a cab is loaded, the app asks you
   to reload the cab (leave the train and get back in).
4. For a tablet: tick LAN and open the address the window shows there
   (trusted network only: no password).

Uninstall: delete the folder. More in the zip's `README.txt`, including the
alternative of installing the hook as a game file.

## Status

| | |
|---|---|
| Live mirror | Works in the game for the Impuls 2, E186, Dragon2, EN76 and Pendolino, no game files changed; follows the train you're in; tablet latency not measured yet |
| ETCS DMI | Mirrors the in-game DMI, Full Supervision included |
| ETCS sandbox | Real EVC + DMI offline, up to Level 2 / FS |
| Touch | Taps on the ETCS DMI and the Impuls 2 screen act in the game (Inject setting, experimental); long presses not yet |
| Other trains | EN96, ČD 163 and the Koliber radio's own screen area not yet seen live |

### Tested

Every train in SimRail that has screen modules, and how far each one works.

| Train | Screen | Recorded in game | Renders | Live in game |
|---|---|---|---|---|
| Impuls 2 (36WEd) | Main display | ✅ | ✅ all pages (menu pages follow taps from the browser) | ✅ |
| Impuls 2 (36WEd) | ETCS DMI | ✅ | ✅ up to Level 2 / FS | ✅ |
| E186 (Traxx); also EU43, likely BR285 | Main, speedometer, radio | ✅ (E186) | ✅ | ✅ (E186) |
| E186, BR285 (likely), ED250, Dragon2 | ETCS DMI (same as the Impuls 2) | ❌ | not tested | ❌ |
| Dragon2 (E6ACTa, ET25) | Main display, TDD | ❌ | ✅ | ✅ |
| Pendolino ED250 | Two displays, radio | ❌ | ✅ | ✅ |
| EN76 (Elf) | Status display, speedometer | ❌ | ✅ | ✅ |
| EN96 (Elf) | Status display, speedometer | ❌ | ⚠️ draws offline with Impuls data | not yet |
| ČD 163 | LCD, radio (likely) | ❌ | not tested | ❌ |
| Polish cabs (Impuls 2, 4E, Elf, likely others) | Koliber radio | ❌ | ⚠️ whole display (screen area estimated) | ✅ (Impuls 2) |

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

## Development

Working on simrail-cabview: [docs/contributing.md](docs/contributing.md).

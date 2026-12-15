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

## Quick start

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

### Tested

| Train | Screen | Recorded in game | Renders (Node, browser) | Live in game |
|---|---|---|---|---|
| Impuls 2 (36WEd) | Main display (`36wed`) | ✅ | ✅ main page; menu pages not followed yet | ✅ with pauses ([backlog E](docs/backlog.md)) |
| Impuls 2 (36WEd) | ETCS DMI (`dmi` + `evc`) | ✅ | ✅ up to Level 2 / FS | ✅ |
| E186 (Traxx) | Main, speedometer, radio (`traxx_renderer`) | ✅ | ✅ | not yet |
| EN76 / EN96 (Elf) | Status display, speedometer | ❌ | ⚠️ draws, but only with the Impuls's data | ❌ |

Other screen modules in the game (`dragon2`, `pendolino`, `cd_163`,
`koliber`, `radio_vo67`) are untested and not yet matched to trains. The full
list is in [docs/status.md](docs/status.md); next steps in
[docs/backlog.md](docs/backlog.md).

## Related projects

- [SimRail-MQTT](https://github.com/ValeriyRadchenko/SimRail-MQTT): custom
  train controllers (Arduino, joysticks, gamepads) over SimRail's MQTT
  interface.
- [simrail-streamdeck](https://github.com/sohowaty/simrail-streamdeck): Stream
  Deck plugin for SimRail's built-in MQTT interface.

## Docs

See [docs/](docs/).

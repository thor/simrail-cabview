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

> Work in progress. Rendering, ETCS and the browser view work from recorded
> sessions; the live mirror is tested offline and not yet in the game, and
> input back into the game isn't there yet. See [Status](#status).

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
| Cab screens (E186 `traxx_renderer`) | Render from recordings, in Node and the browser |
| ETCS DMI (Impuls 2 / 36WEd) | Mirrors the in-game DMI, Full Supervision included |
| ETCS sandbox | Real EVC + DMI offline, up to Level 2 / FS |
| Live mirror | Works offline; first in-game run pending |
| Touch | In the browser; not yet back into the game |
| 36WEd cab screens | Waiting for a clean recording |

The full list is in [docs/status.md](docs/status.md); next steps in
[docs/backlog.md](docs/backlog.md).

## Related projects

- [SimRail-MQTT](https://github.com/ValeriyRadchenko/SimRail-MQTT): custom
  train controllers (Arduino, joysticks, gamepads) over SimRail's MQTT
  interface.
- [simrail-streamdeck](https://github.com/sohowaty/simrail-streamdeck): Stream
  Deck plugin for SimRail's built-in MQTT interface.

## Docs

Everything below the surface lives in [docs/](docs/): capture, protocols, the
host ABI, the browser view, input and every CLI. [AGENTS.md](AGENTS.md) has the
index, ordered by task.

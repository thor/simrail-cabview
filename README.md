# simrail-cabview

Show SimRail's in-cab displays (cab screens, ETCS DMI, radios) on a tablet by
running the game's own screen modules (WebAssembly) outside the game, in
Node or a browser, fed with bus traffic captured from the game.

Nothing from SimRail is copied into this repo. The tools load the `.wasm`
modules and their assets from your local install, and instrumented copies are
built locally (into `build/`, which is gitignored like `captures/`).

## Status

- **Capture works.** An instrumented copy of a screen module records its bus
  traffic into a ring buffer; `tools/memtap.ps1` reads it out of the running
  game (read-only) while the cab keeps working. See [docs/capture.md](docs/capture.md).
- **Cab screens render offline and in the browser.** Replaying a capture into
  the original `traxx_renderer` (E186) renders complete frames: dials, page
  backgrounds, text. The browser view draws them with WebGL from a capture
  stream and matches the Node rasterizer's PNG.
- **ETCS runs offline.** `src/cohost.mjs` hosts the real `evc.wasm` and
  `dmi.wasm` together; with a scripted sim peer and touch input they go through
  start of mission to **SR** (Level 1) or **SN** (SHP), as in the game.
- **The in-game DMI can be mirrored**: replaying captured `evc_dmi` traffic into
  a fresh `dmi.wasm` (`src/mirror.mjs`) reproduces what the cab showed,
  including FS with the planning area.
- **Live relay**: `server/main.mjs --live captures` follows memtap while it
  runs and streams to the browser, so the tablet mirrors the running game
  (tested offline; not yet in the game).
- **Touch works in the browser** (`input=1`), and `web/cohost.html` runs an
  interactive ETCS DMI with no capture. Input into the running game doesn't
  exist yet ([docs/input.md](docs/input.md)).
- **ETCS Level 2 / FS offline**: `src/evc_replay.mjs` replays the Impuls 2
  capture into a fresh evc up to Level 2 / FS, and cohost reaches it with no
  capture, using a scripted RBC and balise group (`RBC`, `BALISE`, `DRIVE`).
- **Not yet:** input into the game (cab buttons, DMI touch), and a clean
  capture of the 36wed cab screens (memtap lost data on fast rings; fixed
  and self-tested offline, not yet re-captured in the game). See
  [docs/backlog.md](docs/backlog.md).

## Quick start

```powershell
npm install
$screens = "E:\SteamLibrary\steamapps\common\SimRail\SimRail_Data\StreamingAssets\screens"   # or set SIMRAIL_SCREENS

# Browser view of a capture (127.0.0.1 only; add --lan for a tablet on a trusted network)
node server/main.mjs --capture captures\<session>
# open http://127.0.0.1:8080/web/picker.html?from=40000 (pick screens, swipe between them)

# Live: memtap in the game (docs/capture.md), the server follows its newest session
node server/main.mjs --live captures
# open http://127.0.0.1:8080/ (the picker; pages use the live feed by default)

# Render a capture to PNG in Node
$env:REPLAY = "captures\<session>"; $env:REPLAY_N = 3000; $env:REPLAY_FROM = 40000
$env:PNG = "build/frame.png"; $env:PNG_SCALE = 1
node src/probe.mjs "$screens\traxx_renderer.wasm"

# ETCS: mirror a captured DMI, or run evc + dmi together
$env:BLOCK = "1ac"; $env:AT = "6470000"; node src/mirror.mjs captures\20261203-043012   # FS in the 36WEd capture
node src/cohost.mjs     # see docs/protocol-etcs.md for the SR / SN scripts
```

Capturing new traffic modifies game files temporarily; follow the safety rules
in [docs/capture.md](docs/capture.md).

## Docs

| Doc | Read it for |
|---|---|
| [docs/architecture.md](docs/architecture.md) | How the game runs screens, the host core, module layout, data flow |
| [docs/host-abi.md](docs/host-abi.md) | `simrail_base_v1` / `simrail_ui_v1` imports, callbacks, draw data |
| [docs/browser-view.md](docs/browser-view.md) | Server, page, URL parameters, LAN use, checking against the harness |
| [docs/capture.md](docs/capture.md) | Instrumenting, memtap, swap and restore, safety rules, next capture |
| [docs/protocol-pyscreen.md](docs/protocol-pyscreen.md) | The cab screens' `pyscreen` schema and snapshots |
| [docs/protocol-etcs.md](docs/protocol-etcs.md) | `evc_sim` / `evc_dmi`, the in-game timeline, acknowledgements, cohost scripts |
| [docs/input.md](docs/input.md) | Touch in the browser, the ETCS cohost page, routes for cab buttons (MQTT) |
| [docs/tools.md](docs/tools.md) | Every CLI and tool, with arguments and environment variables |
| [docs/backlog.md](docs/backlog.md) | Next steps and known issues |

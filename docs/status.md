# Status

What works today, in detail. The README has the short version; next steps are
in [backlog.md](backlog.md).

- **Capture works.** An instrumented copy of a screen module records its bus
  traffic into a ring buffer; `tools/memtap.ps1` reads it out of the running
  game (read-only) while the cab keeps working. See [capture.md](capture.md).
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
  exist yet ([input.md](input.md)).
- **ETCS Level 2 / FS offline**: `src/evc_replay.mjs` replays the Impuls 2
  capture into a fresh evc up to Level 2 / FS, and cohost reaches it with no
  capture, using a scripted RBC and balise group (`RBC`, `BALISE`, `DRIVE`).
- **Not yet:** input into the game (cab buttons, DMI touch), and a clean
  capture of the 36wed cab screens (memtap lost data on fast rings; fixed
  and self-tested offline, not yet re-captured in the game). See
  [backlog.md](backlog.md).

## Developer commands

Arguments and environment variables for each are in [tools.md](tools.md).

```powershell
$screens = "E:\SteamLibrary\steamapps\common\SimRail\SimRail_Data\StreamingAssets\screens"   # or set SIMRAIL_SCREENS

# Render a capture to PNG in Node
$env:REPLAY = "captures\<session>"; $env:REPLAY_N = 3000; $env:REPLAY_FROM = 40000
$env:PNG = "build/frame.png"; $env:PNG_SCALE = 1
node src/probe.mjs "$screens\traxx_renderer.wasm"

# ETCS: mirror a captured DMI, or run evc + dmi together
$env:BLOCK = "1ac"; $env:AT = "6470000"; node src/mirror.mjs captures\20261203-043012   # FS in the 36WEd capture
node src/cohost.mjs     # see protocol-etcs.md for the SR / SN scripts
```

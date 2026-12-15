# Architecture

How SimRail runs its screen modules, and how this project hosts the same
modules outside the game. For the import-by-import ABI see
[host-abi.md](host-abi.md); for the bus protocols see
[protocol-pyscreen.md](protocol-pyscreen.md) and [protocol-etcs.md](protocol-etcs.md).

## In the game

- Each display is a C/C++ WebAssembly module in
  `SimRail_Data/StreamingAssets/screens/`, run by wasmtime inside
  `Plugins/x86_64/libsimrailwasmruntime.dll`. Modules draw with **Dear ImGui**
  behind a `UiPlatform` layer, and `present()` hands the host an `ImDrawData`.
- **One module can draw a whole cab.** `traxx_renderer` draws every E186 screen
  (main display, speedometer, radio) onto one 2048x2048 sheet that the game maps
  onto the screens. Replacing it blanks them all.
- Bitmaps (dial faces, day/night page backgrounds, icons) and fonts are packed
  into one atlas texture (1141x7336 for the E186).
- Modules talk over a **message bus** of named channels ("sockets"). Unity is
  just another participant (`BusRouter_createSocket`,
  `BusSocket_broadcast/sendTo/receive`).
- Each module has a file root: cab screens read from `screens/res/`, the ETCS
  pair (`dmi`, `evc`) from `screens/etcs/`.
- The game does **not** check module integrity. `write_file` doesn't land on
  disk, and module `debug_print` output doesn't appear in the game log
  (`%USERPROFILE%\AppData\LocalLow\SimKol\SimRail\logs`).
- Cab buttons don't reach the display over the bus. Cab screens only receive
  `pyscreen`; their `io` socket and outgoing traffic were empty in the E186
  captures. Buttons go through the game's input system
  (`physics_input_traxx_e186/display1_F1`, ...).

| Module | Sockets | Notes |
|---|---|---|
| `traxx_renderer` (E186), `36wed`, `dragon2` | `pyscreen`, `io` | |
| `en76_renderer`, `en96_renderer`, `pendolino`, `cd_163` | `pyscreen` | |
| `koliber`, `radio_vo67` | `pyscreen` | radios |
| `dmi` | `evc_dmi` (`DMI_`) | ETCS display; files from `screens/etcs/` |
| `evc` | `evc_sim` (`SRV_` and `EVC_`), `evc_logging`, `evc_dmi` (`EVC_`) | ETCS logic, no UI imports; files from `screens/etcs/` |

`evc` and `dmi` are SimRail builds of the open-source cesarBLG ETCS EVC/DMI
(github.com/cesarBLG/ETCS, MPL-2.0). Nothing of it is copied here.

## The host

One environment-neutral core (`src/host/`, `src/tap.mjs`, `src/imgui_draw.mjs`,
`src/raster.mjs`, `src/ring.mjs`) runs in Node and in the browser. It uses no
`node:*`, DOM or `Buffer` APIs; everything outside the guest is injected:

| Dependency | Interface | Node | Browser |
|---|---|---|---|
| FileSource | `read(path) -> Uint8Array \| undefined` (synchronous), `write?(path, bytes)` | `DirFiles` (`src/node/files.mjs`) | `HttpFileSource` (`web/files.mjs`): sync XHR per file, cached; preloads the paths the module read on earlier loads (`localStorage`) |
| Clock | `ManualClock` (`src/host/timers.mjs`): `now()` ms (number), `schedule`, `advance`, `set` | simulated or `Date.now()` deltas | `requestAnimationFrame` deltas |
| Bus | `Bus` (`src/host/bus.mjs`): channels, peers `{tag, index}`, `send_to`, `broadcast_tid`, `broadcast`, observers | shared by evc + dmi in cohost | private per screen |
| TextureStore | `create(w, h, rgba) -> id`, `destroy(id)`; `rgba` is a view into guest memory, copy or upload it during the call | `TextureStore` (`src/host/ui_abi.mjs`) | `WebGLRenderer` (`web/renderer.mjs`) |
| Presenter | `present(draw)` with draw data copied out of the guest | `LastFrame` + `src/node/png_out.mjs` | `WebGLRenderer.draw` |

The UI part is optional: `loadScreen` only attaches `simrail_ui_v1` if the
module imports it (evc doesn't).

### Rules the core enforces

- **One tick, everywhere**: `step(clock, screens, ms)` (`src/host/loop.mjs`)
  advances the clock (due `delay` timers fire in order), pumps bus traffic
  until quiet, runs `beforeFrame` (sim statements, input, feed records), pumps,
  asks each UI screen for a frame, pumps again. Node CLIs and the browser's rAF
  loop call the same function; only the source of `ms` differs.
- **No re-entrancy**: bus events and feed records are only queued
  (`BaseAbi.inject`, `Feed.push`, bus `onEvent`) and reach a guest in
  `BaseAbi.pump()`, called from the loop, never from inside another guest's
  import or from an async stream callback. Queues are capped at 4096 events per
  socket (oldest dropped).
- **Memory ownership**: the host `alloc_mem`s a copy of each received message
  and of each file read; **the guest frees both**. The host never frees them.

### Module layout

| Path | What |
|---|---|
| `src/host/guest.mjs` | `Guest` (instance, memory helpers, `start()`), `Future` (one-shot guest callback) |
| `src/host/base_abi.mjs` | `simrail_base_v1`: files, timer, `delay`, sockets, quit; `inject()` queues, `pump()` delivers (a guest frame between two `io` messages) |
| `src/host/ui_abi.mjs` | `simrail_ui_v1`: textures, frames (`frame()`), input (`input()`), sound stubs; `TextureStore`, `LastFrame` |
| `src/host/bus.mjs` | In-process bus, `tagName`/`tagValue` |
| `src/host/timers.mjs` | `ManualClock` |
| `src/host/loop.mjs` | `step()`, `pumpAll()` |
| `src/host/screen.mjs` | `loadScreen()`: guest + base ABI + optional UI ABI; `start()`, `shutdown()` |
| `src/host/feed.mjs` | Tap records into a screen: `Feed.push`, `Timeline` (recorded timeline), `replay()` (as fast as possible), `receivedRecords`, `isPyscreenSnapshot` |
| `src/tap.mjs` | Tap record format: `records`, `blockRecords` (prologue + ring via `mergeBlock` / `prologueOverlap`), `findMagic`, `encodeRecord`, `TapStreamParser`, `peerParts`/`peerOf`, `KIND` |
| `src/ring.mjs` | Reads instrumented ring blocks out of a guest's memory |
| `src/imgui_draw.mjs` | Reads `ImDrawData` out of module memory |
| `src/raster.mjs`, `src/png.mjs` | Software rasterizer and PNG encoder |
| `src/pyscreen.mjs` | `pyscreen` schema and snapshot decoder |
| `src/node/files.mjs` | `DirFiles`, `rootsFor(module)`, `inside()` path guard, `screensDir()` (`SIMRAIL_SCREENS`) |
| `src/node/capture.mjs` | Capture sessions: `captureBlocks`, `pickBlock`, `blockStreams` |
| `src/node/png_out.mjs` | Frame and texture PNGs |
| `src/probe.mjs`, `src/cohost.mjs`, `src/mirror.mjs` | Node CLIs, see [tools.md](tools.md) |
| `server/` | HTTP server for the browser view, see [browser-view.md](browser-view.md) |
| `web/` | Browser view: `main.mjs` (wiring, rAF loop), `renderer.mjs` (WebGL), `files.mjs`, `feed.mjs` |
| `tools/` | Capture and inspection tools, see [tools.md](tools.md) |

## Data flow

```
game: screen module (instrumented copy) --ring buffer in its memory--> memtap.ps1 --> captures/<session>/{prologue,ring}_<block>.bin
                                                                                             |
   Node:    blockStreams -> blockRecords -> receivedRecords -> replay() / Timeline -> Feed.push -> BaseAbi queue -> step() -> guest -> present -> raster -> PNG
   Browser: server/capture-stream.mjs (paced, chunked tap stream) -> TapStreamParser -> Feed.push -> ... step() on rAF -> present -> WebGL
   Live:    server/live-stream.mjs (tails the session memtap is writing: history, then new records) -> same as Browser
```

A capture block is one module instance (one ring). Records are delivered to
the socket handle they were recorded on; this works because a fresh module
opens its sockets in the same order as in the game. Peers in records are
`u64 = tag | index << 32` and reach the guest as `peer_lo = tag`,
`peer_hi = index`.

The live relay (`--live`, see [browser-view.md](browser-view.md#live-relay))
follows memtap's files instead of a finished capture; everything after
`Feed.push` is the same.

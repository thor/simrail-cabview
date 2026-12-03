# simrail-cabview

Goal: show SimRail's in-cab displays (HMI, ETCS DMI, radios) on a tablet by
running the game's own screen modules in a browser, fed with live data from
the game.

Nothing from SimRail is copied into this repo. Tools load the `.wasm` modules
and assets from your local install, and instrumented copies are built locally.

## Status

- **Live capture works.** An instrumented copy of a screen module records
  its bus traffic into a ring buffer, and `memtap.ps1` reads it out of the
  running game (read-only). The cab displays keep working while it does.
- **The `pyscreen` protocol is decoded**: a field schema followed by ~85 Hz
  typed snapshots (`src/pyscreen.mjs`). Display menu state (`screenmode`,
  `menuposition`) lives in the sim, so a mirrored module shows what the cab shows.
- **Offline rendering works, including bitmaps**: replaying a capture into
  the original `traxx_renderer` makes it present ImGui draw data, which
  `src/raster.mjs` renders to complete PNG frames (dial faces, page
  backgrounds, vector shapes and text).
- Bitmaps were missing earlier because `draw_image` emits its quads with
  **negated UVs** (see the `present` row below) and the rasterizer clamped
  them to texel (0,0). The atlas flags were fine all along.
- **The browser view works** (`server/`, `web/`): the original `traxx_renderer`
  runs in the page on the same host core as the Node harness, is fed a capture
  replay over a chunked HTTP stream and draws with WebGL. Checked in headless
  Edge (SwiftShader WebGL): at the same capture moment it matches the
  software-rendered harness PNG except for anti-aliased edges (0.12% of pixels
  differ by more than 8/255, from LINEAR vs nearest texture filtering).
- The host is split into an environment-neutral core (`src/host/`) with Node
  (`src/node/`) and browser (`web/`) adapters; `probe.mjs` runs on it and
  renders byte-identical PNGs to before.
- `dmi.wasm` (ETCS) now starts and presents a 640x480 frame in the harness
  (`SIMULATE=1`); no `evc_dmi` traffic captured yet.

## Layout

| Path | What |
|---|---|
| `src/host/module.mjs` | Instantiates a module from import providers (`{namespace, bind(guest)}`); `Guest` memory access; one-shot `Callback` futures |
| `src/host/base.mjs` | `simrail_base_v1` over an injected FileSource `{read, write?}`, Clock `{now}` and bus hooks `{onOpen, onSend}`; `sockets.deliver` (queued until the guest re-registers), timers, `dispose` |
| `src/host/ui.mjs` | `simrail_ui_v1` over an injected TextureStore `{create, destroy}` and `onPresent(drawData)`; bound only if the module imports it (evc doesn't) |
| `src/host/screen.mjs` | Composes base + ui into one running screen (`loadScreen`) |
| `src/host/feed.mjs`, `clock.mjs`, `textures.mjs` | `FeedPlayer` (tap records -> sockets), capture replay order (`replayable`); manual and wall clocks; in-memory texture store |
| `src/tap.mjs` | Tap record format without Buffer: parser, `encodeRecord`, incremental `TapStreamParser` (`src/tapfile.mjs` re-exports it for the tools) |
| `src/node/files.mjs`, `src/node/capture.mjs` | Node file source over `res/` and `etcs/`; capture session reader |
| `src/probe.mjs` | Node harness on the host core: logs host calls, simulates, replays captures, renders PNGs |
| `server/main.mjs` | HTTP server for the browser view (`node:http`, 127.0.0.1 unless `--lan`) |
| `server/assets.mjs` | Read-only game module/file access confined to `screens/`; start-up file manifest from a Node dry run |
| `server/capture-stream.mjs` | Capture replay paced by its timer, sent as a chunked tap-record stream |
| `web/` | Browser view: `main.mjs` (wiring, rAF loop), `renderer.mjs` (WebGL), `files.mjs` (preloading file source), `feed.mjs` (record stream) |
| `tools/screenshot.mjs` | Headless Edge screenshot over DevTools after a real-time wait (SwiftShader WebGL) |
| `src/pyscreen.mjs` | Decoder for the `pyscreen` schema and snapshots |
| `src/imgui_draw.mjs` | Reads `ImDrawData` out of module memory |
| `src/raster.mjs`, `src/png.mjs` | Software rasterizer and PNG encoder for draw data |
| `tools/instrument.mjs` | Builds an **instrumented** module: original behaviour plus ring-buffer capture of all bus traffic |
| `tools/memtap.ps1`, `tools/MemTap.cs` | Follows instrumented rings in the running game and writes `captures/<session>/` |
| `tools/swap-module.ps1` | Swaps a game screen module for a build (keeps `.wasm.orig`), or restores it |
| `tools/read_tap.mjs` | Lists or summarises capture records (`--summary`) |
| `tools/decode_pyscreen.mjs` | Decodes `pyscreen` captures into named fields (`--schema`, `--last`, `--changes`, `--field a,b`) |
| `tools/analyze_frames.mjs` | Finds changing words in fixed-size messages |
| `tools/trace.mjs` | Builds a copy that calls `debug_print(<index>, 0)` on entry to chosen functions |
| `tools/patch_entry.mjs` | Builds a copy with custom WAT snippets at the entry of chosen functions (e.g. log struct fields via `debug_print(a, b)`); run the harness with `RAW_DEBUG=1` |
| `tools/build_tap.mjs` | Stand-alone tap module. **Blanks the whole cab in-game**; superseded by `instrument.mjs` |
| `tools/append_custom_section.mjs` | Byte-modifies a module without changing behaviour (integrity test) |
| `tools/wasm_iface.py`, `wasm_names.py`, `wasm_functype.py`, `wat_func.mjs`, `pe_exports.py` | Inspection helpers |

## Capturing live traffic

```powershell
npm install
$screens = "E:\SteamLibrary\steamapps\common\SimRail\SimRail_Data\StreamingAssets\screens"
node tools/instrument.mjs "$screens\traxx_renderer.wasm" build\traxx_renderer.instrumented.wasm
.\tools\swap-module.ps1 -Module traxx_renderer -Tap build\traxx_renderer.instrumented.wasm
# load the cab in single player, then:
.\tools\memtap.ps1 -Seconds 90
.\tools\swap-module.ps1 -Module traxx_renderer -Restore
node tools/decode_pyscreen.mjs captures\<session> --changes
```

Instrument from the original (`.wasm`, or `.wasm.orig` while a build is
swapped in). The ring holds 1 MiB (~6 s at 160 KB/s); the 256 KiB prologue
keeps the start-up records (schema) even if the reader attaches late.
Use single player while game files are modified.

## Rendering a capture offline

```powershell
$env:REPLAY = "captures\<session>"; $env:REPLAY_N = 3000; $env:REPLAY_EVERY = 10
$env:REPLAY_FROM = 40000           # ms; skip early snapshots (schema is always sent)
$env:PNG = "build/frame.png"       # PNG_SCALE (default 0.5), DUMP_TEXTURES=1, UVSTATS=1
node src/probe.mjs "$screens\traxx_renderer.wasm"
```

## Browser view

```powershell
node server/main.mjs --capture captures\<session> [--port 8080] [--lan] [--screens <...\screens>]
# open http://127.0.0.1:8080/web/index.html?from=40000
```

URL parameters: `region=full|main|speedo|radio` (or `x,y,w,h` on the 2048
sheet), `scale` (canvas pixels per display unit), `from`/`to` (capture ms),
`speed`, `loop=0`, `status=0` (hide the status line), `module`, `feed`.

The server binds to 127.0.0.1. `--lan` binds to all interfaces so a tablet on
the same network can open `http://<pc-ip>:<port>/`; there is no
authentication, so use it only on a trusted network. Windows Firewall allow
rules are per node.exe path; if the tablet can't connect, allow the port on the
private profile (admin PowerShell):

```powershell
New-NetFirewallRule -DisplayName "simrail-cabview 8080" -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow -Profile Private
```

How it fits together: the page fetches `/game/manifest/<module>` (the files
the module reads during start-up, found by a dry run on the server) and
preloads them, because `read_file` is synchronous; anything else falls back to
a synchronous XHR. It then compiles `/game/module/<module>.wasm`, starts it on
the host core with a wall clock and the WebGL renderer as texture store, reads
tap records from `/feed/capture` and asks for a frame on every animation
frame. The feed is just an async iterable of tap records, so a live relay can
replace the capture stream without touching the rest.

The capture stream sends the records before `from` at once (minus pyscreen
snapshots), then paces the rest by their timer at `speed`, shortening gaps over
250 ms (the prologue-to-ring gap), and loops unless `loop=0` or `to` is given.

To check a frame against the harness:

```powershell
$env:REPLAY = "captures\<session>"; $env:REPLAY_N = 3000; $env:REPLAY_FROM = 40000
$env:PNG = "build/harness.png"; $env:PNG_SCALE = 1
node src/probe.mjs "$screens\traxx_renderer.wasm"
# the 3000th message after from=40000 has timer 75093 in capture 20261203-033154
node tools/screenshot.mjs "http://127.0.0.1:8080/web/index.html?from=40000&to=75093&speed=10&loop=0&status=0" build/browser.png --size 2048x2048 --wait 9000
```

## What we know

### Architecture

- Each display is a C/C++ WebAssembly module in `StreamingAssets/screens/`,
  run by wasmtime inside `Plugins/x86_64/libsimrailwasmruntime.dll`. Modules
  draw with **Dear ImGui** behind a `UiPlatform` layer, and `present()` hands
  the host an `ImDrawData`.
- **One module can draw a whole cab.** `traxx_renderer` draws every E186
  screen (main display, speedometer, radio) onto one 2048x2048 sheet that the
  game maps onto the screens. Replacing it blanks them all.
- Bitmaps (dial faces, page backgrounds in day/night variants, icons) and
  fonts are packed into a single atlas texture (1141x7336 for the E186).
- Modules talk over a **message bus** of named sockets. Unity is just another
  participant (`BusRouter_createSocket`, `BusSocket_broadcast/sendTo/receive`).
- The game does **not** check module integrity, and `write_file` doesn't land on disk.
- Module `debug_print` output doesn't appear in the game log
  (`%USERPROFILE%\AppData\LocalLow\SimKol\SimRail\logs`).
- Cab buttons don't reach the display over the bus. The display only receives
  `pyscreen`, and `io` and outgoing traffic were empty in the E186 captures.

| Module | Sockets | Notes |
|---|---|---|
| `traxx_renderer` (E186), `36wed`, `dragon2` | `pyscreen`, `io` | |
| `en76_renderer`, `en96_renderer`, `pendolino`, `cd_163` | `pyscreen` | |
| `koliber`, `radio_vo67` | `pyscreen` | radios |
| `dmi` | `evc_dmi` | ETCS display; files from `screens/etcs/` |
| `evc` | `evc_sim`, `evc_logging` | ETCS logic, no UI; Open Rails ETCS interface (`orts_start`) |

### `pyscreen` protocol

Each message is `u32 type` + body; offsets are relative to the body (byte 4).

- **type 1, schema** (8192 B, once after join): 4 u32 offsets of name tables
  (bool, int, double, string); each table lists offsets of NUL-terminated
  names plus one end marker. E186: 173 bool, 51 int, 142 double, 3 string
  (`shp`, `battery`, `seconds`, `radio_channel`, `velocity`, `voltage`,
  `eimp_pn1_bp`, `screenmode`, ...).
- **type 2, snapshot** (2048 B, ~85 Hz): 4 u32 offsets of value sections in
  schema order: bool u8, int i32, double f64, string offsets.
- **type 3** (256 B, once after the schema): all zero so far.

### Host ABI (`simrail_base_v1`, `simrail_ui_v1`)

Exports: `memory`, `_initialize()`, `init()`, `alloc_mem(n)`, `free_mem(p)`,
`__indirect_function_table`. Call `_initialize()` then `init()`.

Callbacks are one-shot futures: `(fn, cancel_fn, fulfiller)` where `fn` and
`cancel_fn` are function-table indices and `fulfiller` is passed back as the
first argument. Modules re-register after each call.

| Import | Signature | Meaning |
|---|---|---|
| `debug_print` | `(ptr, len)` | log string |
| `get_timer` | `() -> i64` | milliseconds |
| `read_file` | `(path_ptr, path_len, out_len) -> ptr` | host `alloc_mem`s a copy of the file, writes its length at `out_len` and returns the pointer, or 0 if missing. The guest frees it |
| `write_file` | `(path_ptr, path_len, data_ptr, data_len) -> i32` | accepted in-game, but nothing reaches disk |
| `delay` | `(ms, fn, cancel, fulfiller)` | timer callback; `traxx_renderer` never calls it during a replay |
| `on_quit_request` / `on_quit` | `(fn, cancel, fulfiller)` | |
| `open_socket` | `(name_ptr, name_len, tag) -> handle` | `tag` is a big-endian 4-char client id: `DIS_` (pyscreen), `PNL_` (io), `DMI_` (evc_dmi), `EVC_` (evc_*) |
| `socket_receive` | `(sock, fn, cancel, fulfiller)` | `fn(fulfiller, kind, peer_lo, peer_hi, data, len)`: kind 1 = join, 2 = leave, 3 = message. The guest copies `data` |
| `socket_send_to` / `socket_broadcast_tid` | `(sock, tid, data, len)` | |
| `socket_broadcast` | `(sock, data, len)` | |
| `texture_create` | `(w, h, rgba_ptr) -> id` | RGBA8 upload; copy the pixels, the guest frees them |
| `texture_destroy` | `(id)` | |
| `present` | `(ImDrawData*)` | wasm32 ImGui layout, see `src/imgui_draw.mjs`. One texture (the atlas) for everything. Bitmap quads from `draw_image` carry **negated UVs** (`uv = -atlas_uv`); fonts and solid fills use normal UVs. Sample at `abs(uv)` with straight (not premultiplied) alpha; the atlas id changes on every rebuild. Not called on a frame where a rebuilt atlas is swapped in and uploaded |
| `on_present_request` | `(fn, cancel, fulfiller)` | per-frame callback |
| `on_input_event` | `(fn, cancel, fulfiller)` | `fn(fulfiller, u32 type, f32 x, f32 y)` |
| `set_volume` / `set_brightness` | `(f32)` | brightness follows `screen_brightness` |
| `sound_create` / `source_create` / `*_destroy` | | untested |

## Next steps

1. Live feed: a relay that follows `memtap` and serves the same tap-record
   stream (`writeTapStream` in `server/capture-stream.mjs` takes any async
   iterable of record batches), plus a reconnecting feed in `web/feed.mjs`.
2. Converge with the evc+dmi co-hosting branch: a shared in-process bus that
   owns peer ids and routes `onSend` (which now says `to`/`broadcast_tid`/
   `broadcast`) into the other guest's `sockets.deliver`; capture `evc_dmi` traffic.
3. Tablet: test on a real tablet, add fullscreen/wake lock, and pick regions per device.
   The atlas is 1141x7336; on GPUs with MAX_TEXTURE_SIZE < 8192 the renderer
   halves it (test with `maxtex=4096`), which softens text and washes out solid
   fills (they sample a single white texel); splitting the atlas would fix that.
   A lost WebGL context reloads the page once it is restored.
4. Tablet input: buttons go through the game's input system
   (`physics_input_traxx_e186/display1_F1`...), not the bus, so the tablet
   needs a way to trigger them, for example via SimRailConnect's commands.
5. Screen picker start page: list the screens available for the current
   train, ideally each with a live or recent preview thumbnail, and let the
   user pick one. Screens come from the module(s) the train uses and their
   regions on the sheet (today the E186 has `main`, `speedo` and `radio`), so
   region tables are needed per train/module. The current train will come
   from the live feed later.
6. Multi-screen with swipe: let the user select several screens and swipe
   between them on the tablet. The swipe is handled locally for navigation
   and must not be forwarded to SimRail as touch input; only deliberate taps
   on a screen count as input, once tablet input exists.

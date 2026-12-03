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
- **ETCS runs offline with no sim**: `src/cohost.mjs` hosts `evc.wasm` and
  `dmi.wasm` on one in-process bus and clock. With one sim statement
  (`serie=SimRail/E186`) and scripted taps, the real EVC drives the DMI
  through Driver ID, Level, Main menu, Train data (2 pages), Validate train
  data, Train running number and Start, ending in SB with the SR mode
  acknowledgement pending. Feeding `speed=40` moves the speedometer.
- **The `evc_dmi` and `evc_sim` protocols are decoded** (text, see below).
- Fixed: the host freed socket message buffers after the callback, but the
  guest frees them itself (`callback_fulfill_socket_receive` ends with
  `free(data)`). The double free corrupted the guest heap; the DMI crashed in
  `dlmalloc` during `parseData` after ~50 messages. `traxx_renderer` replays
  were silently affected the same way.
- Open: tapping the flashing SR acknowledgement symbol (or `ackButton=1` from
  the sim) doesn't acknowledge yet; `wall_clock_time` format unknown.

## Layout

| Path | What |
|---|---|
| `src/host/guest.mjs` | `Guest` (instance wrapper: memory helpers, `call`, `start`) and `Future` (one-shot guest callback) |
| `src/host/base_abi.mjs` | `simrail_base_v1`: files, `delay`, sockets, quit. Injected `files`, `clock`, `bus`; bus events queue per socket and reach the guest only in `pump()` |
| `src/host/ui_abi.mjs` | `simrail_ui_v1`: injected `TextureStore` and presenter; `frame()` and `input()` resolve the guest's pending futures |
| `src/host/bus.mjs` | In-process bus: channels, join/leave/message, peer `{tag, index}`, `send_to` by index, `broadcast_tid` by tag, traffic observers |
| `src/host/timers.mjs` | `ManualClock` (advance/set, fires due timers in order) and `RealClock` (setTimeout) |
| `src/host/loop.mjs` | `step()` / `pumpAll()`: one host tick for screens sharing a clock |
| `src/host/screen.mjs` | `loadScreen()`: wires a guest to the base ABI, and the UI ABI only if UI deps are given (evc needs none) |
| `src/replay.mjs` | Replays tap capture streams into a screen's sockets on a manual clock |
| `src/ring.mjs` | Reads instrumented ring blocks out of guest memory |
| `src/node/files.mjs`, `src/node/png_out.mjs` | Node adapters: per-module file roots (`etcs/` for dmi/evc, `res/` otherwise), PNG output |
| `src/probe.mjs` | CLI for one module: logs host calls, frames on a manual clock (delay timers fire), simulates, replays captures, renders PNGs |
| `src/cohost.mjs` | CLI that runs `evc.wasm` + `dmi.wasm` on one bus, logs `evc_dmi` traffic, optional scripted sim peer and DMI input, renders DMI PNGs |
| `src/tapfile.mjs` | Parser for tap capture streams |
| `src/pyscreen.mjs` | Decoder for the `pyscreen` schema and snapshots |
| `src/imgui_draw.mjs` | Reads `ImDrawData` out of module memory |
| `src/raster.mjs`, `src/png.mjs` | Software rasterizer and PNG encoder for draw data |
| `tools/instrument.mjs` | Builds an **instrumented** module: original behaviour plus ring-buffer capture of all bus traffic |
| `tools/memtap.ps1`, `tools/MemTap.cs` | Follows instrumented rings in the running game and writes `captures/<session>/` |
| `tools/swap-module.ps1` | Swaps a game screen module for a build (keeps `.wasm.orig`), or restores it |
| `tools/read_tap.mjs` | Lists or summarises capture records (`--summary`) |
| `tools/decode_pyscreen.mjs` | Decodes `pyscreen` captures into named fields (`--schema`, `--last`, `--changes`, `--field a,b`) |
| `tools/decode_text.mjs` | Prints text-protocol captures (`evc_dmi`, `evc_sim`) per capture block, optional regex |
| `tools/dmi_taps.mjs` | Turns a key string into DMI taps for `cohost.mjs` `INPUT` |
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

`probe.mjs` runs on a manual clock: each of `FRAMES` frames advances it by
`FRAME_MS` (default 50), firing due `delay` timers, then requests a frame.
`PNG_EVERY=n` also writes `<PNG>-<frame>.png`. For a session with several
capture blocks, pick one with `REPLAY_BLOCK=<addr>`.

## Running the ETCS pair (evc + dmi)

```powershell
$env:SIM = "200:serie=SimRail/E186"        # scripted sim peer on evc_sim
$env:INPUT = node tools/dmi_taps.mjs 4000 400 "12E....1E....3....1E200E100E160E1E-E1EY....+E......1234E....1"
$env:SECONDS = 42; $env:OUT = "build/cohost"  # PNG_EVERY_MS (1000), PNG_SCALE (1), LOG_ALL=1, VERBOSE=1
node src/cohost.mjs                         # DMI frames build/cohost/dmi-<ms>.png, bus log traffic.tsv
```

The key string above enters Driver ID 12, Level 1, Train data (PASS 1, 200 m,
100 %, 160 km/h, A, not airtight, G1), validates it, TRN 1234 and presses
Start. Without `SIM` the DMI shows "Train serie not selected!"; without evc it
shows "EVC not connected!". `EVC_WASM`/`DMI_WASM` swap in other builds and
`RING=1` dumps instrumented capture rings (offline test of the capture path).

## Capturing `evc_dmi` / `evc_sim` in-game (not done yet)

Tested offline (instrumented builds work in `cohost.mjs` with `RING=1`, and
`probe.mjs` replays the DMI ring into `dmi.wasm`):

```powershell
node tools/instrument.mjs "$screens\dmi.wasm" build\dmi.instrumented.wasm
node tools/instrument.mjs "$screens\evc.wasm" build\evc.instrumented.wasm
.\tools\swap-module.ps1 -Module dmi -Tap build\dmi.instrumented.wasm
.\tools\swap-module.ps1 -Module evc -Tap build\evc.instrumented.wasm
# single player, ETCS cab (e.g. E186 or ED250), start ETCS and enter data, then drive:
.\tools\memtap.ps1 -Seconds 90
.\tools\swap-module.ps1 -Module dmi -Restore
.\tools\swap-module.ps1 -Module evc -Restore
node tools/decode_text.mjs captures\<session>            # both blocks; add a regex to filter
```

The DMI ring (~10 KB/s) covers ~100 s; the evc ring sees more (sim and DMI
traffic) and wraps sooner, but its prologue keeps the start-up. The evc
capture shows what the game's sim peer sends on `evc_sim` (who joins, with
which tag, and the variables: `serie`, `speed`, `wall_clock_time`, ...).
Known instrument limitation: its fulfiller-to-socket map has 16 hash slots, so
in evc (4 sockets) a few records show socket 255; peer and data are intact.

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
| `dmi` | `evc_dmi` (`DMI_`) | ETCS display; files from `screens/etcs/` |
| `evc` | `evc_sim` (`SRV_` and `EVC_`), `evc_logging`, `evc_dmi` (`EVC_`) | ETCS logic, no UI imports; files from `screens/etcs/` |

`evc` and `dmi` are builds of the open-source cesarBLG "ETCS" EVC/DMI with its
ORserver text bus (function names `ORserver::Server`, `ParameterManager`,
`parseData`, `write_command`). Nothing of it is copied here.

### `evc_sim` protocol (ORserver)

- One statement per bus message, plain text, no newline.
- Because `etcs/orts_server.conf` is `1`, `evc` hosts the parameter server
  itself on an `SRV_` socket (`orts_start`). Its own ETCS logic is a client
  (`EVC_` socket, opened in `evc_sim` ~50 ms later). Any peer that joins is a client; no
  handshake. On join the server sends the client `register(<name>)` for
  every parameter other clients asked for.
- Statements: `register(x)` (subscribe; wildcards like `etcs::button::*`),
  `unregister(x)`, `get(x)`, `x=value` (retained; forwarded to every client
  registered for `x`, sender included, unchanged values skipped),
  `noretain(x=value)` (forwarded, not retained).
- The EVC subscribes to `serie, speed, distance, acceleration, wall_clock_time,
  simulator_time, ackButton, etcs::button::*, master_key, controller::direction,
  train_orientation, language, imperial, etcs::telegram, stm::command, ...` and
  publishes `language=`, `etcs::button::ack::light=`, mirrors every DMI command
  as `noretain(etcs::dmi::command=<cmd>)` and STM traffic as
  `noretain(stm::command_etcs=<base64>)`.
- Minimum for the DMI to start: `serie=SimRail/E186` (a key of
  `etcs/config.json`). `speed` is km/h.

### `evc_dmi` protocol

One command per message, `name(arg)` (the DMI splits at the first `(` and the
last `)`). The DMI only accepts a peer that joined with tag `EVC_`, resets on
that join, and the EVC re-sends its persistent commands to each DMI on join.

- **EVC to DMI** (broadcast_tid `DMI_`, persistent ones send_to on join):
  `json({...})` every 100 ms with `ActiveWindow` (`active`: `menu_main`,
  `driver_window`, `default`, ...; `enabled`, `hour_glass`, `WindowDefinition`
  with `WindowTitle`, `WindowType`, `Inputs`, `DataInputResult`) and `Status`
  (`CurrentMode` (8 = SB), `CurrentLevel`, `SpeedMpS`, `AllowedSpeedMpS`,
  `TargetSpeedMpS`, `TargetDistanceM`, `SpeedTargets`, `GradientProfile`,
  `TextMessages`, `WallClockTime`, `AllowedAck`, ...); `setVset(f)`,
  `language(code)`, `setSerie(serie)`, `imperial(0|1)`, `ackButton(n)`,
  `setMessage(id,...)`, `setRevokeMessage(id)`, `playSinfo()`,
  `stmData(base64)`, `keyF<n>(bool)` / `keyH<n>(bool)`.
- **DMI to EVC** (broadcast_tid `EVC_`): `json({"DriverSelection": ...})`
  with `ValidateDataEntry` + `DataInputResult`, `ValidateEntryField` +
  `{Label, Value}`, `ModeAcknowledge`, `MessageAcknowledge` + `MessageId`, ...;
  `TrainData()`, `navButton(main|override|spec|settings|dataview)`,
  `ackButtonLight(n)`, `stmData(base64)`.

Example from a run: `json({"DataInputResult":{"":"12"},"DriverSelection":"ValidateDataEntry","SkipOperationalCheck":false,"WindowTitle":"Driver ID"})`.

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
| `delay` | `(ms, fn, cancel, fulfiller)` | one-shot timer. `dmi` re-arms a 250 ms timer (fulfiller trampoline 483), `evc` 100/500 ms ticks; `traxx_renderer` doesn't use it |
| `on_quit_request` / `on_quit` | `(fn, cancel, fulfiller)` | futures the host holds; `on_quit` is registered on the first frame |
| `quit` | `()` | guest asks to stop |
| `open_socket` | `(name_ptr, name_len, tag) -> handle` | `tag` is a big-endian 4-char client id: `DIS_` (pyscreen), `PNL_` (io), `DMI_`, `EVC_`, `SRV_` (evc's ORserver) |
| `socket_close` | `(sock)` | |
| `socket_receive` | `(sock, fn, cancel, fulfiller)` | `fn(fulfiller, kind, peer_lo, peer_hi, data, len)`: kind 1 = join, 2 = leave, 3 = message. **peer_lo = peer tag, peer_hi = peer index** (`JoinNotification {u32 tag; u32 index}`; the cab capture's `0x1_5352435F` is `SRC_` #1). For messages the host `alloc_mem`s `data` and **the guest frees it** (don't free it again). Joins/leaves: `(0, 0)` |
| `socket_send_to` | `(sock, index, data, len)` | to the peer with that index (from its join) |
| `socket_broadcast_tid` | `(sock, tag, data, len)` | to every peer that joined with that tag |
| `socket_broadcast` | `(sock, data, len)` | to every other peer on the channel |
| `texture_create` | `(w, h, rgba_ptr) -> id` | RGBA8 upload; copy the pixels, the guest frees them |
| `texture_destroy` | `(id)` | |
| `present` | `(ImDrawData*)` | wasm32 ImGui layout, see `src/imgui_draw.mjs`. One texture (the atlas) for everything. Bitmap quads from `draw_image` carry **negated UVs** (`uv = -atlas_uv`); fonts and solid fills use normal UVs. Sample at `abs(uv)` with straight (not premultiplied) alpha; the atlas id changes on every rebuild. Not called on a frame where a rebuilt atlas is swapped in and uploaded |
| `on_present_request` | `(fn, cancel, fulfiller)` | per-frame callback |
| `on_input_event` | `(fn, cancel, fulfiller)` | `fn(fulfiller, u32 type, f32 x, f32 y)`: type 0 = press, 2 = move, 1 = release; x, y **normalized, y up** (the DMI maps to 640x480 with `y = (1 - y) * 480`) |
| `set_volume` / `set_brightness` | `(f32)` | brightness follows `screen_brightness` |
| `sound_create` / `source_create` | `(i32, i32) -> i32` | accepted, not played; `dmi` creates four sounds |
| `sound_destroy` / `source_destroy` | `(i32)` / `(i32, i32)` | |

### Host design

The core (`src/host/*`, `replay.mjs`, `ring.mjs`, `tapfile.mjs`,
`imgui_draw.mjs`, `raster.mjs`) uses no Node or DOM APIs so a browser host can
reuse it; Node specifics live in `src/node/` and the CLIs. A host tick is
`step(clock, screens, ms)` (`src/host/loop.mjs`): advance the clock (timers
fire), `pump()` bus traffic until quiet, request frames. Bus events are queued
per socket and only delivered from the host loop, never from inside another
guest's import, so guests aren't re-entered. `files.read` is synchronous (the
import is), so a browser host must preload files.

## Next steps

1. In-game capture of `evc_sim` + `evc_dmi` (steps above) to learn what the
   game's sim peer sends (tag, variables, `wall_clock_time` format), and to
   check the DMI touch/soft-key path in the cab.
2. Live ETCS on a tablet: either mirror the in-game DMI by feeding captured
   `evc_dmi` traffic to a local `dmi.wasm` (display only), or relay `evc_sim`
   variables to a local `evc` + `dmi` pair (then the tablet's EVC is separate
   from the game's, so it only works as a display if fed the game's DMI traffic).
3. SR acknowledgement: find why tapping the flashing mode symbol doesn't send
   `ModeAcknowledge` (hit area, hold time, or it needs the ack button path).
4. Port the host to the browser: a WebGL renderer for the draw lists (sample
   bitmap quads at `abs(uv)`) and a WebSocket relay fed by `memtap`.
5. Tablet input for the cab screens: buttons go through the game's input system
   (`physics_input_traxx_e186/display1_F1`...), not the bus.

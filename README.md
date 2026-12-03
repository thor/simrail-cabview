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
  `dmi.wasm` on one in-process bus and clock. With a few sim statements
  (`serie=SimRail/36WEd`, `wall_clock_time`, `ackButton`, `speed`) and touch
  taps, the real EVC and DMI go through the whole start-of-mission flow and
  reach **SR** (Level 1) or **SN** (SHP), the same way as in the game.
  Level 2 / FS needs an RBC and balise telegrams from the sim; see below.
- **The `evc_dmi` and `evc_sim` protocols are decoded** (text, see below), and
  checked against a real in-game capture (36WEd, ETCS set up on the touch
  screen and driven into Level 2 / FS).
- **In-game DMI mirroring works offline**: `src/mirror.mjs` replays a captured
  DMI block into a fresh `dmi.wasm` on the recorded timeline and renders what
  the in-game DMI showed (Driver ID window, FS with planning area, ...).
- Fixed: the SR acknowledgement "didn't work" because SR is a **delay-type**
  acknowledgement: the press (touch or ack button) must be held for at least 2 s.
  SN and level acknowledgements are not delay type.
- Fixed: the host freed socket message buffers after the callback, but the
  guest frees them itself (`callback_fulfill_socket_receive` ends with
  `free(data)`). The double free corrupted the guest heap; the DMI crashed in
  `dlmalloc` during `parseData` after ~50 messages. `traxx_renderer` replays
  were silently affected the same way.
- Open: what the game's sim peer sends on `evc_sim` and how its RBC connects
  (the evc ring was missing from the first capture; `memtap.ps1` now rescans).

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
| `src/replay.mjs` | Replays tap capture streams into a screen's sockets: all at once (`replay`), or on the recorded timeline alongside the host's frame loop (`TimedReplay`) |
| `src/mirror.mjs` | CLI: replays one capture block into a fresh module (default `dmi.wasm`) on its recorded timeline and renders PNGs at chosen recorded times |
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
| `tools/decode_text.mjs` | Prints text-protocol captures (`evc_dmi`, `evc_sim`) per capture block, optional regex; `--changes` prints only changed fields of the EVC state json; also reads a cohost `traffic.tsv` (as the DMI saw it) |
| `tools/dmi_taps.mjs` | Turns a key string into DMI taps for `cohost.mjs` `INPUT` (soft-key layout, or `--touch` for touch series like 36WEd; `!` holds a key 2.5 s) |
| `tools/ring_host.mjs` | Offline stand-in for the game to test `memtap.ps1`: hosts instrumented dmi + evc in real time, evc starting late |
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

The in-game flow on a touch DMI (36WEd), ending in **SR** (Level 1):

```powershell
$env:SIM = "200:serie=SimRail/36WEd|28000:speed=25"   # scripted sim peer on evc_sim
$env:CLOCK = "9:42:18"                                # wall_clock_time=h:m:s every second
$env:INPUT = node tools/dmi_taps.mjs --touch 4000 400 "12E..1E...T..59a.167b.160c.Y...V....1E...S.........A!......"
$env:SECONDS = 32; $env:OUT = "build/cohost"          # PNG_EVERY_MS (1000), PNG_SCALE (1), LOG_ALL=1, VERBOSE=1
node src/cohost.mjs     # DMI frames <OUT>/dmi-<ms>.png, bus log traffic.tsv, readable traffic.txt
node tools/decode_text.mjs build/cohost/traffic.tsv --changes   # what changed, as the DMI saw it
```

The key string enters Driver ID 12, Level 1, Train data (59 m, 167 %,
160 km/h; the other fields are `ConstTrainDataValues` for this serie),
validates it, TRN 1 and presses Start, then holds the flashing SR symbol in C1
for 2.5 s (`A!`). Result: `json({"DriverSelection":"ModeAcknowledge"})`,
`setMessage(4,12,SR confirmed,...)`, `CurrentMode=3`. For **SN** like in the
capture, select SHP (`5E` instead of `1E`) and acknowledge with the cab's ack
button: `SIM=...|24400:ackButton=1|24580:ackButton=0` (no hold needed for SN).
For SR with the ack button, hold it: `ackButton=1` then `ackButton=0` 2.5 s later.

E186 (`"SoftKeys": true`) uses the soft-key layout of `dmi_taps.mjs` (keys
F1..F10 under the screen), e.g. `"12E....1E....3....1E200E100E160E1E-E1EY....+E......1234E....1"`.
Without `serie` the DMI shows "Train serie not selected!"; without evc it
shows "EVC not connected!". `EVC_WASM`/`DMI_WASM` swap in other builds and
`RING=1` dumps instrumented capture rings (offline test of the capture path).

**Level 2 / FS is not reachable offline yet.** Selecting Level 2 makes the
EVC ask for RBC data (`EnterRBCdata()`), and FS needs track data. In the
game, a radio session came up after SN (`RadioStatus=2`), the trackside
announced a level transition to L2, and the EVC entered FS. Upstream, the EVC
reaches its RBC on a separate bus channel (`rbc_<phone>`, peer tag `RBC_`,
binary Euroradio messages; `EVC/Euroradio/radio_connection.cpp:76-139`) and
gets balises from the sim as `etcs::telegram=<bit string>`
(`EVC/OR_interface/interface.cpp:143-156`) located by `distance`. The next
capture (with the evc ring) shows what SimRail sends on both.

## Mirroring a captured DMI

```powershell
$env:BLOCK = "1ac"                       # capture block (DMI instance)
$env:AT = "6260000,6379300,6459300,6470000"   # recorded times (decode_text.mjs's first column)
node src/mirror.mjs captures\<session>   # -> build/mirror/dmi-<t>.png; EVERY_MS, FROM, TO, OUT, PNG_SCALE
```

All DMI state (windows, values, messages, mode, speed) comes from the EVC,
so replaying the EVC-to-DMI traffic into a local `dmi.wasm` reproduces the
in-game screen exactly (both DMI blocks of the capture render byte-identical
PNGs). This is how a tablet can mirror the cab's DMI: feed it the game's
`evc_dmi` traffic. Only local typing (keys pressed before the field is sent)
isn't visible.

## Capturing `evc_dmi` / `evc_sim` in-game

The first capture (session `20261203-043012`, 36WEd) has two DMI blocks but
no evc block: `memtap.ps1` stopped scanning once it found its first blocks.
It now rescans every `-RescanSeconds` (10) and saves each block's prologue
again at the end. Tested offline: `tools/ring_host.mjs` starts the evc 8 s
after the dmi in a Node process, and `memtap.ps1 -ProcessId <its pid>
-RescanSeconds 3` found the late evc block (pass the pid that ring_host prints:
`node` may be a shim). Instrumented builds also record `open_socket` (kind 8:
own tag and channel name), so a capture maps socket handles to channels
(e.g. an RBC channel), and the fulfiller-to-socket map has one slot per socket
(older builds put a few evc records on socket 255).

Steps for the next capture (evc ring included):

```powershell
# rebuild both from the originals (.wasm, or .wasm.orig while a build is swapped in)
node tools/instrument.mjs "$screens\dmi.wasm" build\dmi.instrumented.wasm
node tools/instrument.mjs "$screens\evc.wasm" build\evc.instrumented.wasm
.\tools\swap-module.ps1 -Module dmi -Tap build\dmi.instrumented.wasm
.\tools\swap-module.ps1 -Module evc -Tap build\evc.instrumented.wasm
# single player, 36WEd (or another ETCS cab). Start memtap BEFORE switching ETCS on,
# and keep it running the whole time (it picks up the evc block when it appears):
.\tools\memtap.ps1 -Seconds 600 -RescanSeconds 5
# in the cab: Driver ID, Level 1 (or SHP), Train data, TRN, Start, acknowledge
# (once with the cab's ack button, once by holding the C1 symbol on the screen),
# drive until the RBC session / level transition / FS, then stop memtap (Ctrl+C or timeout)
.\tools\swap-module.ps1 -Module dmi -Restore
.\tools\swap-module.ps1 -Module evc -Restore
node tools/decode_text.mjs captures\<session> open            # which block is evc: its channels
node tools/decode_text.mjs captures\<session> --block <evc addr> "^(?!json|setVset)"   # evc_sim statements
```

What to look for in the evc block: the sim peer's tag and index on `evc_sim`
(sock 1/2 joins), every `name=value` it sends (`speed`, `distance`,
`wall_clock_time`, `simulator_time`, `ackButton`, `master_key`,
`etcs::telegram`, ...), any extra channel the evc opens (RBC), and the evc's
outgoing `etcs::*` statements. The DMI ring (~20 KB/s with the 100 ms state
json) covers ~50 s between memtap polls but memtap drains it continuously; the
evc ring sees more traffic and wraps sooner, but memtap drains it too.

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
- Minimum for the DMI to start: `serie=SimRail/36WEd` (a key of
  `etcs/config.json`: F160, E186, ED250, E6ACTad, EN57AL, 36WEd, 37WEa).
  `speed` is km/h. `wall_clock_time=H:M:S` (upstream
  `EVC/OR_interface/interface.cpp:79-88`; a bare number sets hour, minute and
  second to that number) feeds `Status.WallClockTime` and the time stamps of
  `setMessage`; without it they are 0:00. `ackButton=1`/`0` is the cab's
  acknowledge button (forwarded to the DMI as `ackButton(n)`).
- Per-serie options in `etcs/config.json` change the flow: 36WEd is a touch
  DMI (`MessageWhen*` options make the EVC post "Driver ID entered" etc.,
  `ConstTrainDataValues` leave only Length / Brake percentage / Max speed to
  enter, `AvailableNTC: [26]` = SHP); E186 has `"SoftKeys": true` (buttons
  around the screen) and the full 7-field train data window.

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

Details, confirmed by the in-game capture (upstream references are to
github.com/cesarBLG/ETCS, MPL-2.0; SimRail's build matches them where checked):

- **State json** (EVC to DMI, every 100 ms): `Status.CurrentMode` uses the
  upstream `Mode` enum: 0 FS, 1 LS, 2 OS, 3 SR, 4 SH, 5 UN, 6 PS, 7 SL, 8 SB,
  9 TR, 10 PT, 11 SF, 12 IS, 13 NP, 14 NL, 15 SN, 16 RV. `CurrentLevel`: 0-3 =
  levels 0-3, 4 = NTC (with `CurrentNTC`, 26 = SHP), 5 = unknown.
  `ModeAcknowledgement` is the mode waiting for acknowledgement (or null),
  `LevelTransition` `{Level, Acknowledge}` a level transition announcement
  (acknowledgeable when `Acknowledge` is true), `AllowedAck` is true while
  anything is acknowledgeable, `RadioStatus` 2 = RBC session up, `TextMessages`
  mirrors `setMessage`/`setRevokeMessage`. Speeds are m/s.
- **Windows** (`ActiveWindow.active`): `driver_window`, `level_window`
  (`Keys` e.g. `["Level 1","Level 2","","","SHP"]`), `menu_main` (`enabled`
  per button: Start, Driver ID, Train Data, Level, Train Running Number,
  Shunting, Non Leading, Maintain Shunting, Radio Data, Exit), `train_data_window`,
  `train_data_validation_window`, `trn_window`, `menu_radio`, `menu_settings`,
  `brightness_window`, `system_version_window`, `default` (main screen).
- **DMI to EVC** (broadcast_tid `EVC_`): button commands `TrainData()`,
  `Level()`, `DriverID()`, `RadioData()`, `Start()`, `EnterRBCdata()`,
  `Brightness()`, `SystemVersion()`, `navButton(settings|main|...)`; and json
  `DriverSelection` values `ValidateDataEntry` (with `DataInputResult`,
  `WindowTitle`, `SkipOperationalCheck`; validation adds `"Validated":true`),
  `ValidateEntryField` (one field of a multi-field window; the EVC answers with
  `json({"ValidateEntryField":{..., "TechnicalRange":true, "OperationalRange":true, ...}})`),
  `CloseWindow`, `ModeAcknowledge`, `LevelAcknowledge` (also upstream:
  `MessageAcknowledge`, `TrackAheadFree`, ...).
- **`setMessage(id,len,text,hour,minute,firstGroup,ack,reason)`**: `len` is
  the text length (the text may contain commas), `firstGroup`/`ack` booleans,
  `reason` 0 so far (upstream `EVC/DMI/text_messages.cpp:41`).
  `setRevokeMessage(id)` removes it (36WEd's informational messages go after
  ~50-60 s).
- **`ackButtonLight(n)`** (DMI to EVC): the cab's ack button lamp: 0 off,
  1/2 alternate every 500 ms (flashing) while `AllowedAck`. Sent from the DMI's
  frame loop (`updateAcks`, upstream `DMI/state/acks.cpp:182-188`).
- **`ackButton(n)`** (EVC to DMI): the cab's ack button, from the sim's
  `ackButton`. The DMI turns it into a press (1) and release (0) of the
  component waiting for acknowledgement (C1 for mode/level), so it follows the
  same rules as a touch.
- **Acknowledgement timing**: a press is validated on release. The SR mode
  symbol (MO_10) is a *delay-type* component: the press must be held >= 2000 ms
  (the symbol's frame flashes while held), otherwise the release does nothing
  (upstream `DMI/state/acks.cpp:77`, `DMI/window/window.cpp:36-49`; same
  2000 ms constant in SimRail's `window::event`). SN and level acknowledgements
  are not delay type. No move events are needed while holding: the DMI
  re-dispatches the last press every frame.

### In-game ETCS session (capture `20261203-043012`, 36WEd)

Two DMI blocks (`1aa6ca25e60`, `1ac6ca25e60`), both `dmi.wasm` instances
on `evc_dmi`; the EVC is `EVC_#5`. Peer indices are unique per bus: block
`1aa` sees `DMI_#1`, `EVC_#5`, then `DMI_#7` joining, so it is #6; block
`1ac` sees `DMI_#1`, `EVC_#5`, `DMI_#6`, so it is #7, the one the driver used.
`DMI_#1` joined before the EVC and never sends; it's not one of the two
instrumented modules, most likely the game itself listening (e.g. for
`playSinfo()` sounds). Timeline (`node tools/decode_text.mjs <dir> --changes --block 1ac`, game ms):

| ms | direction | traffic |
|---|---|---|
| 6222402 | EVC→DMI | on join: `imperial(0)`, `language(en)`, `setSerie(SimRail/36WEd)`; state `driver_window`, `CurrentMode=8` (SB), `CurrentLevel=5` |
| 6274327 | DMI→EVC | `ValidateDataEntry` Driver ID `"0000"` → `setMessage(0,17,Driver ID entered,9,43,...)`, `level_window` |
| 6276338 | DMI→EVC | `ValidateDataEntry` Level `"SHP"` → `CurrentLevel=4`, `CurrentNTC=26`, "Level selected", `menu_main` |
| 6278171 | DMI→EVC | `TrainData()`; then `ValidateEntryField` Length 59, Brake percentage 167, `CloseWindow`, `TrainData()` again, Length 59, Brake 167, Max speed 160 (the EVC confirms each field) |
| 6325635 | DMI→EVC | `ValidateDataEntry` with all three → `train_data_validation_window`; `+ "Validated":true` → "Train data entered", `trn_window` |
| 6330004 | DMI→EVC | TRN `"1"` → "Train running number entered", `menu_main` with Start enabled |
| 6333856 | DMI→EVC | `RadioData()` / `CloseWindow`, `Level()` / `CloseWindow`, `DriverID()` + `"0000"` again, `RadioData()` / `CloseWindow` (browsing) |
| 6377976 | DMI→EVC | `Start()` → `ModeAcknowledgement=15` (SN), `default`, `AllowedAck=true`; DMI starts `ackButtonLight(2)`/`(1)` |
| 6380824 | EVC→DMI | `ackButton(1)`, 180 ms later `ackButton(0)` (cab ack button) → DMI sends `ModeAcknowledge` in the same ms; "SN confirmed", `CurrentMode=15`, `ackButtonLight(0)` |
| 6424294 | EVC→DMI | `RadioStatus=2` (RBC session up) |
| 6455525 | EVC→DMI | `LevelTransition {Level:2}`, at 6458634 acknowledgeable (`AllowedAck`); DMI flashes the lamp |
| 6459652 | DMI→EVC | `LevelAcknowledge` (touch on C1; no `ackButton`) → "Level 2 confirmed" |
| 6463657 | EVC→DMI | "Entering FS": `CurrentLevel=2`, `CurrentMode=0` (FS), speed targets, gradient profile, planning track conditions |
| 6472456 | DMI→EVC | `navButton(settings)`, `Brightness()`, Brightness 70 (four times), `CloseWindow`, `SystemVersion()` (version 2.1) |

**The passive DMI (#6)** receives exactly the same EVC traffic (the EVC
broadcasts to tag `DMI_`) but sends nothing, not even `ackButtonLight`. The
DMI only processes input and runs `updateAcks()` (which sends the lamp state)
from its frame loop (`present_request`); the game presumably doesn't request
frames from the screen of the unoccupied cab, so that instance parses the
state but never writes. Mirrored offline, both blocks render identical PNGs.

**Compared with cohost**: same message shapes and order. Differences come
from the inputs: cohost's sim must send `wall_clock_time` (otherwise times are
0:00) and holds SR acknowledgements for 2 s; with SHP selected it reproduces the
capture's SN sequence exactly (`ackButton(1)`, `ackButton(0)`,
`ModeAcknowledge`, "SN confirmed", `CurrentMode=15`). It lacks the RBC and
trackside, so no `RadioStatus=2`, level transition or FS.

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

1. In-game capture with the evc ring (steps above) to learn what the game's
   sim peer sends on `evc_sim` and how the RBC is connected; then script it in
   cohost to reach Level 2 / FS offline.
2. Live ETCS on a tablet: mirror the in-game DMI (`src/mirror.mjs` shows it
   works from captured traffic) with live `evc_dmi` traffic from memtap. Touch
   on the tablet would need the DMI's outgoing commands injected into the
   game's bus, which memtap (read-only) can't do.
3. Port the host to the browser: a WebGL renderer for the draw lists (sample
   bitmap quads at `abs(uv)`) and a WebSocket relay fed by `memtap`.
4. Tablet input for the cab screens: buttons go through the game's input system
   (`physics_input_traxx_e186/display1_F1`...), not the bus.

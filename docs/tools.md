# Tools

Every CLI in the repo, with arguments and environment variables. Run from the
repo root. PowerShell env vars persist in the shell session, so clear them
(`Remove-Item Env:REPLAY`) between unrelated runs.

Common: `SIMRAIL_SCREENS` overrides the game's `screens/` directory (default
`E:\SteamLibrary\steamapps\common\SimRail\SimRail_Data\StreamingAssets\screens`).
Module files are read from `res/` (cab screens) or `etcs/` first (dmi, evc);
the game install is never written to. `npm install` provides `wabt` for the
module-rewriting tools.

## mise tasks

Short wrappers over the tools below: `mise tasks` lists them, `mise run <task>
--help` shows each one's arguments. They are PowerShell file tasks in
`mise-tasks/` (a folder is a `:` namespace; `#MISE` / `#USAGE` headers hold
the description and arguments, read in the script as `$env:usage_<name>`).
`install` stays in `mise.toml`. A `<session>` is a name in the main checkout's
`captures\` (found from worktrees too, `tools/capture-path.ps1`) or a path.

| Task | What | Args |
|---|---|---|
| `install` | `npm ci` when `package*.json` changed | |
| `test` | `npm test` | |
| `serve` | `server/main.mjs`; with `--hook` the app instead (`cargo run -- serve --no-attach` in `native/cabview-app`) | `[--capture <session>] [--hook \| --live \| --live-from <session>] [--port 8080] [--lan] [--screens <dir>]` |
| `capture:check` | `read_tap --summary`, then `check_capture` (its exit code) | `<session> [--block <addr>]` |
| `decode:text` | `decode_text.mjs` | `<session or traffic.tsv> [regex] [--block] [--full] [--changes]` |
| `decode:pyscreen` | `decode_pyscreen.mjs` | `<session> [--block] [--field a,b] [--schema] [--last] [--changes]` |
| `decode:rbc` | `decode_rbc.mjs` | `<session> [--block] [--rbc \| --balise] [--brief] [--only <ids>]` |
| `probe` | `src/probe.mjs`, env vars as flags (quiet unless `--verbose`) | `<module path or name in screens> [--png build/probe.png] [--png-scale 0.5] [--frames 5] [--frame-ms 50] [--replay <session>] [--replay-n] [--replay-every] [--replay-from] [--replay-block] [--simulate]` |
| `cohost` | `src/cohost.mjs` | `[--seconds 20] [--out build/cohost] [--png-every-ms 1000] [--sim] [--input] [--drive] [--rbc] [--balise] [--clock] [--verbose]` |
| `mirror` | `src/mirror.mjs` | `<session> [module] [--block] [--at] [--every-ms] [--from] [--to] [--out build/mirror]` |
| `memtap:selftest` | `memtap_selftest.ps1` | `[--seconds 15] [--rate 4096] [--overrun-rate 65536]` |
| `hook:build` | `cargo build --release` and `--examples` in `native/runtime-proxy` | |
| `hook:test` | after `hook:build`: copies the game's runtime (the `_orig` one if the proxy is installed) and `wasmtime.dll` into `build/hook-harness` with the proxy, runs `harness.exe` there; reads the game install only | `[--plugins <dir>]` (env `SIMRAIL_PLUGINS`) |
| `hook:install` / `hook:restore` | `swap-runtime.ps1` / `-Restore` (**modifies the game install**; restore is safe to repeat) | `[--proxy <dll>] [--plugins <dir>]` |
| `hook:client` | `hook_client.mjs`, arguments unchanged | `[regex] [--port] [--raw <file>] [--cmd <command>]... [--once]` |
| `live`, `live:lan`, `live:restore` (alias `restore`) | `tools/live.ps1` (`-Lan`, `-Restore`); extra arguments go to it: `mise run live -- -Port 8081` | |

## Hosts (`src/`)

### `src/probe.mjs <module.wasm>`

Loads one module, logs every host call, runs frames on a manual clock (delay
timers fire), optionally simulates or replays a capture, renders PNGs.

| Env | Default | Meaning |
|---|---|---|
| `FRAMES`, `FRAME_MS` | 5, 50 | frames to run after init / replay, clock step per frame |
| `PNG`, `PNG_SCALE` | -, 0.5 | render the last frame; `PNG_EVERY=n` also writes `<PNG>-<frame>.png` |
| `DUMP_TEXTURES=1`, `UVSTATS=1` | | texture PNGs next to `PNG`; vertex uv/alpha statistics |
| `SIMULATE=1` | | fake join + message on every socket and one input event |
| `REPLAY=<session dir>` | | replay a capture block: `REPLAY_N` (200 messages), `REPLAY_EVERY` (frame every 10), `REPLAY_FROM` (ms; skips earlier pyscreen snapshots), `REPLAY_BLOCK` (address part; needed if the session has several blocks) |
| `RING=1`, `OUT_DIR` | build/files | save instrumented ring blocks; `write_file` output also goes to `OUT_DIR` |
| `RAW_DEBUG=1` | | `debug_print` carries two ints (`tools/patch_entry.mjs` probes) |
| `QUIET=1` | | don't log host calls |

Reference check: `REPLAY=captures\20261203-033154 REPLAY_N=3000
REPLAY_EVERY=10 REPLAY_FROM=40000 PNG_SCALE=1` on `traxx_renderer.wasm`
renders the full E186 sheet (main display, speedometer, radio).

### `src/cohost.mjs`

Runs `evc.wasm` + `dmi.wasm` on one bus and clock, logs `evc_dmi` traffic,
optional scripted sim peer and DMI input, renders DMI PNGs. Scripts:
[protocol-etcs.md](protocol-etcs.md#running-evc--dmi-offline-cohost).

| Env | Default | Meaning |
|---|---|---|
| `SECONDS`, `FRAME_MS` | 20, 50 | simulated run time and frame step |
| `OUT` | build/cohost | PNGs, `traffic.tsv` (hex), `traffic.txt` (readable, minus state json and `setVset`), `files/` |
| `PNG_EVERY_MS`, `PNG_SCALE` | 1000, 1 | `<OUT>/dmi-<ms>.png` cadence |
| `SIM="ms:statement\|..."` | | sim peer statements on `evc_sim`, sent from `SIM_TAG` (`SRC_`) to `SIM_TO` (`SRV_`) |
| `CLOCK=h:m:s` | | also send `wall_clock_time` once a second |
| `INPUT="ms:x:y[:hold];..."` | | DMI taps in pixels (640x480, y down), held 100 ms or `hold` ms |
| `DRIVE=ms:kmh` | | from `ms` on, `speed=kmh` and the odometer `distance=<m>` every 500 ms |
| `RBC=<phone>` | | scripted RBC (`src/rbc_peer.mjs`) that joins `rbc_<phone>` when the evc opens it |
| `BALISE=m` | | at odometer `m` (needs `DRIVE`), a linked two-balise group: session with the RBC on `RBC`'s phone, Level 2 in 60 m |
| `LOG_ALL=1`, `VERBOSE=1` | | log every channel; print module debug output |
| `EVC_WASM`, `DMI_WASM`, `RING=1` | | module overrides; dump instrumented capture rings to `<OUT>/ring/` |

### `src/evc_replay.mjs <session dir> [evc block]`

Replays a capture's evc inputs (sim statements on `evc_sim`, the driver's DMI
commands on `evc_dmi`, the RBC's messages on `rbc_<phone>` once it is opened)
into a fresh `evc.wasm` on the recorded clock, then prints the published
`etcs::level` / `etcs::mode` next to the capture's and compares the EVC's RBC
messages (sequence, per-type counts, identical bytes). Message order within a
few tens of ms depends on `FRAME_MS`; compare outcomes. See
[protocol-etcs.md](protocol-etcs.md#replaying-the-evc).

| Env | Default | |
|---|---|---|
| `FRAME_MS` | 10 | step |
| `UNTIL` | end of capture | game ms to stop at |
| `PNG_AT=t,t,...` | | also host `dmi.wasm` and save its frame at these game ms (`OUT/dmi-<t>.png`) |
| `OUT`, `PNG_SCALE`, `VERBOSE`, `EVC_WASM`, `DMI_WASM` | `build/evc_replay`, 1 | |

### `src/mirror.mjs <session dir> [module.wasm]`

Replays one capture block's received traffic into a fresh module (default
`dmi.wasm`) on the recorded timeline, with frames every `FRAME_MS`, and renders
PNGs at chosen recorded times.

| Env | Default | Meaning |
|---|---|---|
| `BLOCK` | | capture block (address part); required if the session has several |
| `AT=t,t,...` | | recorded times (ms, as `decode_text.mjs` prints them) to render |
| `EVERY_MS` | | also render every n ms of recorded time |
| `FROM`, `TO` | whole block | recorded time range (before `FROM` it runs in 1 s steps) |
| `OUT`, `PNG_SCALE`, `FRAME_MS`, `VERBOSE=1` | build/mirror, 1, 50 | |

## Browser view (`server/`, `web/`)

- `node server/main.mjs [--capture <session>] [--live <captures or session>] [--port 8080] [--lan] [--screens <dir>]`:
  the development server; see [browser-view.md](browser-view.md) for routes
  and URL parameters. Binds 127.0.0.1 unless `--lan`. Pages without a
  `feed` parameter use the live feed, unless only `--capture` is given
  (then the capture); with both, add `feed=capture` for the capture. A busy
  `--port`: the next 9, then any free port; the printed URL has the real
  one. The live feed from the hook is the app's (next).
- `simrail-cabview serve [--lan] [--inject] [--port 8080] [--no-attach] [--hook host:port] [--game <folder>]`
  (in a checkout: `cargo run -- serve ...` in `native/cabview-app`; pipe it,
  `| Out-Host`, to keep PowerShell waiting): the app without its window
  ([release.md](release.md#the-command-line)): serves the pages (embedded)
  and the game's modules (from `SIMRAIL_SCREENS`, else `--game`,
  `SIMRAIL_DIR` or the Steam libraries; with `SIMRAIL_SCREENS` and
  `--no-attach` it runs without an install), relays the hook (retrying until
  it is up; without `--hook` the port the DLL published, else
  `SIMRAIL_HOOK_PORT`, 8765, which is also the port for a `--hook` host
  without one), and injects it into every SimRail run unless `--no-attach`.
  `--inject` enables `POST /hook/cmd` (header `X-Cabview`, from this
  computer unless `--lan`, and only from pages loaded by IP address or
  `localhost`, against DNS rebinding), and
  with it the view's taps into the game. Also `install`, `uninstall`,
  `--version`.
- `node tools/fake_hook.mjs <captures/session> --block <b>[@from] [--block ...] [--silent <name> ...] [--unnamed <name> ...] [--instance <module>:<env> ...] [--switch <s>=<module>:<env>,... ...] [--port 8765] [--speed 1]`
  (`--silent`: an extra channel without traffic; `--unnamed`: announce a channel as `?0x<id>`;
  `--instance`: announce an instance of a module in an environment, block i = i + 1, silent j = 256 + j;
  `--switch`: after s seconds replace the instances, another train loaded, empty = no cab):
  offline stand-in for the proxy DLL to test the app's relay (`serve --hook 127.0.0.1:<port>`): serves capture blocks
  as hook records (a block's sends from its module, its received messages
  from their sender as broadcast_tid to its tag; give one end of a channel,
  e.g. the evc block for the DMI); records before `@from` at once, then real
  time, blocks aligned at their `from`; starts with the first client and
  prints command lines it gets.
- `node tools/fake_memtap.mjs <captures/session> <out dir> [--block b] [--from ms] [--speed 1] [--ring-start ms]`:
  offline stand-in for memtap to test the live relay: writes a new session in
  `<out dir>` from a capture block in real time (records before `--from` at once).
- `node tools/screenshot.mjs <url> <out.png> [--wait 8000] [--size 1024x1024] [--dpr 1] [--browser <msedge.exe>] [--gl swiftshader] [--port 9333]`:
  headless Edge screenshot over DevTools after a real-time wait; prints the
  page's console, title, status line, the view's recorded taps
  (`cabview.taps`) and WebGL renderer, then kills the Edge
  process tree and deletes its temporary profile. `--touch "ms:x:y[:hold[:x2:y2]];..."`
  sends DevTools touch events (CSS pixels, ms after navigation; held 100 ms or
  `hold`, dragged to `x2, y2`), `--shots ms,ms` writes `<out>-<ms>.png` at
  those times. `--dpr` sets `devicePixelRatio` (the PNG is size x dpr pixels).
  E.g. on `web/cohost.html` at 640x480:
  `--touch "7000:384:240;8000:486:240;9000:486:90" --wait 11000` enters Driver ID 12.

## Capture (`tools/`)

See [capture.md](capture.md) for the procedure and safety rules.

| Tool | Usage | What |
|---|---|---|
| `instrument.mjs` | `<in.wasm> <out.wasm>` | instrumented build: original behaviour plus ring-buffer capture of all bus traffic (1 MiB ring, 256 KiB prologue, kind 8 open records) |
| `memtap.ps1` | `[-Seconds 0] [-Out captures] [-PollMs 50] [-RescanSeconds 10] [-ProcessId <pid>]` | follows instrumented rings in the running game (read-only) and writes `<Out>/<session>/{prologue,ring}_<addr>.bin` (prologues re-saved as they fill up, for the live relay); scans for new blocks in the background while it drains; `-ProcessId` reads another process (offline test) |
| `MemTap.cs` | | read-only process memory reader loaded by memtap.ps1; its drain keeps only whole records the game can't have overwritten during the read (lost bytes are counted, never torn or reordered records) |
| `swap-module.ps1` | `-Module <name> -Tap <build.wasm>` / `-Module <name> -Restore` `[-Screens <dir>]` | **modifies the game install**: swaps in a build (keeps `.wasm.orig`) or restores it |
| `ring_host.mjs` | `<dmi.instrumented.wasm> <evc.instrumented.wasm>`; env `SECONDS` (25), `LATE_MS` (8000) | offline stand-in for the game to test memtap: real-time dmi + late evc with a sim peer; prints its pid |
| `memtap_selftest.ps1` | `[-Seconds 15] [-Rate 4096] [-OverrunRate 65536] [-RescanSeconds 1] [-BallastMB 1024] [-Out $env:TEMP\memtap-selftest]` | memtap regression check, no game or wasm needed: `ring_stress.mjs` + memtap + `check_ring_seq.mjs`, once at `-Rate` KiB/s and once fast enough to overrun the ring (`-OverrunRate 0` skips it) |
| `ring_stress.mjs` | env `SECONDS` (20), `RATE` (4096 KiB/s), `SIZES` (`2048,8192`), `BALLAST_MB` (1024) | one ring block written like an instrumented module, records carrying sequence numbers; ballast memory makes memtap's scans slow as in SimRail; prints its pid |
| `check_ring_seq.mjs` | `<session> [--expect-gaps]` | checks a `ring_stress` session: no resyncs, payloads intact, sequence strictly increasing (no reordering or duplicates); reports gaps, `--expect-gaps` fails without any |

## Capture analysis (`tools/`)

| Tool | Usage | What |
|---|---|---|
| `read_tap.mjs` | `<file-or-dir> [--sockets a,b] [--hex N] [--summary]` | lists records, or a per socket/kind summary |
| `check_capture.mjs` | `<session dir \| captures dir> [--gap ms] [--block addr] [--json]` | per block: channels (open records), time span, and whether its order can be trusted: resyncs (torn records), timer reversals, ring duplicates (beyond the module's own repeats), gaps over `--gap` (default 1000 ms; a quiet bus counts too), and how many records `blockRecords()` misses (printed only if not 0; it was the sparse prologue tail, fixed). Exit 1 if a block isn't clean. Core: `src/tap_check.mjs` (`checkBlock`), merge rule `mergeBlock` in `src/tap.mjs` |
| `decode_pyscreen.mjs` | `<session> [--block <addr>] [--schema] [--last] [--changes] [--field a,b]` | `pyscreen` captures as named fields. One block (`blockRecords()`): `--block`, else the only block whose prologue shows a pyscreen socket (a session with two 36wed blocks needs `--block`). Decodes only the pyscreen socket (`pyscreenSocket()` in `src/pyscreen.mjs`: the open record with tag `DIS_` / channel `pyscreen`; without open records, the lowest socket that received a schema), so 36wed's `io` is skipped |
| `decode_rbc.mjs` | `<session> [--block <addr>] [--rbc \| --balise] [--brief] [--only <ids>]` | ETCS binary traffic of an evc block: Euroradio messages on `rbc_<phone>` (header, message fields, packets) and the sim's `etcs::telegram` balise telegrams; common packets (0, 2, 5, 11, 15, 21, 27, 41, 42, 57, 58, ...) field by field, the rest by id and length (decoder and encoder: `src/euroradio.mjs`). Checks `L_MESSAGE` (bytes) and each decoded packet's `L_PACKET` (bits), prints `!` on a mismatch and a count at the end |
| `decode_text.mjs` | `<session or traffic.tsv> [regex] [--full] [--changes] [--block <addr>]` | text protocols (`evc_dmi`, `evc_sim`) per block, one statement per line; the regex matches the statement text (for open records, the channel name); `--changes` prints only changed fields of the EVC state json; also reads cohost's `traffic.tsv` (as the DMI saw it) |
| `dmi_taps.mjs` | `[--touch] <start ms> <step ms> <keys>` | key string to cohost `INPUT` taps: soft-key layout (E186) or `--touch` (36WEd); `.` waits a step, `!` after a key holds it 2.5 s |
| `dmi_mirror_tap.mjs` | env `GAME` (2), `PAGE` (6), `HOLD` (0), `KEY` (`len`), `LATENCY` (30), `FRAME_MS` (16) | a tap mirrored from the browser into the game, offline: game DMI + EVC, page DMI fed the EVC's messages `LATENCY` ms later; taps the Train data Length field with holds of `GAME` / `PAGE` frames and prints which field each DMI selects, frame by frame; `KEY=sh` long-presses Shunting instead, `HOLD` ms holds the last tap that long in both; ends with whether both DMIs show the same picture (docs/input.md "Into the game") |
| `analyze_frames.mjs` | `<capture.bin> [--sock N] [--size N] [--hex]` | which 4-byte words change across fixed-size messages |

## Proxy runtime DLL (`native/runtime-proxy/`, `tools/`)

See [bus-hook.md](bus-hook.md) for the design, record format and commands.

| Tool | Usage | What |
|---|---|---|
| `native/runtime-proxy` | `cargo build --release` (in that dir) | builds `target/release/libsimrailwasmruntime.dll` and `simrail-hook.exe`; env at runtime: `SIMRAIL_HOOK_PORT` (8765, preferred; the port taken is in `%TEMP%\simrail-hook-<pid>.json`), `SIMRAIL_HOOK_LOG` (`%TEMP%\simrail-hook.log`) |
| `simrail-hook.exe` | `inject [--wait] [--pid N] [--dll path]` | loads the hook into a running `SimRail.exe` (`--wait`: waits for the game to start; inject before loading a cab) without touching game files; copies the DLL beside it to `simrail_hook.dll` first. No eject: it stays until the game quits |
| `harness` example | `cargo build --release --lib --example harness`, then `target\release\examples\harness.exe <dir> [--inject <simrail-hook.exe> [--early]]`; env `HARNESS_WAIT_MS` (500), `HARNESS_MODULE` (path of a game `.wasm`: `createModule` on it, the hook logs `module <name>`; instantiating it fails offline) | offline check, no game: `<dir>` holds the proxy, `libsimrailwasmruntime_orig.dll` and `wasmtime.dll`; checks every export, drives a real bus through the exports and the proxy's commands, prints what the sockets, the tap stream and a client connecting after the sends (`late`, its history) get. `--inject`: `<dir>` holds the original as `libsimrailwasmruntime.dll`; the harness makes a bus, injects itself (`--early`: before loading the runtime), then the same drive |
| `swap-runtime.ps1` | `[-Proxy <dll>] [-Plugins <dir>]` / `-Restore` | **modifies the game install**: renames the original to `libsimrailwasmruntime_orig.dll` and copies the proxy in, or restores it; refuses while SimRail runs |
| `hook_client.mjs` | `[regex] [--port <port>] [--raw out.bin] [--cmd "<command>"]... [--once]` | without `--port`, the port the live hook published (else `SIMRAIL_HOOK_PORT`, 8765); prints the proxy's stream (channel, kind, sender, target, payload as text or hex); `--cmd` sends commands (`send <ch> <target> text:...` is hex-encoded for you); `--raw` appends the raw records |

## Module inspection and patching (`tools/`)

These write new files only; patched builds are for the harness (or, with
care, for swapping in; see [capture.md](capture.md)).

| Tool | Usage | What |
|---|---|---|
| `trace.mjs` | `<in.wasm> <out.wasm> "<regex>"` | copy that calls `debug_print(<function index>, 0)` on entry to matching functions |
| `patch_entry.mjs` | `<in.wasm> <out.wasm> "<regex>" "<WAT snippet>" [...]` | copy with WAT snippets at function entry (e.g. log struct fields via `debug_print(a, b)`); run the probe with `RAW_DEBUG=1` |
| `append_custom_section.mjs` | `<in.wasm> <out.wasm>` | byte-different copy with identical behaviour (showed the game doesn't check integrity) |
| `wat_func.mjs` | `<module.wasm> "<regex>"` | WAT of matching functions (host glue such as `callback_*`) |
| `wasm_iface.py` | `<module.wasm> ...` | custom sections, imports, exports |
| `wasm_names.py` | `<module.wasm> "<regex>"` | function indices and debug names |
| `wasm_functype.py` | `<module.wasm> "<regex>"` | type signatures of matching functions |
| `pe_exports.py` | `<dll>` | exports of a PE DLL (e.g. `libsimrailwasmruntime.dll`) |

Removed: `build_tap.mjs` (a stand-alone tap module; it blanked the whole cab
in-game and is superseded by `instrument.mjs`) and `find-captures.ps1` (looked
for its `write_file` output, which never reaches disk).

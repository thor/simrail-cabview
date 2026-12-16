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
- **Live relay (memtap)**: `server/main.mjs --live captures` follows memtap while it
  runs and streams to the browser, so the tablet mirrors the running game.
  Runs in the game for the Impuls 2 (`20261203-150934`, `mise run live:lan`),
  including a cab reload; E186 live and latency on a real tablet are not
  checked yet.
- **Touch works in the browser** (`input=1`), and `web/cohost.html` runs an
  interactive ETCS DMI with no capture. Taps on the live DMI into the
  running game (behind `--inject`): reach the game's active DMI (2026-12-15,
  Impuls 2), but the page-timed release made the keypad repeat; now the DLL
  times it (`tap`), and the page's DMI gets the same tap
  ([input.md](input.md), backlog E). Long presses (500 ms or more) are held
  as long in both, e.g. 2 s on Shunting engages SH; verified in the game
  (2026-12-16).
- **ETCS Level 2 / FS offline**: `src/evc_replay.mjs` replays the Impuls 2
  capture into a fresh evc up to Level 2 / FS, and cohost reaches it with no
  capture, using a scripted RBC and balise group (`RBC`, `BALISE`, `DRIVE`).
- **36wed cab screens render** in the browser view (`36wed:main`) from the
  first capture with the fixed memtap (`20261203-150934`): no torn or
  reordered records. Open: the menu pages aren't followed, and the display's
  feed pauses for minutes in memtap captures (backlog item 15; not seen
  through the hook since 0.2.0).
- **Hook DLL runs in the game (injected)**: `native/runtime-proxy` taps every
  bus message; `simrail-hook.exe` injects it into the running SimRail (no
  game file replaced). First working in-game run 2026-12-15 (Impuls 2, release
  build from `5e1b528`): hooked at runtime load, every channel named, and
  the relay (then Node's `server/main.mjs --hook`) picked the live `pyscreen` + `io` for `36wed` and
  `evc_dmi` for `dmi` with no pinning ([bus-hook.md](bus-hook.md#in-the-game)).
  Not yet checked in the game: proxy (file) mode, the bus commands
  (`join`, `send`), `tap`, other trains (`input` works, above).
- **The view follows the loaded train** (hook relay; offline with
  `tools/fake_hook.mjs --switch`): `/` shows every screen of the cab's
  active modules, "Waiting for a cab" before one, and switches by itself when
  another train loads; the picker stays one tap away for a single screen.
  Needs the in-game check of instance records (backlog C).
- **User release builds** (`node release/build.mjs`): `simrail-cabview.exe`,
  one Rust exe (~6 MB): a small window (egui: log, start/stop, URL, LAN and
  Inject settings), the server with the hook relay and the inject loop, and
  `serve` / `install` / `uninstall` from the command line
  ([release.md](release.md)). The relay was ported from Node (2026-12-16,
  backlog 11): `cargo test` runs the Node relay's tests and the browser
  contract end to end; checked offline against `tools/fake_hook.mjs` (the
  Impuls 2's 36wed and DMI live in headless Edge, a DMI tap reaches the
  hook) and against the real DLL in the harness; the window serves, starts
  the injector and ends it on close. **Not yet run in the game** (the Node
  relay was, up to 0.2.0).
- **Not yet:** input into the game (cab buttons; DMI touch untried there). See
  [backlog.md](backlog.md). Of the keys around the cab screens only the
  E186's are MQTT inputs; the ED250's and Dragon2's are not
  ([input.md](input.md)).

## Tested trains and screens

| Train | Module | Screens | Recorded in game | Renders | Live in game |
|---|---|---|---|---|---|
| Impuls 2 (36WEd) | `36wed` | `main` (1024x768; menu pages take the same place) | `135454` (ring lost ~36 %), `150934` (clean) | main page, from `150934`; menu pages follow browser taps | yes (hook; taps into the game); a stale reading to recheck (backlog D) |
| Impuls 2 (36WEd) | `dmi` | `dmi` (640x480; two instances, `dmi.block`) | `043012`, `135454`, `150934` | mirrored up to Level 2 / FS | yes |
| Impuls 2 (36WEd) | `evc` | none (ETCS logic) | `135454`, `150934` | `evc_replay` to Level 2 / FS at 801909; cohost offline | yes (feeds the dmi) |
| E186 (Traxx) | `traxx_renderer` | `main`, `speedo`, `radio` on one 2048x2048 sheet | `032555`, `033154` (reference) | yes, Node PNG = browser (rendering fix 2026-12-16) | yes (hook, 2026-12-16) |
| E186, EU43, likely BR285 (F160) | `traxx_renderer` | as E186 | E186 only | as E186 | no |
| E186, F160 (likely BR285), ED250, E6ACTad (Dragon2) | `dmi` + `evc` | as Impuls 2 (ETCS serie keys in `screens/etcs/config.json`) | no | yes, the same `dmi` as the Impuls 2 | yes (user, 2026-12-16: the DMI works on every train that has it) |
| Dragon2 (E6ACTa, E6ACTadb, ET25) | `dragon2` | `main` (0,0), `tdd` (0,768), each 1024x768, on a 1024x2304 sheet whose third slot is never drawn; no touch input in the module | no | both screens offline with a synthetic feed of its own fields (`probe.mjs` and the browser); regions confirmed live in the game (2026-12-16) | yes (hook) |
| Pendolino ED250 | `pendolino` | `upper` (0,0,1024,786), `lower` (0,797,1024,776), `radio` (1287,15,469,289) on a 2048x2048 sheet; no touch input in the module, and its display keys are no MQTT inputs ([input.md](input.md)) | no | all three offline with a synthetic feed of its own fields (`probe.mjs`); regions confirmed live in the game (2026-12-16) | yes (hook) |
| EN76 (Elf) | `en76_renderer` | status display, speedometer on a 2048x1024 sheet | no | yes; regions confirmed live in the game (2026-12-16) | yes (hook) |
| EN96 (Elf) | `en96_renderer` | the same layout as the EN76 | no | only with the Impuls's pyscreen data; in `web/screens.mjs` as estimates | not yet |
| ČD 163 | `cd_163`, `radio_vo67` (radio, mapping medium) | one LCD each, 256x256 | no | not tested | no |
| Koliber radio (4E, Elf, likely others) | `koliber` | radio strip, 512x128 (region estimated) | no | live in the Impuls 2 (2026-12-16) | yes (hook; shows when its channel is busy, backlog 3) |

Train mappings other than Impuls 2 and E186 are circumstantial (`res/`, Lua
and `etcs/` names); details and confidence in
[bus-hook.md](bus-hook.md#displays-all-11-modules) (backlog item C). No screen
module: EN57 / EN71, 4E (EU07 / EP07 / EP08), ET22, Ty2. Sessions are in
[capture.md](capture.md#existing-captures); screen regions in
[browser-view.md](browser-view.md#screens-picker-and-multi-screen-view).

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

# Worklog

Finished work and its key results, moved here from [backlog.md](backlog.md).
The linked doc sections hold the full story; open follow-ups stay in the
backlog.

## Capture and memtap

- **Capture + live relay in the game (Impuls 2)**: `20261203-150934`, verdict
  in [capture.md](capture.md#existing-captures); the user now runs it with
  `mise run live:lan`. No block has resyncs, reversals or torn records with the
  fixed memtap; the evc after the cab reload is clean; the relay took over the
  reloaded cab's blocks by itself.
- **memtap on fast rings fixed**: background scan, drains keep only whole,
  unoverwritten records; `tools/memtap_selftest.ps1` checks it offline
  ([capture.md](capture.md#memtap-on-fast-rings-fixed)). In the game
  (`20261203-150934`): no torn or reordered records (the 36wed block's
  silences and 10,756 B lost are [backlog.md](backlog.md) item 15). `blockRecords()` and the
  live relay sort the reordered records of old captures by timer; they still
  deliver memtap's ring duplicates (13 in the 36wed ring of `135454`).
- **Sparse prologue tail fixed**: a nearly full prologue keeps taking small
  records only, so its last time lies past what it covers, and
  `blockRecords()` and the live relay's history dropped every ring record
  older than it. Both now use `mergeBlock()` / `prologueOverlap()` in
  `src/tap.mjs`: ring records the prologue holds are matched by content, the
  rest merged in time order. Recovered: in `20261203-135454` 2467 records of
  DMI block `1de`, 546 of `1e0`, 1407 of the 36wed ring (incl. its reordered
  records), 6 EVC outputs; 17-18 in each `043012` DMI block; 504 in each E186
  capture. The records at the prologue's last timer are no longer delivered
  twice. `mirror.mjs` on `1de` gets 6921 records instead of 4455 (at 700000 it
  shows the Main menu and SHP instead of Driver ID entry); `evc_replay.mjs` is
  unchanged (Level 2 / FS at 801909; 6198 sim statements instead of 6201, the
  3 boundary duplicates gone). Tests: `src/tap.test.mjs`,
  `server/live-stream.test.mjs`.
- **Impuls 2 capture with the evc ring**: `20261203-135454`. The sim peer's
  statements, the state timeline and the RBC channel (`rbc_<phone>`, binary
  Subset-026 messages) are in
  [protocol-etcs.md](protocol-etcs.md#in-game-session-with-the-evc-capture-20261203-135454-36wed).

## ETCS

- **RBC and balise decoder**: `tools/decode_rbc.mjs`; findings in
  [protocol-etcs.md](protocol-etcs.md#in-game-session-with-the-evc-capture-20261203-135454-36wed).
- **Replay the evc from the capture**: `src/evc_replay.mjs`. A fresh
  `evc.wasm` reaches Level 2 / FS at 801909 (capture 801930); see
  [protocol-etcs.md](protocol-etcs.md#replaying-the-evc).
- **Scripted RBC and balises in cohost**: `src/rbc_peer.mjs`,
  `DRIVE`/`RBC`/`BALISE` in cohost; Level 2 / FS offline, see
  [protocol-etcs.md](protocol-etcs.md#level-2--fs-with-a-scripted-rbc).

## Browser view and input

- **36wed cab screens in the browser view**: `web/screens.mjs` has
  `36wed:main` (the whole 1024x768 display; rendered from `150934` block
  `1ded8aaa270`, see
  [browser-view.md](browser-view.md#screens-picker-and-multi-screen-view)).
- **Screen picker** for known modules: `web/picker.html`, tables in
  `web/screens.mjs`, live thumbnails; see [browser-view.md](browser-view.md).
- **Multi-screen with swipe**: `web/view.html`. Swipes and keys stay local;
  taps reach `cabview.onTap(x, y, screen)`.
- **Grid layout** (2026-12-16, backlog item 5): `layout=grid` or the top
  bar's layout button shows every selected screen at once
  (`web/layout.mjs`: the column count that shows the screens largest; two
  side by side on landscape, stacked on portrait, three as two plus one
  below on 16:9). Each cell is drawn in its module's WebGL canvas and copied
  into the cell's 2D canvas, so the E186's main, speedometer and radio (one
  sheet, one texture) share one context. Checked in headless Edge: E186
  `033154` three cells landscape and portrait, two cells; Impuls `150934`
  36wed + DMI; a tap at a cell's centre reached `cabview.onTap` at that
  screen's centre (speedometer 702,1461 for 700,1465; DMI 319,240); the
  button switches without a reload.
- **Touch in the browser**: `web/input.mjs` (`input=1` / `input=tap`), and a
  fully interactive evc + dmi page (`web/cohost.html`); see
  [input.md](input.md).
- **36wed messages lost in the browser** (backlog item D, page side): a 90 s
  hook recording of the Impuls with the driver engaging cruise control
  decoded `io` ([protocol-pyscreen.md](protocol-pyscreen.md#io-36wed)): the
  module reads it once per frame, and Unity's `error_code` handshake (the
  message list) lasts 1-4 messages. Rendered offline through `HookRelay` +
  `hookTapStream` with a frame every 33 ms (30 fps) the module acked 3 of the 6
  codes (20 fps: 4): "Piaskowanie aktywne" never showed and a cleared "Pętla bezp.
  przerwana" stayed on screen; at 60 fps without network bunching all were
  seen. `BaseAbi.pump()` now runs a guest frame between two `io` messages:
  at 30 and 20 fps the module acks every code, as in the game (its `PNL_`
  writes match the recording's). Test: `src/host/base_abi.test.mjs`.
- **36wed messages missing on a late page** (2026-12-16): the game listed
  "EZT1: Jazda ze stopniem aktywna" (code 107, raised at cab load) and the
  browser didn't: a page that opens or reloads after a code got only the
  last `io` state. The hook relay now keeps, per `io` channel, the last
  message per message id (index of `Physics_Output_General@error_code` from
  the io schema, at most 256) and serves them before the last `io` state,
  after the `pyscreen` state: the module ignored the codes until it had a
  `pyscreen` state (offline: no acks without it, every ack with it). The
  same 656 s recording rendered offline: a page joining at the end (82 s
  after the last code, past the ~40 s `io` tail) got codes 107, -65, -67,
  -105 and lists "Jazda ze stopniem aktywna" like a page that watched
  live (before: an empty list); one joining at 1366000 (65, 67, 105
  active) lists the same three as the live one. Test:
  `server/hook-stream.test.mjs`.
- **No game wasm in the server** (2026-12-16, backlog item 11 step 1):
  `/game/manifest` and `GameAssets.manifest` (a dry run of the module in Node)
  are gone. `web/files.mjs` fetches each file on first `read_file` with a
  synchronous XHR and keeps the paths per module in `localStorage`; the next
  load fetches them in parallel while the module compiles. A browser dry run
  doesn't work: it would need the files synchronously too. Start-up (navigation
  to `screen.start()` returned, headless Edge, median of runs 2-6; 10 ms =
  `Network.emulateNetworkConditions` latency):

  | Module (files) | manifest, 0 / 10 ms | first load, 0 / 10 ms | later loads, 0 / 10 ms |
  |---|---|---|---|
  | 36wed (18) | 118 / 267 | 154 / 536 | 180 / 279 |
  | dmi (2) | 94 / 216 | 78 / 234 | 107 / 206 |
  | traxx_renderer (17) | 124 / 301 | 163 / 581 | 171 / 272 |
  | dragon2 (217) | 242 / 787 | 490 / 3,758 | 333 / 865 |
  | pendolino (14) | 93 / 238 | 128 / 435 | 128 / 263 |

  The old server also ran each module's dry run once per process before the
  first page could start.
- **Sheared dials and clock fixed** (2026-12-16): `bitmapRects()` grouped
  indices by 6 from each command's start, so one lone triangle before a
  bitmap quad made a group mix the bitmap with a glyph quad; the mixed UV
  rects squeezed the E186 main clock, PZG/kN scales and labels onto a
  diagonal with a grey smear (same on Dragon2, which draws the same screen).
  The node probe has no UV clamp, so it was never affected. Repro:
  `20261203-033154`, `from=40000&to=75093`, `screens=traxx_renderer:main`
  ([browser-view.md](browser-view.md#sharpness)); test in
  `web/fit.test.mjs`.
- **Dragon2 screens measured** (2026-12-16): its 1024x2304 sheet is three
  1024x768 slots; the module draws the top two, `dragon2:main` (speed and
  traction display, `res/e6acted/ETCS_konturya.png` layout) and
  `dragon2:tdd` (`0,768`, the TDD with its TDD 1 / TDD 2 / NAPĘD ... bar),
  and never the third (`0,1536`, no draw coordinate past y 1460 in its frame
  code): the "disabled" screen. Before, `trainScreens()` showed the whole
  sheet (`dragon2:full`, the three slots stacked) and the picker only the top
  slot. Nothing draws without `battery`; the TDD needs `menuposition` 1 or 2.
  Rendered offline from a synthetic pyscreen feed of the 75 field names in
  the module's strings (`B#battery`, `I#menuposition`, ...; no Dragon2
  capture). Input: the module ignores it: its own code calls no ImGui
  window or button (36wed uses `Begin` + `InvisibleButton`) and reads no
  mouse state, and taps on the TDD bar, the keypad and tempomat icons
  changed nothing and sent nothing, with or without an `io` schema. The TDD
  page comes from the sim (`menuposition`), so the game handles those keys
  itself; `tap dragon2` would reach nothing, and dragon2 is not in
  `GAME_INPUT` (input.md).
- **Pendolino (ED250) screens measured** (2026-12-16): the estimate
  (`main` 0,0,1024,1570) was one screen; the 2048x2048 sheet holds two
  displays stacked, each with its own background rectangle: `pendolino:upper`
  `0,0,1024,786` (consist diagram, status grid; its page follows
  `menuposition1`) and `pendolino:lower` `0,797,1024,776` (traction, speed
  dial; its page follows `menuposition`), plus `pendolino:radio`
  `1287,15,469,289` (vertex extents of everything right of x 1100). No draw
  outside these for `menuposition`/`menuposition1` 0..6, and nothing at all
  without `eimp_c1_batt`. Synthetic pyscreen feed of the 26 field names in
  the module's strings (`B#eimp_c1_batt`, `I#menuposition1`, `S#screenmode`,
  ...; no ED250 capture). Input: the module opens only `pyscreen` (no `io`),
  calls no `InvisibleButton`, and 780 taps over the drawn sheet (displays and radio) changed no
  frame and sent nothing; so `tap pendolino` would reach nothing.
- **Estimated screens in the current train** (2026-12-16): `trainScreens()`
  gave an estimated module's whole sheet, so the automatic view showed the
  stacked sheet while the picker listed the regions. Now both show the
  regions; a warning button in the view's top bar marks an estimated screen
  and switches its module to the whole display and back (per device,
  `cabview.whole`; in the URL for `screens=`). Checked in headless Edge with
  `fake_hook.mjs --instance en76_renderer:1` (Impuls data): `/` opens
  `en76_renderer:status` 1/2 with the button, a tap gives "Elf EN76 whole
  display" 1/1, a second tap the two screens again. Tests in
  `web/screens.test.mjs`.

## Hook, relay and release (2026-12-15)

- **Research: one tap for every display**: the runtime DLL's exports carry
  only Unity's side of the bus; all traffic meets in three router-core send
  functions (RVAs 0x18460 / 0x18b20 / 0x18ea0). Inventory of all 11 screen
  modules (trains, channels, sheet sizes, regions) in
  [bus-hook.md](bus-hook.md); summary in the README and
  [status.md](status.md).
- **Hook DLL** (`native/runtime-proxy`, Rust, no crates): pass-through for
  every export, detours on the three cores, a localhost stream of SRTP
  records and commands (`join`, `send`, `leave`, `input`). Offline harness
  drives the real runtime's bus without the game.
- **No game file replaced**: `simrail-hook.exe inject [--wait]` loads the DLL
  into the running SimRail; it hooks the runtime when it loads
  (`LdrRegisterDllNotification`), so channels created at once keep their
  names. Proxy (file) mode stays as the alternative
  (`tools/swap-runtime.ps1`). Other routes (a DLL planted beside
  `SimRail.exe`, Unity/SimRail plugin folders) in
  [bus-hook.md](bus-hook.md).
- **Browser view from the hook**: `server/main.mjs --hook` translates the one
  stream into each module's received records; picks the busiest channel,
  pairs `io` by environment, names unnamed channels by their tags;
  `/hook/cmd` (with `--inject`); `tools/fake_hook.mjs` replays a capture as
  hook traffic ([browser-view.md](browser-view.md)).
- **Dynamic ports**: the DLL tries 8765..8774 then any port, publishes it in
  `%TEMP%\simrail-hook-<pid>.json` and sends a hello record; `--hook` finds
  it (preferring `SimRail.exe`) and drops non-hook listeners; the HTTP port
  falls back the same way. Found when a stray test process held 8765 in the
  first in-game run.
- **First working in-game run** (Impuls 2, injected): main display and DMI
  live in the browser with no pinning; details in
  [bus-hook.md](bus-hook.md#in-the-game).
- **Release 0.1.0** (first, experimental): `simrail-cabview.exe` (Node SEA:
  serve, inject into every SimRail run, open the browser; `install` /
  `uninstall` as the file alternative), the Windows zip on GitHub Releases,
  release-please and CI ([release.md](release.md)). Follow-ups: actions on
  Node 24 runtimes (release-please-action v5, checkout and setup-node v7);
  the README is product-only, working from source moved to
  [contributing.md](contributing.md) (hook route first, memtap as the older
  one); `mise run serve --hook`.
- **App window** (`native/cabview-app`, after 0.1.1): `simrail-cabview.exe` is
  now a small egui window (log, start/stop, URLs with "Open in browser", LAN
  and Inject settings in `%APPDATA%\simrail-cabview\settings.json`) that runs
  the Node SEA, renamed `simrail-cabview-cli.exe`, as `start --no-open` in a
  job object. egui/eframe (glow) over gpui (pre-1.0, heavy) and raw Win32
  (manifest, DPI, font and layout code for the same window); 5.4 MB, about
  2 min cold build ([release.md](release.md#the-app-window)).
- **Starting SimRail for tests**: no launch option picks a scenario or train
  (only `-skipsplashscreen` and `-scene`); the fastest path is the
  "Vehicles tests" tutorial ([game-launch.md](game-launch.md)).
- **Picker lists what the cab loaded** (offline; game check in backlog C):
  `createModule(engine, path, len)` takes the wasm's path (the runtime reads
  the file itself); the DLL hooks it and announces instances as `instance
  <module> 0x<env>`. The relay keeps them, picks a module's channels in its
  instances' environments, and serves `/feed/live/loaded`; the picker lists
  those modules' screens, active first, with `data-loaded` / `data-active`.
  `web/screens.mjs` has all screen modules, the unconfirmed ones as
  `estimate: true` ([bus-hook.md](bus-hook.md#stream-and-commands),
  [browser-view.md](browser-view.md)).
- **The current train's screens without picking** (offline): `/` opens the
  view, which on the hook relay shows every screen of the modules with an
  active instance (`trainScreens()`; idle cab ends and `evc` left out),
  "Waiting for a cab" before one, and reloads to the new set when another
  train loads (polls `/feed/live/loaded` every 2 s); the picker reloads when
  the loaded modules change and links back with *Current train*.
  `tools/fake_hook.mjs --switch` changes trains mid-run. Checked in
  headless Edge: waiting, then 36wed + DMI, then the Koliber radio
  ([browser-view.md](browser-view.md#screens-picker-and-multi-screen-view)).
- **Late joiners get the one-time messages** (offline; was backlog F): the
  DLL keeps each channel's first 64 KiB of sends and its current joins and
  sends them to a new client between `history` and `live` records, so a
  server started after the cab gets the pyscreen schema and the EVC's
  start-up. Joins and leaves of every socket come as kinds 10/11, from
  hooks on the router core's join (0x19370) and leave (0x19940); the relay
  passes them on and synthesizes joins only for an older DLL. Harness
  (proxy and injected `--early`): a late client gets `AAAA`/`BBBB`'s joins
  and the three sends as history ([bus-hook.md](bus-hook.md#stream-and-commands)).
- **History per sending socket** (offline; was backlog F again): the game
  showed per channel was the wrong unit (a new EVC socket per cab
  activation repeats `setSerie` long after the channel's first 64 KiB). The
  DLL now keeps, per socket, its join and the first 128 KiB of its sends
  (36wed's `io` schema alone is a 64 KiB message), 32 MiB in all, dropped
  at its leave; the relay keeps the same per peer (128 KiB) next to its
  32 MiB tail, and a socket that left, or (DLL without joins) was replaced
  by one with the same tag, takes its records with it. Harness: a client
  after `CCCC`'s join, sends and leave gets none of them, but `AAAA`'s
  burst. The second run's 4-minute recording through the relay: the DMI
  page's history starts with `EVC_:6`'s join, `imperial`, `language`,
  `setSerie(SimRail/36WEd)` (411 records); the old relay with a tail of
  128 KiB had no `setSerie` and started with `EVC_:5`. The recording starts
  mid-session, so it holds no `pyscreen` schema to check
  ([bus-hook.md](bus-hook.md#stream-and-commands)).
- **DMI taps into the game** (offline; game check in backlog E): with
  `--inject` (exe: `simrail-cabview --inject`) the view posts a live DMI's
  taps as `input dmi 0 x y`, then `input dmi 1 x y` 150 ms later. RE:
  `Instance_injectInput` passes `{type, x, y}` unchanged to the module's
  `on_input_event` (so the ABI's normalized, y-up coordinates), and
  `Instance_requestFrame` fulfils its present futures. The DLL hooks
  `requestFrame` and resolves `input <module>` to that module's instance
  with the latest frame, the active cab's (the passive DMI is never drawn).
  Harness: the export implemented and detoured, the command's errors logged;
  headless Edge + `fake_hook.mjs`: a tap arrives at the hook as both lines
  ([bus-hook.md](bus-hook.md#stream-and-commands)).
- **Late attach told plainly** (seen in the game: exe started with the
  Impuls cab already loaded; `/feed/live/loaded` stayed `known: false`,
  channels `?0x...`, the view waited silently): the DLL's hello is `hook
  late` when the injector found the runtime already loaded; the relay keeps
  `late` until a named instance arrives, `/feed/live/loaded` reports it while
  nothing is known, and the view and picker say *Reload the cab*. Harness:
  injected without `--early` greets `hook late`, proxy and `--early` `hook`;
  `fake_hook.mjs --late` + server: `late: true`, then after `--switch`
  `late: false` with `dmi` known; headless Edge shows the notice on both
  pages. Open: a cache to replay start-up after a late attach (backlog).
- **Current train view kept steady** (seen in the game: a train reload made
  the new instances at 376-394 s and destroyed the old at 407 s, the radio
  was busy while loading, then idle; the view reloaded several times, radio
  displays came and went): `followTrain()` in `web/screens.mjs` waits 5 s
  without instance changes, keeps a shown module while an instance lives,
  adds on activity, lets a newer idle-replacing module drop the old train's;
  estimated modules show only their whole display. Tested with the log's
  sequence: one change at the first cab, one when the radio got busy, none
  at the destroy ([browser-view.md](browser-view.md)).
- **DMI taps: the DLL times the release** (in the game, 2026-12-15, Impuls
  2, two-request taps): the pick was right (instance 13, the drawn DMI, the
  other never drawn), but in the first run the hook log had only presses
  from 807 s to 933 s, then all 40-odd releases in one `run()` at 938.2 s,
  0.35 s after the game destroyed the old train's instances 6-10 and their
  routers; a held press made the keypad auto-repeat. Presses reached the
  DLL as they were tapped, so the releases were held in the page (each
  waits for the press's POST response, then a 150 ms timer), not in the
  server, relay socket or DLL. Offline (headless Edge + `fake_hook.mjs`)
  not reproduced: releases arrived with 0, 4 extra streams and a page busy
  40 ms per frame; with the browser's 6 connections per host all held by
  feed streams, presses stalled too. The second run delivered releases but
  interleaved (press, press, release at taps 118 ms apart) and late (+308,
  +406 ms). Now one `tap <instance|module> x y` per tap: the DLL injects
  the press, the release 6 `run()`s of the instance's environment later,
  the next tap 3 runs after that (`tap_step`, `cargo test`); the server
  logs each POST (`hook cmd: ...`); the page's DMI gets the same tap
  (`ui.input`), so its keypad and menus follow. Headless Edge: one `tap`
  line at the hook, the page's planning scale zoomed 4000 to 8000; harness:
  `tap` errors logged ([bus-hook.md](bus-hook.md#stream-and-commands),
  [input.md](input.md#into-the-game)).
- **Page tap held 1 frame again (2026-12-16)**: with the page's copy of a
  tap held 6 frames like the DLL's, a tap on the Train data Length field
  moved the game's DMI to Brake percentage while the browser's stayed or
  went there and back. Offline (`tools/dmi_mirror_tap.mjs`, cohost with
  holds of 1/2/3/6 frames): the DMI accepts a data field on release
  (`ValidateEntryField`), moves on only with the EVC's answer, and a
  release on an unselected field selects it; so the game DMI's relayed
  answer, arriving mid-hold, moved the page on and its late release took
  it back (6 frames: Brake at frame 4, Length at frame 6; 1-3 frames:
  Brake). `localTap()` releases in the next frame; the DLL's hold is
  unchanged.
- **Game checks, 2026-12-16** (user, the window app and hook from `main`
  of that day): in the game, with the browser alongside:
  - Taps: the ETCS DMI (Train data entry, after the 1-frame page hold),
    the Impuls 2 cab screen's menu pages (TEMPOMAT, ...): the game reacts,
    browser and game stay in step. Long presses: see below.
  - Screens: the E186's main display and speedometer after the
    `bitmapRects()` fix; Dragon2 `main` + `tdd`; the EN76 status display and
    speedometer (estimate confirmed); the Pendolino's two stacked displays
    and radio, all live through the hook.
  - The automatic view reloads once per cab load and follows train changes;
    the Impuls 2's radio (Koliber) comes and goes with its own traffic
    (backlog 3). The EZT1 message list matches after the `io` code replay.
  - Not seen again: the stale power reading (backlog D), not looked for.
- **The radio shows without traffic (2026-12-16)**: in the game the Impuls
  radio (`koliber`) came and went in the automatic view. From the hook log
  and recordings of 2026-12-15 (status.bin 4 min, tempomat.bin 90 s,
  field.bin 40 s): a cab load makes the radio's environment and `pyscreen`
  (Unity's `SRC_` joins) but the instance only later, apparently when the
  radio is first drawn (second run: 518 s and 670 s after the 78 s cab
  load, the second 5 s before the other cab end's `36wed`; last run: 1060 s
  after load, 4 s after the `36wed` stopped getting frames; Dragon2 1 s and
  EN76 87 s after load). The module's `DIS_` joins then and Unity sends 3
  messages (8196 + 260 + 2052 bytes), then nothing: 0 messages in status.bin
  with both radios made, 0 live in tempomat.bin. So activity added it only
  if a 2 s poll fell between the 5 s settle and the end of the 5-10 s
  activity window, never on a page opened later. `followTrain()` now counts
  a radio as active if an instance of it is newer than the oldest active
  instance (`radioActive()`): pairing by instance id, which the DLL hands
  out in creation order, not heap addresses; environment order would pair
  with the cab end for the Impuls and EN76 but is reversed on the Dragon2.
  Tests: the second run's sequence, and an old train's radio not added
  ([browser-view.md](browser-view.md)).
- **Long presses into the game (2026-12-16)**: a press held 500 ms or more
  is sent as `tap <module> x y <ms>` (capped at 5000 ms, checked by the
  server and the DLL); the DLL releases at the first `run()` that long after
  the press (`tap_step`, `cargo test`), the page's DMI holds the same
  (`localTap(x, y, ms)`, a `[WAIT, ms]` queue entry on the host clock).
  Offline (cohost, 36WEd main menu): Shunting needs a 2000 ms hold (1900 ms:
  nothing, 2050 ms: `Shunting()` on release, SH); `KEY=sh HOLD=2100
  tools/dmi_mirror_tap.mjs`: both DMIs end with the same picture. Verified
  in the game by the user (2026-12-16): long presses from the browser act
  in the game.
- **Backlog triage (2026-12-16)**: testers report iPads over Wi-Fi with
  latency close to undetectable (backlog A). The stale 36wed display (old
  backlog D) hasn't come up since 0.2.0; its memtap-era ring silences stay
  open as backlog item 15. The Rust port of the release server will be a
  full relay (backlog 11.2, sized from the captures' ring rates).
- **Release server ported to Rust, into the app (2026-12-16, old backlog
  item 11 steps 3-4; done without the planned few weeks' wait)**: the hook
  relay (`server/hook-stream.mjs`: per-socket history, late join, `io`
  codes, snapshots last, hello and 5 s drop, takeover), the routes the
  browser uses, hook discovery, findGame, the inject loop and
  install/uninstall moved into `native/cabview-app` (Rust 2024; `relay.rs`
  holds the logic without sockets or clocks). One exe: the window runs the
  server in-process and reads its state directly; `simrail-cabview serve`
  is the same headless. Deleted: Node's `--hook` relay and its tests,
  `release/cli.mjs`, `release/hook.mjs`, the SEA build; Node keeps
  `--capture`, `--live`, cohost. No new crates (std HTTP server; `windows-sys`
  features for registry, process list, console). `cargo test`: the Node
  relay's 17 tests ported, plus the browser contract end to end against a
  fake hook (pages, game files, `/feed/live/loaded`, `/blocks`, a stream's
  history, edge and live record, reopen, `/hook/cmd` incl. `tap` holds and
  refusals) and a restart on the same port. Checked offline: `fake_hook.mjs`
  (36wed + DMI live in headless Edge, picker, a DMI tap reaching the hook),
  the real DLL in the harness (discovery, command, disconnect), the window
  (serves, starts the injector, ends it on close). Exe 5.95 MB (window only:
  5.45 MB, plus a 100 MB CLI); zip ~3 MB instead of 42.7 MB. Build times:
  [release.md](release.md#build-locally). Not yet run in the game (backlog
  A). Alternatives looked at in the study (2026-12-15): a smaller Node
  build, bun or deno compile (~40-100 MB, little gain); a dumb pipe instead
  of a relay (rejected: every module's traffic, ~0.8 MiB/s for a busy
  36WEd, and up to 32 MiB of history to each tablet).

## Tooling

- **Capture check and unit tests**: `tools/check_capture.mjs` and `npm test`
  (`node --test src/ web/ server/`; `release/` until the release CLI went
  to Rust).
- **mise file tasks** (`mise-tasks/`, `#USAGE` arguments): `test`, `serve`,
  `capture:check`, `decode:*`, `probe`, `cohost`, `mirror`,
  `memtap:selftest`, `hook:*`, `live*`; list with `mise tasks`
  ([tools.md](tools.md)).

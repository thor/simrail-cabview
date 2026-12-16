# Browser view

The cab view in a browser: the original screen module runs in the page on the
same host core as the Node tools (see [architecture.md](architecture.md)), is
fed the live relay or a capture replay over a chunked HTTP stream, and draws
with WebGL.

## Run

```powershell
node server/main.mjs --live captures [--port 8080] [--lan] [--screens <...\StreamingAssets\screens>]
# open http://127.0.0.1:8080/   (the screen picker, live)
node server/main.mjs --capture captures\<session>
# open http://127.0.0.1:8080/web/index.html?from=40000
```

`--screens` defaults to `SIMRAIL_SCREENS` or the E: Steam library path.
Stop the server with Ctrl+C. `/` redirects to `web/view.html` (query kept):
with the hook relay, the current train's screens ("Current train" below);
otherwise it passes on to the screen picker.

**Which feed a page uses:** its `feed` parameter (`live`, `capture` or a
record stream URL); without one, the server's default (`/feed/default`):

| Server runs with | Default feed | Capture playback |
|---|---|---|
| `--live` | live | not available |
| `--capture` | capture | default |
| both | live | `feed=capture` (e.g. `/web/picker.html?feed=capture&from=40000`) |
| neither | live (the page says `server started without --live` and waits) | not available |

So the URLs need no `feed` for the server's own mode; links between pages
(picker, view, back link) keep whatever parameters the page has.

### Screens, picker and multi-screen view

`web/screens.mjs` lists the screens per module: an `id`, a `label` and a
`region` (`x, y, w, h` in the module's display units). Today: `traxx_renderer`
(E186: `main`, `speedo`, `radio` on its 2048 sheet), `36wed` (Impuls 2:
`main`, the whole 1024x768 display) and `dmi` (`dmi`, the 640x480 display),
confirmed; `dragon2` (`main`, `tdd`) and `pendolino` (`upper`, `lower`,
`radio`) measured offline from the module; `en96_renderer`,
`cd_163`, `radio_vo67` and `koliber` with `estimate: true` regions from
[bus-hook.md](bus-hook.md#displays-all-11-modules), to confirm with each
train's live feed. `DEFAULT_MODULES` (the three there are captures of) is
the picker's list when it doesn't know what the game loaded.

Per train (display sizes from rendering each module with `src/probe.mjs`):

| Train | Screens |
|---|---|
| E186 | `traxx_renderer:main`, `:speedo`, `:radio` |
| Impuls 2 (36WEd) | `36wed:main` (the EMU's own screen, title `EZT: Ekran główny`; its menu pages, speedometer included, take the same place), `dmi:dmi` (ETCS; the train has two DMI instances, pick one with `dmi.block`) |
| Dragon2 (E6ACTa, ET25) | `dragon2:main` (`0,0,1024,768`: speed, traction force, tempomat, CA/SHP), `dragon2:tdd` (`0,768,1024,768`: the TDD with its TDD 1 / TDD 2 / NAPĘD ... bar). Its sheet is 1024x2304: the third slot (`0,1536`) is never drawn (the cab's unused screen). Measured with a synthetic pyscreen feed of the module's own field names (worklog); no Dragon2 capture yet |
| Pendolino ED250 | `pendolino:upper` (`0,0,1024,786`: consist diagram, its page follows `menuposition1`), `pendolino:lower` (`0,797,1024,776`: traction and speed; page follows `menuposition`), `pendolino:radio` (`1287,15,469,289`) on a 2048x2048 sheet. Measured from the module's draw data with a synthetic pyscreen feed of its own field names (nothing draws without `eimp_c1_batt`); no ED250 capture yet, not seen live |
| EN76 / EN96 (Elf) | `en76_renderer` / `en96_renderer` draw a 2048x1024 sheet with two screens side by side: a status display at `0,0,640,480` and the speedometer at `664,0,800,600`; confirmed live for the EN76 (2026-12-16), the EN96 still marked estimated |

The pyscreen data doesn't say which train it is (the E186 and the 36WEd
schemas both have 173 bool, 51 int, 142 double and 3 string fields), so the
live relay feeds every pyscreen module the newest `DIS_` block: on the Impuls,
pick the `36wed` screens (`/?modules=36wed,dmi`), not the E186's. The hook
relay knows the train from the DLL's instance records instead.

**Current train** (`web/view.html` without `screens`, `module` or
`modules`, on a live feed; what `/` opens): the view asks
`/feed/live/loaded` every 2 s and decides with `followTrain()`
(`web/screens.mjs`; its state is kept in `sessionStorage` across the page's
reloads) which modules to show, without `evc` (no display). In the game a
new train's instances come up to ~30 s before the old ones are destroyed,
and the radio (`koliber`) talks only when its instance is made and on a
change (see below); so: nothing changes
until the set of instances has been the same for 5 s (one cab load, one
reload); a module with an active instance is added (none shown and none
active: all loaded, a cab standing still); the radio counts as active
without traffic if one of its instances is newer than the oldest active
instance (made in the train being driven, not one left behind); a shown module stays while an
instance of it lives, idle or not; an added module whose instances are all
newer than all of an idle shown module's replaces it (the train left
behind, before the game destroys it). Not per instance: a cab-end
activation makes a newer `36wed` beside the old one. On the Impuls that is
`36wed:main`, `dmi:dmi`, plus the radio once the game made it. The radio's
`pyscreen` (hook recordings, 2026-12-15): Unity joins at cab load, the
module joins when the game makes the instance (seemingly when the radio is
first drawn: minutes after cab load, or seconds before the other cab end's
`36wed`), Unity then sends its start-up (3 messages, 8196 + 260 + 2052
bytes), then nothing: 0 messages in 4 min of driving with both radios
made, 0 in 90 s. Before, the radio was added only by activity, which
raced the 5 s settle against the 5-10 s activity window (the instance
appearing restarts the settle), and never on a page opened later. Which
radio instance is drawn is still the relay's pick (`pickChannels()`: the
latest message, i.e. the radio made last), not paired with the active cab
end. `trainScreens()`
gives a module's screens, estimated ones too; a module without a table its
whole display (`<module>:full`, labelled "<train> whole display"). On a
screen of a module with `estimate: true` regions the top bar has a warning
button (`#estimate`, tooltip "Estimated screen area: show whole display"):
it switches that module to its whole display and back, kept per device
(`localStorage` `cabview.whole`, the module names) and reloading on that
module. With `screens=` it rewrites that module's items in the URL instead
(`toggleWhole()`). Confirmed modules have no button. Before the relay names a module the page shows
*Waiting for a cab* (*Waiting for the game* while the relay has no hook,
*Connection lost* without the server, *Reload the cab* when `late`: the hook
got in after the cab loaded). When the decision changes (another train, a
cab unloaded) it reloads (dropping `at`), so the guests start on the new
train's channels. Tested on the hook log's reload sequence
(`web/screens.test.mjs`).
With memtap's relay (`/feed/live/loaded` says `hook: false`), a capture
feed or `modules=`, it goes to the picker instead. Needs a DLL with instance
records; an older one leaves it waiting.

**Picker** (`web/picker.html`): a card per screen with a live thumbnail; tap
cards to select (the badge shows the order), then *Show* (bottom bar), or the
open icon on a card for that screen alone. The header pill and a notice show
the connection state (see "UI" below). Previews run one guest per module, render its whole display at most
768 px and every 300 ms into an offscreen WebGL canvas, and crop each
thumbnail from that. **Which modules:** on a live feed it asks
`/feed/live/loaded` and lists the screens of the modules the current cab
loaded, active ones first; with a capture feed, a server without `--hook`,
or nothing known yet (older DLL, no cab), `DEFAULT_MODULES`. It asks again
every 2 s and reloads when the set of loaded modules changes (another train,
the first cab); while `late` its notice says *Reload the cab*. On a live feed with the hook relay the footer's *Current
train* opens the view without `screens` (above). For styling,
headings, grids and cards carry `data-module`, with a known list also
`data-loaded="true"` and `data-active="true|false"` (`false`: idle, e.g.
the other cab end), and cards with estimated regions `data-estimate="true"`.
`web/picker.html` styles them: active cards and headings get a green
*active* mark, idle ones (`data-active="false"`, `data-loaded="false"`) a
dimmed, grey thumbnail but stay selectable, estimated ones an "estimated
area" note under the name.
Parameters: `modules=a,b` (overrides the list), `preview=0` (no guests),
`selected=module:id,...`; everything else (feed parameters below, `scale`,
`status`) is used for the previews' feeds and passed on to the view.

**Multi-screen view** (`web/view.html`): shows one selected screen at a time,
or all of them at once (grid layout).

| Parameter | Meaning |
|---|---|
| `screens` | `module:id,...`; an id may also be `full` or `x;y;w;h`; with `module` instead, `<module>:<region>`; with neither, the current train (above) or the picker |
| `at` | index of the screen shown (kept in the URL) |
| `layout` | `grid`: every screen at once; `one`: a screen at a time. Without it, this device's last choice (`localStorage` `cabview.layout`), else `one` |
| `feed`, `block`, `from`, `to`, `speed`, `loop` | as below, for every module; `<module>.<param>` overrides one module's (e.g. `dmi.block=1ac`) |
| `scale`, `maxtex`, `status=0` | as below; `status=0` hides all controls |

It runs one guest per module however many of its screens are selected, each
module in its own WebGL canvas (textures belong to a context); only the shown
screen's module draws, all of them step on one clock. Navigation is local
(`web/swipe.mjs`) and never reaches a module: a horizontal drag of at least
40 px and 12% of the width switches screens (wrapping around), Arrow/Page keys
too. A press that moves less than 12 px is a tap and goes to
`cabview.onTap(x, y, screen, ms)` in the module's display coordinates (y down;
`ms`: how long the press lasted, finger or mouse; the default records it in
`cabview.taps`, and with `--inject` sends it into the game, a long press
held as long: [input.md](input.md#into-the-game)). A vertical swipe only brings back the controls;
short drags do nothing.

**Grid layout**: the layout button in the top bar (two screens above one;
shown with two or more screens) switches between one at a time and all at
once, without a reload, and keeps the choice on the device (and in the URL
when it has `layout`). `web/layout.mjs` picks the column count in which the
screens (their regions' mean aspect, 4:3 for whole displays) show largest:
two side by side on a landscape window and stacked on a portrait one, three
as two plus one below on 16:9; a short last row is centred, cells 4 px
apart. Each cell is a 2D canvas: its screen is drawn fitted into the
module's (hidden) WebGL canvas and copied in, so several screens of one
module (the E186's sheet) share its context and textures. The grid has no
swipe or arrow-key navigation; a tap goes to the screen under it (`tapCell()`
on the cells' letterboxed pictures; `cabview.onTap` and, with `--inject`, the
game as above) and makes it the current screen (title, warning button). The
pill and notice show the best state of the screens (as the picker); a
numeric `scale` is ignored in the grid. In the current-train mode the cells
follow the train (the page reloads with its screens).

### UI

Shared pieces: `web/ui.css` (dark theme, 48 px touch targets, state colours),
`web/icons.mjs` (inline stroke SVG icons, `<span data-icon="name">`) and
`web/chrome.mjs` (states, auto-hiding controls, fullscreen, wake lock).

- **Controls** (view, single view, cohost): back to the picker, connection
  pill, keep-screen-on and fullscreen at the top, the detail status line at
  the bottom, page dots and swipe hints in the view. They hide 3.5 s after
  the screen is shown and at once on a tap on the picture (the tap still
  goes to the screen); a tap outside the picture (letterbox), a vertical
  swipe or mouse movement shows them again. They stay up while a notice is
  shown. `status=0` hides controls and notices.
- **States** (`feedState()`): *Loading*, *Catching up* (live history behind
  a black screen), *Live* / *Replay*, *Waiting for the game* (the relay
  answers `waiting for game: hook ... not reachable`, or memtap has no
  block: "Start SimRail and load a cab"), *Waiting for a cab* (`no channel
  for <module> yet`: "Load a cab"), *Reconnecting* (live feed lost or
  ended; the page reloads once the relay has a pick), *Replay ended*, and
  errors without URL or HTTP status. Every state but Live/Replay shows a
  notice in the middle of the page; the picker shows waiting, reconnecting
  and errors as a banner.
- **Keep screen on** uses the Screen Wake Lock API, which browsers offer only
  on secure pages (https, or 127.0.0.1 on the PC itself); over
  `http://<pc-ip>` from a tablet the button is hidden. **Fullscreen** is
  hidden where the browser has none (iPhone Safari).
- `prefers-reduced-motion` turns off the fades and the swipe snap.

```powershell
node server/main.mjs --capture captures\20261203-033154
# http://127.0.0.1:8080/web/picker.html?from=40000
# http://127.0.0.1:8080/web/view.html?from=40000&screens=traxx_renderer:main,traxx_renderer:speedo,traxx_renderer:radio
# all three at once: the same with &layout=grid
node server/main.mjs --capture captures\20261203-043012
# http://127.0.0.1:8080/web/picker.html?modules=dmi&block=1ac&from=6470000
node server/main.mjs --capture captures\20261203-150934
# Impuls 2, its own screen and the DMI:
# http://127.0.0.1:8080/web/view.html?screens=36wed:main,dmi:dmi&block=1ded8aaa270&dmi.block=1e28c955e60-2&from=490000&dmi.from=5100000
```

`web/index.html` (`web/main.mjs`) is the original single-screen view; the
start-up code is duplicated in `web/guest.mjs` until the two are merged.

URL parameters of `web/index.html`:

| Parameter | Meaning |
|---|---|
| `module` | screen module name (default `traxx_renderer`) |
| `region` | `full`, a screen id of the module from `web/screens.mjs`, or `x,y,w,h` in display units |
| `scale` | canvas pixels per display unit, canvas stretched by CSS; default (or `fit`): sized to the window, see "Sharpness" |
| `block` | capture block (needed if the session has several) |
| `from`, `to` | capture ms; records before `from` are sent at once (minus pyscreen snapshots); `to` stops there and disables looping |
| `speed` | playback rate (default 1) |
| `loop=0` | don't loop (default loops) |
| `status=0` | hide the status line, controls and notices |
| `feed` | `live` (`/feed/live`), `capture` (`/feed/capture`) or a record stream URL; default: the server's, see "Which feed a page uses" |
| `maxtex` | pretend `MAX_TEXTURE_SIZE` is lower (tests atlas downsampling) |
| `input` | `1` forwards touches to the module, `tap` ignores swipes (see [input.md](input.md)); off by default |

`web/cohost.html` runs `evc` + `dmi` in the page with touch input and no
capture (parameters in [input.md](input.md)).

## Live relay

Mirrors the running game: memtap follows the instrumented module in the game
(see [capture.md](capture.md) for building and swapping it in, and the safety
rules) and the server follows memtap's files. Neither writes to the game.
`mise run live` (or `live:lan`) does all of it, including the swap and the
restore at the end: [capture.md](capture.md#one-command-mise-run-live).

```powershell
.\tools\memtap.ps1                                 # in the game's cab; writes captures\<session>
node server/main.mjs --live captures               # follows the newest session
# open http://127.0.0.1:8080/   (picker; each module gets its own block)
#      http://127.0.0.1:8080/web/view.html?screens=dmi:dmi
#      http://127.0.0.1:8080/web/index.html?module=dmi&region=dmi
```

- `--live` takes a session folder or a folder of sessions; with the latter,
  each request follows the newest session (memtap names them by time).
- **Block choice:** `block` (part of the address) narrows it; otherwise the
  block for the page's `module` (the page always sends it): blocks whose `open`
  records carry the module's own tag (`DMI_`, `EVC_`, else `DIS_` for pyscreen
  screens) come first, then the most recently written. Blocks without open
  records (older builds) can match any module.
- **Late join:** a new client gets the block's history at once (prologue, then
  up to 32 MiB of the ring file, without the records the ring repeats from the
  prologue (matched by content, as `blockRecords()` does), merged in time
  order, and only the last pyscreen snapshot per socket), so a fresh guest
  catches up (schema, ETCS join burst and DMI state), then a live-edge record
  (kind 9, `LIVE_EDGE` in `src/tap.mjs`), then the records as memtap appends
  them (polled every 30 ms). memtap re-saves a prologue as it fills up, so the
  schema is there even if memtap started before the cab.
- **The page shows only the live state** (`JoinGate` in `web/feed.mjs`): the
  guest receives the history like any records and draws, but its frames are
  not shown; the page shows the frame of the first step after the live edge
  (the whole history delivered) and everything after it. Until then the
  screen stays black and the status line says `catching up`. Before, the
  history played on screen: a 36WEd DMI session of 22 MB (26k records, 23
  minutes, block `1e28c955e60-2` of `20261203-150934`) took 2.5 s to catch
  up on localhost (headless Edge), drawn as about 7 frames 2048 records apart, the
  DMI clock running from 09:23 to 09:36 before the live state (measured with
  `tools/fake_memtap.mjs ... --block 1e28c955e60-2 --from 6380000`). The catch-up
  still takes that long (now behind a black screen), longer on a tablet over
  Wi-Fi (the history's bytes). Capture feeds are shown from the start.
- **Takeover:** when the block's ring file has stopped growing for 3 s and
  another block (cab reloaded, new memtap session) would now be picked, the
  stream ends; the page then polls `/feed/live/blocks` every 2 s and reloads
  once a block is there, so the guest starts fresh. The same happens when the
  server is unreachable or has no block yet.
- Testing without the game: `tools/fake_memtap.mjs` writes a session from a
  capture in real time (E186), and `tools/ring_host.mjs` + `memtap.ps1
  -ProcessId` run the real capture path on dmi + evc (see [capture.md](capture.md#offline-test-of-the-capture-path)).

### From the proxy DLL (the app's relay)

The app (`simrail-cabview.exe`: the window, or `simrail-cabview serve
[--hook host:port] [--inject]`, [release.md](release.md#the-command-line))
feeds `/feed/live` from the proxy runtime DLL's stream
([bus-hook.md](bus-hook.md)) instead of memtap's files: no instrumented
module, no memtap. Pages are the same as with the Node server (`feed=live`,
the default). Code in `native/cabview-app/src`: `relay.rs` (the logic, no
sockets or clocks, unit-tested), `hook.rs` (connection, page streams),
`server.rs` (routes). Until 0.2.0 this was `node server/main.mjs --hook`
(`server/hook-stream.mjs`); the Rust relay is a port of it with its tests,
and the Node server has no `--hook` any more.

- **Address:** `--hook host:port` is used as given. Without one, every
  connection attempt looks up the port the DLL published
  (`find_hook()` in `discovery.rs`, [bus-hook.md](bus-hook.md#stream-and-commands)), so a
  restarted game on another port is followed; with none published, the
  preferred port (`SIMRAIL_HOOK_PORT`, 8765). A listener whose first bytes
  aren't SRTP records, or that sends nothing for 5 s, is dropped and
  retried (logged once per address). `/feed/live/blocks` shows the current
  address in `hook`.
- **Connection:** the relay connects at start and retries every 2 s while
  the DLL isn't up (game not started) and after it goes away; until then
  `/feed/live` answers 404 `waiting for game: ...`, which the page shows in
  its status line while it polls `/feed/live/blocks` and reloads once a
  channel is there. A dropped connection ends every stream the same way.
- **Translation** (`Translator`): the DLL records each message once, at
  its send. For the page's module the relay takes its channels and own tags
  in the order the module opens its sockets, which are the fresh guest's
  socket handles 1, 2, ... (`sockets_of()`): `dmi` = `evc_dmi`/`DMI_`;
  `traxx_renderer`, `36wed`, `dragon2` = `pyscreen`/`DIS_`, `io`/`PNL_`;
  other modules `pyscreen`/`DIS_`. A message becomes a received record
  (kind 3) on that socket if it is a broadcast from another peer, a
  broadcast_tid to the own tag, or a send_to the module's index. The index
  is learned from the first message sent with the own tag on the first
  channel; until then a send_to any index that hasn't sent or joined with
  another tag counts. The DLL's joins and leaves (kinds 10/11) become joins
  and leaves (kind 1/2) of the other peers (one with the own tag only once
  the index is known: it may be the module itself, and Unity's `DMI_` on
  `evc_dmi` never sends). A sender not seen joining (older DLL) gets a
  synthesized join before its first message (the DMI only accepts an
  `EVC_` peer that joined).
- **Channel choice:** of the channels with the module's first channel name,
  the busiest in the last 5-10 s, then the one with the latest message, then
  the newest. In the game every cab end and radio has its own environment
  with its own `pyscreen` (the Impuls: four, `io` in two), and only the
  active one has traffic. When the DLL names instances, the candidates are
  those in the environments of the module's instances (a radio gets its own
  quiet `pyscreen`, not the main screen's busy one), if any is there.
  `io` is the `io` of the same environment (the
  DLL's open record peer); with an older DLL (peer 0) the first `io` opened
  after that `pyscreen`, else the newest. `block=<channel id>` pins the channel, `block=<id>:<index>` also
  the module's index (e.g. `dmi.block=4:13` for one of two DMIs on one
  `evc_dmi`). `/feed/live/blocks` lists the channels (id, name, `unnamed`
  original name, `env`, open order, message count, `active` = messages in
  the last 5-10 s, history bytes) and the pick.
- **Loaded modules:** `/feed/live/loaded` answers `{ hook, connected, known,
  late, modules }` (`hook`: true from the app; the Node server answers
  `hook: false` with nothing known), one entry per instance whose module the DLL named (instance
  records, [bus-hook.md](bus-hook.md#stream-and-commands)): `instance`,
  `module`, `env`, `channels` (those of its environment, else the ones the
  channel choice above gives it; `id`, `name`, `active`) and `active` (any
  of them had traffic in the last 5-10 s), active ones first. `known` is
  false from the Node server, before a cab, and with an older DLL. `late` is
  true while nothing is known and the DLL attached after the game had loaded
  its runtime (hello `hook late`) without seeing a named instance since
  (`Relay::late`; a cab reload clears it): the cab's start-up messages
  and module names were missed and nothing can replay them.
- **Unnamed channels:** a channel named before the hook attached comes as
  `?0x<core>`. The relay keeps its history like the others and names it at
  the first message whose sender tag or broadcast_tid target says what it
  is: `DMI_` = `evc_dmi`, `SRV_` = `evc_sim`, `DIS_`/`SRC_` = `pyscreen`,
  `PNL_` = `io` (Unity's `SIM_` is on both `io` and `evc_sim`, so it says
  nothing; `evc_logging` and `rbc_*` stay unnamed). A late hook still misses
  the EVC's start-up messages: reload the cab if the DMI stays blank.
- **Late join:** per `pyscreen`, `io` and `evc_dmi` channel the relay keeps
  each sending socket's join and first 128 KiB of messages (schema, ETCS
  start-up, like memtap's prologue; dropped with everything else of it when
  the socket leaves or a new one with its tag replaces it) and the last
  32 MiB (`io` runs ~800 KiB/s, so ~40 s of it). On `io` it also keeps,
  apart from that, the last message per 36wed cab message id
  (`Physics_Output_General@error_code` non-zero, found by name in the io
  schema; at most 256, dropped with the sender or the channel): the
  message list is built from short pulses that the tail soon loses
  ([protocol-pyscreen.md](protocol-pyscreen.md#io-36wed)). A client gets
  them translated in time order with only the last snapshot (type 2) per
  socket, the snapshots last and by socket (pyscreen first: 36wed ignores
  io codes until it has a pyscreen state) and the kept `io` code messages
  in time order just before the last `io` state, then the live edge (kind
  9), then live records. The DLL gives a connecting relay the same per
  socket: its current members' joins and first 128 KiB of sends (between `history`
  and `live` records, original timers; not counted as activity), so the
  schema and the EVC's on-join commands are there when the server starts
  after the cab. With an older DLL the history starts when the relay
  connects. The DLL keeps no cab message codes past those 128 KiB, so a
  relay that connects after the cab load misses the messages raised before
  (at cab load: within the first 128 KiB, so usually there).
- **Takeover:** a stream ends when one of its channels is reopened (the DLL
  reuses an id for a new router), or when its own has been quiet for 3 s and
  another would be picked (cab reloaded, driver changed cab end); the page
  then reconnects to the new pick. A channel with traffic is never left, so
  two busy ones don't flap.
- **Commands:** `POST /hook/cmd` with `--inject` (the window's Inject): the body is one or more
  command lines (`join`, `send`, `leave`, `input`, `tap`, bus-hook.md),
  forwarded to the DLL as they are and logged (`hook cmd: ...`, one line
  per POST). Only from this computer unless `--lan`; the
  request needs an `X-Cabview` header (a cross-site page can't send one
  without a preflight, which the server doesn't answer). 202 queued, 400
  not a command, 403 not allowed, 503 not connected. `/feed/default` says
  `inject: true` then, and the view sends taps on a live DMI as `tap dmi x
  y` and gives the page's DMI the same tap (input.md "Into the game").

  ```powershell
  curl.exe -X POST -H "X-Cabview: 1" --data-binary "send evc_dmi EVC_ 6869" http://127.0.0.1:8080/hook/cmd
  ```
- **Testing without the game:** `tools/fake_hook.mjs` serves capture blocks
  as hook records (`--silent <name>`: an extra channel without traffic,
  opened last; `--unnamed <name>`: announce it as `?0x<id>`; `--instance
  <module>:<env>`: an instance record; `--switch <s>=<module>:<env>,...`:
  after s seconds the instances are destroyed and these announced, another
  train loaded, empty = no cab). Checked
  (2026-12-15 with the Node relay, headless Edge): the DMI and `36wed:main` render live and
  after a late join from the runs below; rerun with the Rust relay
  (2026-12-16, `fake_hook` as below with `--silent pyscreen --silent
  pyscreen --instance 36wed:1 --instance dmi:2`): `/?layout=grid` shows both live, the picker lists
  36wed and dmi, and a DMI tap reached the fake hook as `tap dmi 0.4987
  0.5000`. `cargo test` covers the same contract against a fake hook
  (`server_tests.rs`).

  ```powershell
  cd native/cabview-app; cargo run -- serve --hook 127.0.0.1:8777 --no-attach --inject --port 8091 | Out-Host
  node tools/fake_hook.mjs C:\Users\nitro\Repositories\simrail-cabview\captures\20261203-150934 --block 1ded8aaa270@490000 --block 1dc7d8190d0-2@5100000 --port 8777
  # like the first live run: two silent pyscreens opened last, evc_dmi unnamed (picks 0,1 and 4, both render)
  node tools/fake_hook.mjs ...same... --silent pyscreen --silent pyscreen --unnamed evc_dmi --port 8777
  # http://127.0.0.1:8091/web/view.html?screens=36wed:main,dmi:dmi
  # loaded modules (2026-12-15): /feed/live/loaded lists 36wed (env 1) and dmi
  # (env 2) active, 36wed (256) and koliber (257) idle; the picker shows
  # 36wed, dmi, then koliber (data-active="false"), no E186
  node tools/fake_hook.mjs ...same... --silent pyscreen --silent pyscreen --instance 36wed:1 --instance dmi:2 --instance 36wed:256 --instance koliber:257 --port 8777
  # current train (2026-12-15): / waits for a cab, shows 36wed:main + dmi:dmi
  # after the first switch, then koliber:radio + koliber:full; the picker reloads too
  node tools/fake_hook.mjs ...same... --silent pyscreen --switch 20=36wed:1,dmi:2 --switch 50=koliber:256 --port 8777
  ```

  and the relay against the real DLL in the offline harness (bus-hook.md).
  Port choice (2026-12-15, harness, proxy and injected mode): with a silent
  listener on the preferred port 18765 the DLL took 18766 and published
  it; the Node relay rejected 18765 ("no records"), found 18766, followed the
  second harness run (new pid) and deleted the dead one's file. The Rust
  relay (2026-12-16) found the harness's published port and followed it to
  the end of the run; the silent-listener case is covered by `cargo test`
  (a rejection per address, a new lookup per attempt), not rerun with the
  harness.
- **Not solved:** instances in different environments are told apart by
  their environment, but several instances on one channel (two DMIs on
  `evc_dmi`) only by index (`block`); two pyscreen screens on one
  `pyscreen` channel would both get every send_to while their index is
  unknown. A page shows one instance per module (the busiest).

## Network and safety

`--port` (8080) is a preference: if it is taken the server tries the next 9,
then any free port, and prints the URL it got (the Node server: `listening`,
exported by `server/main.mjs`, resolves to that port; the app: the `On this
PC:` log line and the window). Both bind to **127.0.0.1**. `--lan` (the
window's LAN) binds to all interfaces so a
tablet on the same network can open `http://<pc-ip>:<port>/`; there is no
authentication, so use it only on a trusted network. Windows Firewall allow
rules are per program path (`simrail-cabview.exe`, or `node.exe`); if the tablet can't connect, allow the port on the
private profile (admin PowerShell):

```powershell
New-NetFirewallRule -DisplayName "simrail-cabview 8080" -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow -Profile Private
```

The servers only serve `web/` and `src/` (from the repo; the app embeds
them), and the game's modules and files read-only. Every file route
resolves paths with `inside()` and refuses anything outside its root (the
app: any `..`, drive or root component); module names must match
`[a-z0-9_]+`.

## How it fits together

| Route | Serves |
|---|---|
| `/game/module/<name>.wasm` | the module from `screens/` |
| `/game/file/<name>/<path>` | a module file from its roots (`res/`, or `etcs/` first for dmi/evc) |
| `/feed/capture?block&from&to&speed&loop` | one capture block's received records as a paced tap-record stream (`server/capture-stream.mjs`) |
| `/feed/live?block&module` | Node `--live`: the live block's history, then its new records as memtap writes them (`server/live-stream.mjs`); the app: the module's channels from the DLL (the hook relay above) |
| `/feed/live/blocks?block&module` | JSON: Node: the followed session, its blocks (`tags` from open records, size, mtime) and the block `/feed/live` would pick; the app: connection, channels and the pick |
| `/feed/live/loaded` | JSON: the modules the game loaded (the app), each with its channels and `active`, active first |
| `POST /hook/cmd` | the app with `--inject`: command lines for the DLL |
| `/feed/default` | JSON `{ feed, live, capture }` (the app adds `inject`): the feed of pages without `feed` (`live` unless only `--capture`), and which feeds the server has |
| `/web/...`, `/src/...` | the pages and the shared host code |
| `/` | redirect to `/web/view.html` (query kept): the current train, else the picker |

`read_file` is synchronous, so the page (`web/files.mjs`) fetches a file the
module asks for with a synchronous XHR and caches it. It keeps the paths each
module read in `localStorage` and, on the next load, fetches them in parallel
while the module compiles, so only a module's first load in a browser waits
on one request per file (dragon2 reads 217 at start-up: 0.5 s on localhost,
3.8 s at 10 ms latency, then 0.33 s / 0.87 s). The page (`web/main.mjs`)
compiles the module and starts it with a `ManualClock`, a private `Bus` and the
`WebGLRenderer` as texture store and presenter. Records from the stream go
through `Feed.push()` (queue only); each animation frame calls
`step(clock, [screen], dt)` (dt clamped to 250 ms), which fires timers,
delivers queued records and requests one frame; between two `io` messages
`BaseAbi.pump()` runs a guest frame of its own, as the game sends `io` once
per frame and 36wed reads it in its frame (a one-message event is lost
otherwise, [protocol-pyscreen.md](protocol-pyscreen.md#io-36wed)). The reader waits for the next
frame whenever a socket queue holds half of `QUEUE_LIMIT` (4096), so the burst of
records before `from` isn't dropped; the status line shows `dropped a/b` (queue
overflow / records for unopened sockets) if anything is lost. The feed is an
async iterable of tap records, so the live relay uses the same path
(`readFeed()` in `web/feed.mjs`, which also hands the live edge to the
page's `JoinGate`).

The capture stream paces records by their timer at `speed`, shortens gaps over
250 ms (the prologue-to-ring gap), and loops unless `loop=0` or `to` is given.
It removes its `drain`/`close` listeners after each backpressure wait.

The renderer samples bitmap quads at `abs(uv)` with `highp` UVs. If
`MAX_TEXTURE_SIZE` is below the atlas height it halves the atlas (see
[backlog.md](backlog.md)). A lost WebGL context reloads the page once restored.

### Sharpness

The screen is drawn at the resolution it is shown at. The canvas's backing
store is its CSS box in device pixels (`web/fit.mjs`: a ResizeObserver on
`device-pixel-content-box`, else CSS size x `devicePixelRatio`), and
`WebGLRenderer.draw(draw, view, scale, frame)` draws the region at the
largest scale that fits, centred on whole pixels, with a black letterbox in
the canvas. The browser then shows the canvas 1:1. `index.html`, `view.html`
and `cohost.html` do this unless `scale` is a number.

Before (canvas = region x `scale`, default 1, stretched by `object-fit:
contain`), the 640x480 DMI was rendered at 640x480 and the browser
upscaled it bilinearly, by 2.08 in a 1600x1000 window and 4.17 on a 2x
display of the same size. That was the soft text. The dmi glyphs are also
stored at more than one texel per display unit (about 1.9 vertically and
3.75 horizontally: 2x horizontal oversampling), so at 640x480 LINEAR
filtering minified them as well. Measured on the 36WEd DMI (capture
20261203-135454, block 1de89345e60, `from=760000`), 1600x1000 window, headless
Edge: the largest step between neighbouring pixels in a text crop went from
about 0.50 of the text contrast to 0.70-1.0, and mid-tone pixels per ink
pixel from 1.1-1.8 to 0.6-0.8. At `devicePixelRatio` 2 the screenshot is
identical to the one at 1 with the same device pixels.

Sizing the canvas element to the region's size instead isn't 1:1 when that
size is a fractional CSS pixel (666.5 CSS px at ratio 2): Chrome resamples
it.

Bitmaps (`draw_image` quads, negative UVs) are one texel per display unit and
packed edge to edge in the atlas. Magnified, plain LINEAR blurs them and
blends the neighbouring bitmap into the quad's edge pixels: a faint frame
around icons. So the shader samples them "sharp bilinear" (each texel solid,
blended only within a canvas pixel of a texel edge) and keeps the sample half
a texel inside the quad's UV rect (a per-vertex attribute from
`bitmapRects()`). Glyphs and fills are sampled with plain LINEAR. At
`scale` 1 or below, bitmaps are sampled as before.
`bitmapRects()` walks the indices by triangle, not in fixed groups of 6: a
draw command also holds lone triangles (needle tips, arrows), and after one
the 6-groups straddled a bitmap quad and a glyph quad. Their mixed UV rects
clamped the samples onto a band: the E186 clock and dials came out as
diagonal lines of mirrored labels with a grey smear (Dragon2 too).

DevTools device emulation (`Emulation.setDeviceMetricsOverride`) reports the
device-pixel box in CSS pixels; `fit.mjs` falls back to CSS size x
`devicePixelRatio` when the two disagree. `tools/screenshot.mjs --dpr` also
starts Edge with `--force-device-scale-factor`, so it renders at the real
ratio.

## Checking against the Node harness

```powershell
$screens = "E:\SteamLibrary\steamapps\common\SimRail\SimRail_Data\StreamingAssets\screens"   # or SIMRAIL_SCREENS
$env:REPLAY = "captures\20261203-033154"; $env:REPLAY_N = 3000; $env:REPLAY_EVERY = 10; $env:REPLAY_FROM = 40000
$env:PNG = "build/harness.png"; $env:PNG_SCALE = 1
node src/probe.mjs "$screens\traxx_renderer.wasm"
# the 3000th message after from=40000 has timer 75093 in that capture
node server/main.mjs --capture captures\20261203-033154      # in another shell
node tools/screenshot.mjs "http://127.0.0.1:8080/web/index.html?from=40000&to=75093&speed=10&loop=0&status=0&scale=1" build/browser.png --size 2048x2048 --wait 9000
```

In headless Edge (SwiftShader WebGL) the two match except for anti-aliased
edges (about 0.1% of pixels differ by more than 8/255, from LINEAR vs nearest
texture filtering). Give `scale=1` (or a window the size of the display) so
the browser renders at the harness's resolution. `tools/screenshot.mjs` kills its Edge process tree and
removes its temporary profile when done; stop the server yourself.

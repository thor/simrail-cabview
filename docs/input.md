# Tablet input

Two kinds of input reach SimRail's cab screens, and they take different routes:

- **Touch on a screen** (ETCS DMI on touch-screen series such as 36WEd):
  `simrail_ui_v1` `on_input_event`, handled by the module itself. Works in the
  browser view now (below).
- **Cab buttons** (the E186's soft keys `F1`.. around its screens, the cab's
  ack button, ...): the game's input system, not the bus and not the module.
  Not implemented; findings and a design below.

## Touch in the browser (`web/input.mjs`)

`attachInput(canvas, screen, { view, scale, origin, draw, mode, slop, holdMs, onGesture })`
turns pointer events on the canvas into `ui.input(type, x, y)` (0 press,
2 move, 1 release; normalized over the module's display, y up; see
[host-abi.md](host-abi.md)).

- **Mapping** (`toModule()`, unit tests in `web/input.test.mjs`,
  `node --test web/`): client point minus the `object-fit: contain`
  letterbox, divided by the CSS-to-canvas factor, minus `origin` (where the
  renderer put the view inside the canvas, its own letterbox; `scale` and
  `origin` may be functions, as the pages pass `() => renderer.scale` and
  `() => renderer.origin`) gives canvas pixels;
  `view.x + px / scale` gives display units (the renderer projects the same
  way); divided by the display size from the last frame (`displayPos`,
  `displaySize`) and flipped gives module coordinates. `devicePixelRatio`
  cancels out (client and rect are both CSS pixels). Presses outside the drawn
  region (the letterbox) are ignored.
- **Delivery**: handlers only queue (moves coalesce). `flush()` is called from
  `step()`'s `beforeFrame`, the same safe point `src/cohost.mjs` uses, and
  delivers at most one press or release per frame, so the module draws between
  a press and its release (the DMI processes input in its frame loop). If the
  module has no input listener yet, the event waits for the next frame.
- **Modes**: `direct` sends press on `pointerdown`. `tap` holds the press back:
  released within `slop` (10 CSS px) = tap (press + release), held for `holdMs`
  (250) = long press (press, then moves and release as in direct; needed for
  the 2 s SR acknowledgement), moved past `slop` first = gesture: nothing
  reaches the module and `onGesture(event)` lets the caller (the swipe view)
  take over. `cancel()` aborts an active press with a release off-screen
  (`-1, -1`), which triggers no button. Only the first pointer is tracked.
- The canvas gets `touch-action: none` and no selection/callout (Safari).

Pages:

- `web/index.html?...&input=1` (or `input=tap`): the capture view. Mirrored
  screens are read-only by default. In a pure mirror (capture replay of
  `evc_dmi`) the DMI's outgoing commands go nowhere: local things react (key
  entry in a window, e.g. the Brightness `+` key in the 36WEd capture), but
  windows the EVC opens or closes don't change.
- `web/cohost.html?serie=36WEd&input=direct&scale=1&sim=ms:stmt|...`: `evc` +
  `dmi` in the page, on one bus and clock like `src/cohost.mjs`, with a sim
  peer that sends `serie` and the local `wall_clock_time` every second. Fully
  interactive start of mission (Driver ID, Level, Train data, ...), no capture
  needed. The cab's ack button is `sim=...:ackButton=1|...:ackButton=0`.

Checked in headless Edge with `tools/screenshot.mjs --touch` (DevTools touch
events, so real pointer events): on `cohost.html?scale=1.5` in a letterboxed
1000x600 window, tapping `1`, `2`, Enter entered Driver ID 12 and opened the
Level window ("Driver ID entered"); with `input=tap`, a drag across the keypad
entered nothing while a tap and a long press did; in the 36WEd mirror two taps
on `+` changed the Brightness field from 50 to 70.

### Into the game

With the hook and `server/main.mjs --hook --inject` (the exe:
the app window's Inject setting, `simrail-cabview-cli start --inject`; off by default), a tap on a live DMI or Impuls 2
cab screen (`dmi`, `36wed`: `GAME_INPUT` in `web/view.mjs`, `cabview.onTap`)
also goes to the game: `gameTap()`
(`web/input.mjs`) turns the display point into module coordinates and
`sendGameTap()` posts one `tap <module> x y` to `/hook/cmd` (header `X-Cabview`;
the server logs each POST as `hook cmd: ...`). The DLL picks that module's
instance the game draws, the active cab's, and injects the press and, 6
`run()`s later, the release, one tap at a time
([bus-hook.md](bus-hook.md#stream-and-commands)). No moves. The display point is in the
module's whole-sheet coordinates (`clientToRegion()` adds the shown
region's offset), so a tap on a cropped screen lands in its slot of the
sheet (`web/input.test.mjs`).

Not the Dragon2: `dragon2` ignores input (its own code has no ImGui window
or button and reads no mouse state; taps on its TDD keys changed nothing
offline, worklog), and the TDD page follows the sim's `menuposition`, so
the game handles those keys itself and `tap dragon2` would reach nothing.
Not the Pendolino either: `pendolino` opens only `pyscreen` (no `io`),
calls no `InvisibleButton`, and taps changed nothing offline (worklog);
its pages follow the sim's `menuposition` / `menuposition1`. 36wed's touch
route in the game is the cab's `Pyscreen` component (IL2CPP fields
`touchScreen`, `lastEv`, `pressed`), which feeds the module's
`on_input_event`.

The same tap goes to the page's own module (`ui.input`, `localTap()`: press,
release in the next frame, `flushInput()`), so
state the module keeps itself (DMI keypad digits being entered, menu
navigation, the planning scale; the 36wed's menu pages such as TEMPOMAT)
shows in the browser too; what the EVC answers arrives through the relay as
before.

The page's release must come before that answer. In the Train data window a
tap on a field's data area accepts it on **release** (the DMI sends
`ValidateEntryField`), and the selection moves to the next field only when
the EVC answers (`json({"ValidateEntryField":{...,"TechnicalRange":true,...}})`);
a release on a field that isn't selected selects it. With the page holding
its tap 6 frames like the DLL (2026-12-16, one release), the game DMI's
answer came through the relay mid-hold, the page moved on to Brake
percentage, and its late release on Length took it back. Offline repro,
`node tools/dmi_mirror_tap.mjs` (a game DMI with the EVC, a page DMI fed
the EVC's messages `LATENCY` ms later; game hold 2 frames, relay 30 ms,
60 fps): page hold 1, 2 or 3 frames ends on Brake percentage like the game,
6 frames goes to Brake percentage at frame 4 and back to Length at frame 6.
The DLL's 6-run hold stays: the game DMI's own answer comes only after its
release. (With the 1-frame hold the browser once missed a tap the game
took; not reproduced.) Its own bus
sends stay on the page (its `Bus` is local; the relay only reads). Risk:
the two DMIs can drift apart, since nothing syncs their local state: a tap
that one of them misses (the page's DMI was still catching up, the game
dropped it, a tap went to the other cab end's DMI) leaves them different
until the EVC redraws the window. Reload the page to start over from the
game's traffic.

**Long press.** A press held at least 500 ms (`LONG_PRESS`, `holdOf()` in
`web/input.mjs`; the gesture reports how long it lasted, `web/swipe.mjs`) is
sent as `tap <module> x y <ms>`, the measured hold capped at 5000 ms (the
server's command check and the DLL refuse more): the DLL presses at once and
releases at the first `run()` `ms` after the press. The page's module gets
the same hold (`localTap(x, y, ms)`: press, a `[WAIT, ms]` entry on the host
clock, release). Shorter presses stay the plain tap above (a 300 to 400 ms
hold made the keypad auto-repeat). The whole press is sent on release, so the
game sees it after the finger lifted: hold 2 s on the tablet, the game holds
another 2 s. One command per press keeps the DLL's timing (the two-request
press/release of the first runs came late and interleaved, below).

Which DMI buttons need it: the delay-type ones, validated on release only
after a 2000 ms hold ([protocol-etcs.md](protocol-etcs.md), "Timing"). Offline
with cohost (36WEd, Driver ID 12, Level 1, main menu, Shunting at DMI pixel
410,220): a tap and a 1900 ms hold send nothing, 2050 and 2500 ms send
`Shunting()` on release and the EVC answers `CurrentMode=4` (SH). The SR
acknowledgement (C1) is the other one tested; per the ERA DMI spec Non
Leading and Maintain Shunting are delay type too (not tested). The DMI sends
on release, so the EVC's answer still comes after the page's release (the
page presses first; the game only once the command got there).
`KEY=sh HOLD=2100 node tools/dmi_mirror_tap.mjs`: the game DMI sends
`Shunting()` at release, the page follows through the relay, and both DMIs
end with the same picture; `HOLD=1500` sends nothing; `HOLD=800` on the
Train data Length field moves both to Brake percentage, like a tap.

First in-game runs (2026-12-15, Impuls 2) with the older two-request tap
(`input dmi 0`, then `input dmi 1` 150 ms later from the page): taps
reached the drawn DMI, but releases came late or interleaved
(press, press, release when tapping fast; holds of 300 to 400 ms) and the
keypad auto-repeated; in the first run all releases were held back for
minutes ([worklog](worklog.md)). Hence `tap`: the DLL times the release.
Test plan: [bus-hook.md](bus-hook.md#input-in-the-game-test-plan).

## E186 cab-screen buttons

The E186 soft keys aren't bus traffic (the `io` socket and outgoing traffic of
`traxx_renderer` were empty in the E186 captures; see
[architecture.md](architecture.md)); they are inputs of the train's physics,
named like `physics_input_traxx_e186/display1_F1`. The renderer does register
an `on_input_event` listener, but a grid of 625 taps over the whole sheet
(offline, no pyscreen state) produced no outgoing traffic or log output, so
touch on the module itself is not a route.

### Which display keys are MQTT inputs (per train)

When a train loads, the game log
(`%USERPROFILE%\AppData\LocalLow\SimKol\SimRail\logs\SimRail_log_*.txt`)
lists every MQTT topic it subscribes, `Client SimRail-... subscribed to
physics_input_<train>/<name>`, after `RailStockResourceManager loading
prefab Prefabs/Vehicles/...`. The IL2CPP metadata
(`SimRail_Data/il2cpp_data/Metadata/global-metadata.dat`, v29) has each
train's input enum `Physics_Input_<train>`; an enum member is not always a
topic, and topic names may differ (ED250 `corridorlight` is the topic
`corridor_light`). Both read only; nothing was published. Log
`SimRail_log_2026-12-16_00-12-24.txt`:

| Train (log lines) | Display keys as MQTT topics | Not topics |
|---|---|---|
| E186 (`Traxx/E186-133`, from 2449; keys 2509-2534) | `physics_input_traxx_e186/display1_F1`..`F9`, `F0`, `display1_display_aus`, `_lang`, `_info`, `_storung`, `_v0`, `_v1`, `_helligkeit`, `_invers`, `_ud`, `_c`, `_up`, `_down`, `_enter`, `_dot` | |
| Dragon2 (`Dragon2/E6ACTa-014`, 1611-1713) | none. Its 22 `physics_input_e6act/*` topics: `airtight_test_rq`, `hvac_rq`, `traction_change_rq`, `ed_enable_rq`, `abs_enable_rq`, `tcu_1/2_enable_rq`, `motor_1..6_enable_rq`, `power_limit_rq`, `speed_ctrl_rq`, `activation_handle`, `dashboard_light_secondary`, `electric_bus_button`, `brake_regime`, `dashboard_light_intensity`, `shp_test`, `disable_shp` (plus `physics_input_general/*`) | TDD 1/2, KOMUNIKATY, PPOŻ, brightness, keypad, page keys: no input at all; `distance_measure_rq` (ODLICZ METRY) is in `Physics_Input_E6ACT` but no topic; `menuposition`, `menuposition1/2`, `screen_brightness` are cab controller state, `tdd_tab` a field of `E6ACT_Controller` |
| ED250 (`Pendolino/ED250-001 Variant`, 3267; topics 3340-3686) | none. Its 54 `physics_input_ed250/*` topics are cab switches (`door_*`, `disable_*`, lights, heating, `shp_button`, `reset_controller`, ...), plus `physics_input_general/*` (radio: `radio_channel_change`, `radio_channel_set`, `radio_volume_set`, ...) | `display1_F1`..`F0`, `display2_F1`..`F0`, `radio_toggle`, `display4_invers`, `lzb_befehl/frei/wachs`, `info_*`, `fault_*` are `Physics_Input_ED250` members (metadata field entries 17299-17400) but no topics; the same `display1/2_F*` names are also state fields of the ED250's controller class (next to `screenmode`, `RadioResetTimer`) |

So only the E186's display keys can be pressed from outside the cab today.
The ED250's two F0..F9 rows exist in the game but not on MQTT; which of
`display1`/`display2` is the upper screen isn't known (the module's upper
page follows `menuposition1`, the lower `menuposition`). The radio of the
ED250 (and the other trains) has general topics (`radio_channel_*`,
`radio_volume_set`).

Routes for a tablet, best first:

1. **SimRail's built-in MQTT "external input"** (Options -> Control -> External
   input). While a session runs the game hosts an MQTT 3.1.1 broker on
   `127.0.0.1:1883`, no authentication. Input topics are
   `<category lowercased>/<field>`, e.g. `physics_input_general/drive_handle`,
   `physics_input_traxx_e186/...`; publishing a raw little-endian float32 sets
   the input. `request_topics` (payload `all` or a prefix) answers on
   `request_topics_response` with JSON `Inputs` / `Outputs`; messages from the
   game start with a type byte (`0x01` + float32, `0x02` + string); input
   changes are not published, only listed on request. Momentary buttons are
   driven by a press value then a release value. Sources: the official wiki page
   <https://wiki.simrail.eu/en/MQTT/Introduction> (JavaScript-rendered, not
   readable by our fetch), and two community clients that document the same
   protocol: <https://github.com/ValeriyRadchenko/SimRail-MQTT>,
   <https://github.com/sohowaty/simrail-streamdeck>.
   The E186 soft keys are MQTT inputs: the game log lists them as
   subscribed topics (below). Still to try: publish 1.0 / 0.0 and watch
   the screen.
2. **Keyboard emulation** (what RailBridge and most home-built controllers do;
   <https://www.trainsimcommunity.com/mods/c3-train-sim-world/c75-utilities/i7626-rail-bridge>,
   <https://forum.simrail.eu/topic/6526-simrail-controller-hardware-weve-built/>):
   only works for actions with a key binding, needs the game window focused,
   and screen soft keys are normally clicked in the cab, not bound. Fallback only.
3. Community web APIs (`@simrail-sdk/api`, the community EDR API) are
   read-only server data (trains, timetables); no cab input.

Design (MQTT): the tablet doesn't talk MQTT; the cab-view server on the PC is
the MQTT client (the broker is bound to 127.0.0.1 anyway).

- Page: a button strip / hit areas per screen (E186 F1..F10 per display) sends
  `press` / `release` for an input name to the server (WebSocket or POST).
- Server: an allow-list per train (`physics_input_traxx_e186/display1_F1`, ...,
  nothing else), publishes float32 LE 1.0 on press and 0.0 on release, and
  releases everything when the tablet disconnects. Off unless started with an
  explicit flag, and only with `--lan` on a trusted network.
- The current train comes from `request_topics` (the `physics_input_<loco>/`
  prefix) or the live feed, which also picks the region table.
- The same channel could carry the ETCS ack button if the game exposes it as an
  input (`physics_input_general/etcs_ack_button` is subscribed for the ED250
  and the others in the 2026-12-16 log).

Recommendation (2026-12-16): the allow-list would hold the E186's
`display1_*` keys only, drawn as hit areas around its screen in the view;
the ED250 and Dragon2 display keys are not MQTT inputs, so they can't join
it. Not planned while the E186 is the only train it serves (user decision:
build it only if the ED250 can use it too). Recheck when a game update
adds topics: load the train and search the log for its `physics_input_`
lines.

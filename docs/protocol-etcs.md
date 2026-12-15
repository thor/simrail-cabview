# ETCS: `evc_sim` and `evc_dmi`

The ETCS pair: `evc.wasm` (logic, no UI) and `dmi.wasm` (display, 640x480).
Both are SimRail builds of the open-source cesarBLG ETCS EVC/DMI
(github.com/cesarBLG/ETCS, **MPL-2.0**) with its ORserver text bus (function
names `ORserver::Server`, `ParameterManager`, `parseData`, `write_command`).
Nothing of it is copied here; upstream file references below are for reading,
and SimRail's build matches them where checked. Both read files from
`screens/etcs/` (`config.json`, `orts_server.conf`, ...).

Tools: `src/cohost.mjs` (run both), `src/mirror.mjs` (replay a captured DMI),
`tools/decode_text.mjs`, `tools/dmi_taps.mjs` (see [tools.md](tools.md)).

## `evc_sim` (ORserver)

- One statement per bus message, plain text, no newline.
- Because `etcs/orts_server.conf` is `1`, `evc` hosts the parameter server
  itself on an `SRV_` socket (`orts_start`). Its own ETCS logic is a client
  (`EVC_` socket, opened on `evc_sim` ~50 ms later). Any peer that joins is a
  client; no handshake. On join the server sends the client `register(<name>)`
  for every parameter other clients asked for.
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
  Without `serie` the DMI shows "Train serie not selected!"; without an evc it
  shows "EVC not connected!".
- `speed` is km/h. `wall_clock_time=H:M:S` (upstream
  `EVC/OR_interface/interface.cpp:79-88`; a bare number sets hour, minute and
  second to that number) feeds `Status.WallClockTime` and the time stamps of
  `setMessage`; without it they are 0:00. `ackButton=1`/`0` is the cab's
  acknowledge button (forwarded to the DMI as `ackButton(n)`).
- Per-serie options in `etcs/config.json` change the flow: 36WEd is a touch DMI
  (`MessageWhen*` options make the EVC post "Driver ID entered" etc.,
  `ConstTrainDataValues` leave only Length / Brake percentage / Max speed to
  enter, `AvailableNTC: [26]` = SHP); E186 has `"SoftKeys": true` (buttons
  around the screen) and the full 7-field train data window.
- What the game's sim peer sends and how the RBC connects is in
  [In-game session with the evc](#in-game-session-with-the-evc-capture-20261203-135454-36wed)
  below. As upstream, the EVC reaches its RBC on a separate channel
  (`rbc_<phone>`, peer tag `RBC_`, binary Euroradio messages;
  `EVC/Euroradio/radio_connection.cpp:76-139`) and gets balises from the sim as
  `etcs::telegram=<bit string>` (`EVC/OR_interface/interface.cpp:143-156`)
  located by `distance`.

## `evc_dmi`

One command per message, `name(arg)` (the DMI splits at the first `(` and the
last `)`). The DMI only accepts a peer that joined with tag `EVC_`, resets on
that join, and the EVC re-sends its persistent commands to each DMI on join.

**EVC to DMI** (broadcast_tid `DMI_`; persistent ones send_to on join):

- `json({...})` every 100 ms: `ActiveWindow` and `Status` (below).
- `setVset(f)`, `language(code)`, `setSerie(serie)`, `imperial(0|1)`,
  `ackButton(n)`, `setMessage(...)`, `setRevokeMessage(id)`, `playSinfo()`,
  `stmData(base64)`, `keyF<n>(bool)` / `keyH<n>(bool)`.

**DMI to EVC** (broadcast_tid `EVC_`):

- button commands `TrainData()`, `Level()`, `DriverID()`, `RadioData()`,
  `Start()`, `EnterRBCdata()`, `Brightness()`, `SystemVersion()`,
  `navButton(main|override|spec|settings|dataview)`;
- `json({"DriverSelection": ...})`: `ValidateDataEntry` (with
  `DataInputResult`, `WindowTitle`, `SkipOperationalCheck`; validation adds
  `"Validated":true`), `ValidateEntryField` (one field of a multi-field
  window, `{Label, Value}`; the EVC answers with
  `json({"ValidateEntryField":{..., "TechnicalRange":true, "OperationalRange":true, ...}})`),
  `CloseWindow`, `ModeAcknowledge`, `LevelAcknowledge` (also upstream:
  `MessageAcknowledge` + `MessageId`, `TrackAheadFree`, ...);
- `ackButtonLight(n)`, `stmData(base64)`.

Example: `json({"DataInputResult":{"":"12"},"DriverSelection":"ValidateDataEntry","SkipOperationalCheck":false,"WindowTitle":"Driver ID"})`.

### State json

- `Status.CurrentMode` uses the upstream `Mode` enum: 0 FS, 1 LS, 2 OS, 3 SR,
  4 SH, 5 UN, 6 PS, 7 SL, 8 SB, 9 TR, 10 PT, 11 SF, 12 IS, 13 NP, 14 NL, 15 SN,
  16 RV. `CurrentLevel`: 0-3 = levels 0-3, 4 = NTC (with `CurrentNTC`, 26 =
  SHP), 5 = unknown.
- `ModeAcknowledgement`: the mode waiting for acknowledgement (or null).
  `LevelTransition` `{Level, Acknowledge}`: a level transition announcement
  (acknowledgeable when `Acknowledge` is true). `AllowedAck`: true while
  anything is acknowledgeable. `RadioStatus` 2 = RBC session up. `TextMessages`
  mirrors `setMessage`/`setRevokeMessage`. Speeds (`SpeedMpS`,
  `AllowedSpeedMpS`, `TargetSpeedMpS`) are m/s; also `TargetDistanceM`,
  `SpeedTargets`, `GradientProfile`, `WallClockTime`.
- `ActiveWindow.active`: `driver_window`, `level_window` (`Keys` e.g.
  `["Level 1","Level 2","","","SHP"]`), `menu_main` (`enabled` per button:
  Start, Driver ID, Train Data, Level, Train Running Number, Shunting, Non
  Leading, Maintain Shunting, Radio Data, Exit), `train_data_window`,
  `train_data_validation_window`, `trn_window`, `menu_radio`, `menu_settings`,
  `brightness_window`, `system_version_window`, `default` (main screen); also
  `enabled`, `hour_glass` and `WindowDefinition` (`WindowTitle`, `WindowType`,
  `Inputs`, `DataInputResult`).

### Messages and acknowledgements

- **`setMessage(id,len,text,hour,minute,firstGroup,ack,reason)`**: `len` is
  the text length (the text may contain commas), `firstGroup`/`ack` booleans,
  `reason` 0 so far (upstream `EVC/DMI/text_messages.cpp:41`).
  `setRevokeMessage(id)` removes it (36WEd's informational messages go after
  ~50-60 s).
- **`ackButtonLight(n)`** (DMI to EVC): the cab's ack button lamp: 0 off, 1/2
  alternate every 500 ms (flashing) while `AllowedAck`. Sent from the DMI's
  frame loop (`updateAcks`, upstream `DMI/state/acks.cpp:182-188`).
- **`ackButton(n)`** (EVC to DMI): the cab's ack button, from the sim's
  `ackButton`. The DMI turns it into a press (1) and release (0) of the
  component waiting for acknowledgement (C1 for mode/level), so it follows the
  same rules as a touch.
- **Timing**: a press is validated on release. The SR mode symbol (MO_10) is a
  **delay-type** component: the press must be held >= 2000 ms (its frame
  flashes while held), otherwise the release does nothing (upstream
  `DMI/state/acks.cpp:77`, `DMI/window/window.cpp:36-49`; same 2000 ms constant
  in SimRail's `window::event`). SN and level acknowledgements are not delay
  type. No move events are needed while holding: the DMI re-dispatches the last
  press every frame.

## In-game session (capture `20261203-043012`, 36WEd)

Two DMI blocks (`1aa6ca25e60`, `1ac6ca25e60`), both `dmi.wasm` instances on
`evc_dmi`; the EVC is `EVC_#5`. Peer indices are unique per bus: block `1aa`
sees `DMI_#1`, `EVC_#5`, then `DMI_#7` joining, so it is #6; block `1ac` sees
`DMI_#1`, `EVC_#5`, `DMI_#6`, so it is #7, the one the driver used. `DMI_#1`
joined before the EVC and never sends; it's not one of the two instrumented
modules, most likely the game itself listening (e.g. for `playSinfo()`
sounds). Timeline (`node tools/decode_text.mjs <dir> --changes --block 1ac`,
game ms):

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
broadcasts to tag `DMI_`) but sends nothing, not even `ackButtonLight`. The DMI
only processes input and runs `updateAcks()` from its frame loop
(`present_request`); the game presumably doesn't request frames from the screen
of the unoccupied cab, so that instance parses the state but never writes.

## In-game session with the evc (capture `20261203-135454`, 36WEd)

The first capture with an instrumented `evc` (block `1e28c9390d0`), two DMIs
(`1de89345e60`, `1e089815e60`) and the 36wed cab screens (`1dc894ca270`). The
train goes from SB through SN (SHP) into Level 2 / FS. Game ms 625459 to
971252 (~346 s).

**Sockets of the evc block** (`node tools/decode_text.mjs <dir> "^(evc|rbc)_"`):

| socket | tag, channel | peers |
|---|---|---|
| 0 | `EVC_` `evc_logging` | none |
| 1 | `SRV_` `evc_sim` (the parameter server) | `SIM_#1` (the game), `EVC_#3` (its own client) |
| 2 | `EVC_` `evc_sim` (the ETCS logic as a client) | `SIM_#1`, `SRV_#2` |
| 3 | `EVC_` `evc_dmi` | `DMI_#1` (the game, as in `043012`), `DMI_#2`, `DMI_#3` |
| 4 | `EVC_` `rbc_4847343786` (opened at 783842) | `RBC_#1` |

**What the game sends on `evc_sim`** (socket 1, from `SIM_#1`):

- Every ~508 ms (680 times): `speed`, `distance`, `controller::direction`,
  `pipe_pressure`, `brakecyl_pressure`, `wall_clock_time`, `cruise_speed`,
  `powerSwitch`, `bot_driver`.
- Repeated every ~500 ms during start-up, then once: `etcs::isolated=0`,
  `serie=SimRail/36WEd`, `etcs::data_entry_type=1`; once: `master_key=1`,
  `train_orientation=1`, `language`, `imperial`.
- `etcs::button::ack` (16 times): the cab's ack button.
- `etcs::telegram=<bit string>`: balise telegrams, one per balise of a group,
  all at the same ms (three at 783778, three at 793396, two at 819245, 882761,
  905884). The strings are the full telegram bits (up to 1181 characters).
- `register(...)` for `etcs::level`, `etcs::mode`, `etcs::emergency`,
  `etcs::fullbrake`, `etcs::tractioncutoff`, `etcs::button::ack::light`,
  `etcs::vperm`, `etcs::vrelease`, `etcs::supervision`, `etcs::dtarget`,
  `etcs::vtarget`, `language`, `etcs::releasebrake`: the game reads these back
  (the server sends them to `SIM_#1` as they change).

**State the EVC publishes** (socket 2, broadcast to `SRV_`):

| ms | state |
|---|---|
| 625960 | `etcs::level=5` (unknown), `etcs::mode=13` (NP), `supervision=NoS` |
| 626011 | `etcs::mode=8` (SB) |
| 666398 | `etcs::level=4` (NTC, SHP selected) |
| 709467 | `etcs::mode=15` (SN) |
| 783778 | first balise group (telegrams); the EVC opens `rbc_4847343786` 64 ms later |
| 801930 | `etcs::level=2`, `etcs::mode=0` (FS) |
| 807457 | `supervision=OvS`, back to `NoS` at 812728 |

Besides these, 2324 `noretain(...)` statements (the DMI command mirror and STM
traffic).

**RBC traffic** (socket 4): binary Euroradio messages, first byte
`NID_MESSAGE` (numbers as in ERA Subset-026 chapter 8):

| direction | NID_MESSAGE | count | bytes | first at |
|---|---|---|---|---|
| EVC→RBC | 155 initiation of a communication session | 1 | 10 | 783893 |
| RBC→EVC | 32 configuration determination | 1 | 11 | 783903 |
| EVC→RBC | 159 session established | 1 | 15 | 783944 |
| EVC→RBC | 136 position report | 41 | 24-29 | 783944 |
| EVC→RBC | 146 acknowledgement | 131 | 14 | 783944 |
| RBC→EVC | 24 general message | 73 | 10-53 | 783977 |
| EVC→RBC | 129 validated train data | 1 | 44 | 783994 |
| RBC→EVC | 8 acknowledgement of train data | 1 | 14 | 784014 |
| RBC→EVC | 33 MA with shifted location reference | 56 | 153-170 | 800861 |

The first MA arrives at 800861; FS follows at 801930.

**Decoded** (`node tools/decode_rbc.mjs captures\20261203-135454`; all 318
messages and telegrams pass the length checks):

- Radio header: `L_MESSAGE` counts **bytes**, `L_PACKET` bits. Train-to-track
  messages carry `NID_ENGINE=50000`. Train-to-track packet numbers differ from
  trackside ones (2 = supported versions, 5 = train running number, ...).
- **Balise group 1** (783778, `NID_C=340`, `NID_BG=9164`, 3 balises,
  `M_VERSION=33` = 2.1): gradient (21), SSP (27), national values (3),
  **session management (42)** with `NID_RBC=15653`,
  `NID_RADIO=0x4847343786ffffff` (the BCD phone number: the EVC opens
  `rbc_4847343786` because of it), and linking (5).
- **Balise group 2** (793396, `NID_BG=8550`): gradient, SSP, national values,
  a level 1 MA (12), **level transition order (41)**: Level 2 in 60 m,
  acknowledge within 30 m, alternatives Level 0 and NTC 26 (SHP), linking.
- **Session start**: 155, then 32 (RBC version 33), then 159 (onboard
  versions 17 and 33, i.e. 1.1 and 2.1), then 136 (packet 0: SN, NTC 26,
  15 km/h, LRBG 5579724), then 129 (packet 0, packet 11: length 59 m,
  160 km/h, 12 axles, and TRN 1 in packet 5), then 8. 24s carry national
  values (3), MA request (57) and position report (58) parameters, and later
  level crossings (88). Every RBC message with `M_ACK=1` is acknowledged with
  146 (`T_TRAIN` of the acknowledged message).
- **MA** (message 33, every ~3 s): `Q_SCALE=1`, `D_REF`, then packet 15
  (`V_LOA=0`, one end section ~4.7 km, danger point 100 m, release speed 20
  km/h), 21 (gradients), 27 (SSP from 160 km/h, with 40, 130, 120, 140, 70
  km/h sections) and 68 (track conditions; not decoded field by field).

### Replaying the evc

`src/evc_replay.mjs` hosts a fresh `evc.wasm` and plays the capture's inputs
at their recorded times: the game's statements on `evc_sim` (as `SIM_` to
`SRV_`), the driver's DMI commands on `evc_dmi` (as `DMI_`) and, once the evc
opens `rbc_<phone>`, the RBC's messages (as `RBC_`). Its clock starts at the
capture's first evc record, so `T_TRAIN` lines up with the recorded RBC
replies (`T_TRAIN` = module ms / 10).

```powershell
$env:PNG_AT = "790000,812000"   # optional: also host dmi.wasm and save frames (OUT, default build/evc_replay)
node src/evc_replay.mjs captures\20261203-135454   # ~2 s; UNTIL, FRAME_MS (10)
```

Result: the replayed EVC opens `rbc_4847343786` at 783859 (capture 783842)
and publishes the same level/mode sequence within ~40 ms, including
**Level 2 / FS at 801909** (capture 801930). It sends 174 RBC messages (capture 175):
per `NID_MESSAGE` 129, 146 (131), 155 and 159 match, 136 is 40 of 41. The
order of messages sent within a few tens of ms differs: from #8 on with
`FRAME_MS=10`, from #4 (129 and a 146 swapped) with `FRAME_MS=1`, so only
14-16 are byte-identical. The order depends on the host's step, so it is not
a capture fault: `node tools/check_capture.mjs <session> --block 1e28` finds
the evc ring clean (no resyncs, reversals or ring duplicates, largest gap
305 ms, the ~508 ms sim cadence unbroken). Before the sparse-prologue fix
([worklog.md](worklog.md#capture-and-memtap)), `blockRecords()` delivered three records at
the prologue's last timer (640023: `speed=0`, `distance=0`,
`controller::direction=1`) twice and missed six EVC outputs (state json at
639641-639941); with the fix the replay counts 6198 sim statements instead of
6201 and its result is unchanged. Why the order differs (the
EVC's cycle against the game's frame timing?) is not verified. Compare
outcomes (level, mode, counts), not message order. The DMI frame at 812000 shows Level 2 FS with the planning
area, "Entering FS", "Level 2 confirmed" and the overspeed the capture
recorded (`OvS` 807457-812728).

The RBC replies are a fixed recording, so this holds only while the replayed
EVC does what the captured one did. A scripted RBC came next
([Level 2 / FS with a scripted RBC](#level-2--fs-with-a-scripted-rbc)).

## Mirroring a captured DMI

All DMI state (windows, values, messages, mode, speed) comes from the EVC, so
replaying the EVC-to-DMI traffic into a local `dmi.wasm` reproduces the in-game
screen exactly; both DMI blocks of the capture render byte-identical PNGs.
Only local typing (keys pressed before a field is sent) isn't visible.

```powershell
$env:BLOCK = "1ac"                              # capture block (DMI instance)
$env:AT = "6260000,6379300,6459300,6470000"     # recorded times (decode_text.mjs's first column)
node src/mirror.mjs captures\20261203-043012    # -> build/mirror/dmi-<t>.png; EVERY_MS, FROM, TO, OUT, PNG_SCALE
```

`AT=6470000` shows FS with the planning area, "Entering FS" and "Level 2
confirmed". This is how a tablet can mirror the cab's DMI: feed it the game's
`evc_dmi` traffic (live relay: [backlog.md](backlog.md)).

## Running evc + dmi offline (cohost)

`src/cohost.mjs` hosts both on one in-process bus and clock with no sim
attached, plus an optional scripted sim peer (`SIM`, `CLOCK`) and DMI touch
input (`INPUT`, from `tools/dmi_taps.mjs`). It loads both modules from the
game's `screens/` directory (`SIMRAIL_SCREENS`, default on the E: Steam library)
and never writes there. The in-game flow on a touch DMI
(36WEd), ending in **SR** (Level 1):

```powershell
$env:SIM = "200:serie=SimRail/36WEd|28000:speed=25"   # scripted sim peer on evc_sim
$env:CLOCK = "9:42:18"                                # wall_clock_time=h:m:s every second
$env:INPUT = node tools/dmi_taps.mjs --touch 4000 400 "12E..1E...T..59a.167b.160c.Y...V....1E...S.........A!......"
$env:SECONDS = 32; $env:OUT = "build/cohost"          # PNG_EVERY_MS (1000), PNG_SCALE (1), LOG_ALL=1, VERBOSE=1
node src/cohost.mjs     # DMI frames <OUT>/dmi-<ms>.png, bus log traffic.tsv, readable traffic.txt
node tools/decode_text.mjs build/cohost/traffic.tsv --changes   # what changed, as the DMI saw it
```

The key string enters Driver ID 12, Level 1, Train data (59 m, 167 %, 160
km/h; the other fields are `ConstTrainDataValues` for this serie), validates
it, TRN 1 and presses Start, then holds the flashing SR symbol in C1 for 2.5 s
(`A!`). Result: `json({"DriverSelection":"ModeAcknowledge"})`,
`setMessage(4,12,SR confirmed,...)`, `CurrentMode=3`; the frame at 31 s shows
the speedometer at 25 km/h and the message list.

- **SN** like in the capture: select SHP (`5E` instead of `1E`) and acknowledge
  with the cab's ack button: `SIM=...|24400:ackButton=1|24580:ackButton=0` (no
  hold needed). This reproduces the capture's SN sequence exactly
  (`ackButton(1)`, `ackButton(0)`, `ModeAcknowledge`, "SN confirmed",
  `CurrentMode=15`).
- **SR with the ack button**: `ackButton=1`, then `ackButton=0` 2.5 s later.
- **E186** (`"SoftKeys": true`) uses the soft-key layout of `dmi_taps.mjs`
  (keys F1..F10 under the screen), e.g.
  `"12E....1E....3....1E200E100E160E1E-E1EY....+E......1234E....1"`.
- `EVC_WASM`/`DMI_WASM` swap in other builds and `RING=1` dumps instrumented
  capture rings.

Compared with the capture: same message shapes and order. cohost's sim must
send `wall_clock_time` (otherwise times are 0:00) and hold SR
acknowledgements for 2 s.

### Level 2 / FS with a scripted RBC

Like the Impuls 2 capture: SN (SHP), then a balise group that opens the RBC
session and orders Level 2, and a scripted RBC (`src/rbc_peer.mjs`, messages
built with `src/euroradio.mjs`) that answers like the game's (155 → 32,
159 → 24 with position report parameters, 129 → 8) and sends an MA (message 3:
4000 m beyond the train, flat gradient, 160 km/h) every 3 s once it knows the
train's LRBG. The track is synthetic; nothing comes from a capture.

```powershell
$env:SIM = "200:serie=SimRail/36WEd|24400:ackButton=1|24580:ackButton=0"; $env:CLOCK = "9:42:18"
$env:INPUT = node tools/dmi_taps.mjs --touch 4000 400 "12E..5E...T..59a.167b.160c.Y...V....1E...S........."
$env:DRIVE = "26000:25"     # 25 km/h from 26 s (after SN)
$env:RBC = "1234"; $env:BALISE = "50"   # RBC phone; balise group at 50 m
$env:SECONDS = 70; $env:LOG_ALL = 1; $env:OUT = "build/cohost-l2"; $env:PNG_EVERY_MS = 5000
node src/cohost.mjs
```

Result: balise group at 52 m (33.5 s), the EVC opens `rbc_1234`, session
and train data in ~150 ms, MAs from 33.75 s, and at 60 m past the balise
(42.6 s) `M_LEVEL` Level 2 / `M_MODE` FS. The DMI at 45 s shows FS, the planning area with the
EOA ~4 km ahead, the Level 2 symbol and "Entering FS". The level transition
acknowledgement (yellow "→ 2") is left unacknowledged here; the capture's
driver acknowledged it.

- **The balise group must be linked** (`Q_LINK=1`). With `Q_LINK=0` the EVC
  still opens the session and changes to Level 2, but never takes the group as
  LRBG (`NID_LRBG` unknown in its position reports), so the RBC can't
  reference an MA and the EVC trips (TR) at the transition.
  `master_key`, `train_orientation` and `controller::direction` aren't needed.
- Without `RBC`/`BALISE`, selecting Level 2 makes the EVC ask for RBC data
  (`EnterRBCdata()`) and nothing answers.

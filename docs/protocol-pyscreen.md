# `pyscreen` protocol (cab screens)

The bus channel that feeds SimRail's cab screen modules (`traxx_renderer`,
`36wed`, `dragon2`, `en76_renderer`, `en96_renderer`, `pendolino`, `cd_163`,
`koliber`, `radio_vo67`). The module joins it with tag `DIS_`; the sender
(Unity) appears as peer `SRC_` #1. Decoder: `src/pyscreen.mjs`; CLI:
`tools/decode_pyscreen.mjs` (see [tools.md](tools.md)).

## Messages

Each message is `u32 type` + body; offsets are relative to the body (byte 4).

- **type 1, schema** (8192 B, once after join): 4 u32 offsets of name tables
  (bool, int, double, string); each table lists offsets of NUL-terminated names
  plus one end marker. E186: 173 bool, 51 int, 142 double, 3 string (`shp`,
  `battery`, `seconds`, `radio_channel`, `velocity`, `voltage`, `eimp_pn1_bp`,
  `screenmode`, ...).
- **type 2, snapshot** (2048 B, ~85 Hz): 4 u32 offsets of value sections in
  schema order: bool u8, int i32, double f64, string offsets. Each snapshot is
  the full state, so replays may skip older ones (`REPLAY_FROM`, the capture
  stream's `from`); the schema must always be delivered.
- **type 3** (256 B, once after the schema): all zero so far.

## Notes

- Display menu state (`screenmode`, `menuposition`) lives in the sim, so a
  mirrored module shows what the cab shows; there is no local screen state to
  keep in sync.
- The `io` socket (`PNL_`) and the module's outgoing traffic were empty in the
  E186 captures. Cab buttons go through the game's input system, not this bus.
- 36wed's `io` is busy and carries data, not a second screen; see below.
  The 36wed display is one 1024x768 screen.
- `screen_brightness` arrives here and the module forwards it with
  `set_brightness`.

## `io` (36wed)

Unity (`SIM_`) and the module (`PNL_`) exchange the train's physics inputs
and outputs, all `broadcast_tid` to the other's tag (hook recording of
2026-12-15, Impuls 2, 90 s; capture `20261203-150934` block `1dee4afa270`).

- **type 1, schema** (65536 B, once after join): body u32 16, 0, 0, 0, then
  a table of name offsets (relative to the body), 1208 names such as
  `Physics_Input_General@speed_ctrl`, `Physics_Output_General@error_code`,
  `Physics_Output_Impuls@traction_force_actual`.
- **type 2, state** (8192 B, `SIM_`, once per game frame, ~100 Hz): one f32
  per schema name, name `i` at message byte `4 + 4 * i`. Every message is
  the full state (no NaNs), but some fields are events that last one to four
  messages.
- **type 3, writes** (4836 B, `PNL_`, from the module): one f32 per name,
  NaN = unchanged: the module sets inputs this way, e.g. `speed_ctrl` (the
  cruise speed picked on the in-game TEMPOMAT page) or `error_code_ack`.
- **Messages handshake**: Unity sets `error_code` (offset 380) to a message
  id (65 and 67: "Pętla bezp. przerwana" in car C and A, 105 "Piaskowanie
  aktywne", 107 "Jazda ze stopniem aktywna"; negative: the message is gone),
  the module adds or removes it in its message list and writes
  `error_code_ack` (index 45) = the same id, then Unity echoes the ack and
  clears `error_code` (a code lasts 10-50 ms). The module reads `io` in its
  frame, so a host that delivers two `io` messages without a frame between
  them can hide a code: the message list then misses an entry or keeps a
  cleared one for good. `BaseAbi.pump()` therefore runs a frame between two
  `io` messages (`ONE_PER_FRAME` in `src/host/base_abi.mjs`). `pyscreen`
  (full snapshots, no short pulses in the same recording) needs no such
  step. The module also ignores codes until it has had a `pyscreen` state.
  A page that joins late gets, from the hook relay, the last `io` message
  per message id before the last `io` state, after the `pyscreen` state
  (browser-view.md, hook relay "Late join").
- Cruise control: `speed_ctrl_status` (index 120) and `speed_ctrl_value`
  (121) are outputs; touches on the in-game screen (TEMPOMAT page, menu
  pages) reach only the game's module, so the browser's copy stays on its
  own page (backlog, 36wed menu pages).

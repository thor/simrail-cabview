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
- 36wed's `io` is busy and carries data, not a second screen (capture
  `20261203-150934`, block `1dee4afa270`): one type 1 message of 65536 B (a
  table of offsets, like a schema), then type 2 messages of 8192 B (floats)
  at the snapshot rate, and the module broadcasts type 3 messages of 4836 B.
  Not decoded yet. The 36wed display is one 1024x768 screen.
- `screen_brightness` arrives here and the module forwards it with
  `set_brightness`.

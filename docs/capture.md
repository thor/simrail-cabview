# Capturing bus traffic from the game

How to record what a screen module receives and sends in the running game.
Formats are in [architecture.md](architecture.md) (data flow) and
`src/tap.mjs`; tool details in [tools.md](tools.md).

## How it works

- `tools/instrument.mjs` builds an **instrumented** copy of a module: original
  behaviour, plus every received socket event and every sent message appended
  to a ring buffer in the module's own memory, behind the marker
  `SIMRAIL-CABVIEW1`. The game's `write_file` doesn't reach disk, so memory is
  the way out.
- The ring holds 1 MiB (about 6 s of `pyscreen` at 160 KB/s); a 256 KiB
  **prologue** keeps the first records (the pyscreen schema, the ETCS join
  burst) even if the reader attaches late.
- Instrumented builds also record `open_socket` (kind 8: own tag and channel
  name), so a capture maps socket handles to channels, and keep one
  fulfiller-to-socket slot per socket (older builds put a few evc records on
  socket 255).
- `tools/memtap.ps1` (with `tools/MemTap.cs`) opens the SimRail process
  **read-only**, finds the ring blocks and appends their records to
  `captures/<session>/prologue_<addr>.bin` and `ring_<addr>.bin`, one pair per
  block (= module instance). It rescans every `-RescanSeconds` (default 10) for
  blocks that appear later, re-saves a prologue (atomically) whenever it has
  grown, checked once a second, and once more at the end. The live relay
  (`server/main.mjs --live`, see [browser-view.md](browser-view.md#live-relay))
  follows these files while memtap runs.
- `tools/swap-module.ps1` puts a build in place of a game module, keeping the
  original as `<module>.wasm.orig`, and `-Restore` puts it back.

Record format (little endian): `u32 'SRTP', u8 socket, u8 kind, u16 0, i64
timer, u64 peer, u32 len, data`. Kinds: 1 join, 2 leave, 3 received message,
5 send_to (peer = target index), 6 broadcast, 7 broadcast_tid (peer = target
tag), 8 open (peer = own tag, data = channel name). For received events,
`peer = tag | index << 32`. The ring repeats the prologue until it wraps;
`blockRecords()` removes the overlap.

## Safety rules

- **Single player only** while game files are modified.
- Instrument from the **original** (`<module>.wasm`, or `<module>.wasm.orig`
  while a build is swapped in), never from an instrumented build.
- **Always restore** after capturing (`swap-module.ps1 -Module <m> -Restore`);
  Steam's "Verify integrity of game files" also restores the originals.
- memtap only reads process memory; it never writes to the game.
- Only instrumented builds are safe to swap in (a stand-alone tap module
  blanked the whole cab in-game).
- Captures stay local (`captures/` is gitignored); they contain only bus
  traffic, but don't commit or share game assets.

## Cab screen capture (pyscreen)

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

## Existing captures

| Session | Content |
|---|---|
| `20261203-032555` | ring only (no prologue, so no schema); same block address as `033154` (E186) |
| `20261203-033154` | E186 `traxx_renderer`, prologue + ring; the reference for rendering checks (`REPLAY_FROM=40000`) |
| `20261203-043012` | 36WEd, two `dmi` blocks (`1aa6ca25e60`, `1ac6ca25e60`), **no evc block** (memtap then stopped scanning after the first blocks); ETCS set up on the touch screen and driven into Level 2 / FS. See [protocol-etcs.md](protocol-etcs.md) |

## Next capture: evc ring included

Goal: learn what the game's sim peer sends on `evc_sim` and how the RBC is
connected, to reach Level 2 / FS offline (see [backlog.md](backlog.md)).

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
node tools/decode_text.mjs captures\<session> "^(evc|rbc)_"   # open records: which channels each block has (evc: evc_sim, evc_logging, evc_dmi)
node tools/decode_text.mjs captures\<session> --block <evc addr> "^(?!json|setVset)"   # evc_sim statements
```

What to look for in the evc block: the sim peer's tag and index on `evc_sim`
(joins on the evc's sockets 1/2), every `name=value` it sends (`speed`,
`distance`, `wall_clock_time`, `simulator_time`, `ackButton`, `master_key`,
`etcs::telegram`, ...), any extra channel the evc opens (an RBC, `rbc_<phone>`
upstream), and the evc's outgoing `etcs::*` statements. The DMI ring (~20 KB/s
with the 100 ms state json) covers ~50 s between polls, the evc ring wraps
sooner; memtap drains both continuously.

## Offline test of the capture path

`tools/ring_host.mjs` stands in for the game: it hosts instrumented dmi + evc
in real time, starting the evc 8 s late, with a scripted sim peer.

```powershell
node tools/ring_host.mjs build\dmi.instrumented.wasm build\evc.instrumented.wasm   # prints its pid
.\tools\memtap.ps1 -ProcessId <pid> -Seconds 20 -RescanSeconds 3 -Out $env:TEMP\memtap-test
node tools/read_tap.mjs $env:TEMP\memtap-test\<session> --summary
```

Pass the pid that ring_host prints (`node` may be a shim) and use `-Out` so
test sessions don't land in `captures/`. Expected: memtap finds the dmi block,
then the late evc block, loses nothing, and the summary shows `open` records
on every socket and none on socket 255. `cohost.mjs` with `RING=1` and
`EVC_WASM`/`DMI_WASM` dumps rings from instrumented builds without memtap.

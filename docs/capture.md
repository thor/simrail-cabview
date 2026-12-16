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
- The ring holds 1 MiB (about 6 s of the E186's `pyscreen` at 160 KB/s, but
  only ~1.3 s of 36wed's `pyscreen` + `io` at ~780 KiB/s); a 256 KiB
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
`blockRecords()` (and the live relay) remove the overlap by content, not by
time (`mergeBlock()` in `src/tap.mjs`): a nearly full prologue keeps taking
small records only, so its last time can lie far past what it covers (a
sparse prologue tail), and ring records older than it may be missing from it.
The merged records come in time order.

## Safety rules

- Instrument from the **original** (`<module>.wasm`, or `<module>.wasm.orig`
  while a build is swapped in), never from an instrumented build.
- **Always restore** after capturing (`swap-module.ps1 -Module <m> -Restore`);
  Steam's "Verify integrity of game files" also restores the originals.
- memtap only reads process memory; it never writes to the game.
- Only instrumented builds are safe to swap in (a stand-alone tap module
  blanked the whole cab in-game).
- Captures stay local (`captures/` is gitignored); they contain only bus
  traffic, but don't commit or share game assets.

## One command: `mise run live`

`tools/live.ps1` does the whole Impuls 2 (36WEd) round trip and follows the
rules above: it instruments `36wed`, `dmi` and `evc` from the originals, swaps
them in, starts the live relay ([browser-view.md](browser-view.md#live-relay)),
waits for SimRail and runs memtap (`-RescanSeconds 5`). On Ctrl+C, when the game
exits, or on an error, it stops the relay and restores the originals.

```powershell
mise run live            # relay on 127.0.0.1:8080
mise run live:lan        # relay on the LAN too (trusted network only)
mise run live:restore    # only restore the originals (after a killed run); safe to repeat
mise run live -- -Modules traxx_renderer -Seconds 600 -Port 8081   # other module(s), time limit, port
```

Load the cab after starting it (a cab loaded before keeps the modules it
had). memtap writes ~2.8 GB/h for 36wed; keep an eye on disk space. If the
window is closed instead of Ctrl+C, the `finally` may not run: then
`mise run live:restore`.

## Cab screen capture (pyscreen)

```powershell
npm install
$screens = "E:\SteamLibrary\steamapps\common\SimRail\SimRail_Data\StreamingAssets\screens"
node tools/instrument.mjs "$screens\traxx_renderer.wasm" build\traxx_renderer.instrumented.wasm
.\tools\swap-module.ps1 -Module traxx_renderer -Tap build\traxx_renderer.instrumented.wasm
# load the cab, then:
.\tools\memtap.ps1 -Seconds 90
.\tools\swap-module.ps1 -Module traxx_renderer -Restore
node tools/decode_pyscreen.mjs captures\<session> --changes
```

## Existing captures

One row per block (`<addr>` of `ring_<addr>.bin`; a `-2` suffix is the
same address reused by a reloaded cab). A folder not listed here isn't
reviewed. All are E186 or 36WEd (`serie=SimRail/36WEd` on `evc_sim`). Span
is the block's timer in seconds: game time for evc and dmi, time since the
module started for 36wed. Verdict from `node tools/check_capture.mjs
<session>` (2026-12-16): "clean", or what it found. "Attached late" is a gap
from the prologue's end to the ring's start; "quiet start" is a dmi gap that
ends when the evc opens `evc_dmi` (nothing sent yet, not a loss). Captures
up to `135454` are from before the memtap fix (see below); `150934` is the
first with it (25 min, live relay following it).

| Session | Block | Module | Channels | Span (s) | Analysed in | Verdict |
|---|---|---|---|---|---|---|
| `20261203-033154` | `1a648d4ba80` | E186 `traxx_renderer` | `pyscreen` (no open records: older build) | 0.9..98.9 | rendering reference (`REPLAY_FROM=40000`): browser-view.md, tools.md | first drain: 1 resync, 1 reversal (15.2 then 8.5 s), 5 duplicates, gap 2.6..8.5 |
| `20261203-043012` | `1aa6ca25e60` | 36WEd `dmi` (no evc block: memtap stopped scanning) | `evc_dmi` (no open records) | 6222.4..6483.0 | protocol-etcs.md (Level 2 / FS set up on the touch screen), `mirror.mjs` | clean |
| `20261203-043012` | `1ac6ca25e60` | 36WEd `dmi` | as above | 6222.4..6483.0 | as above | clean |
| `20261203-135454` | `1e28c9390d0` | 36WEd `evc` | `evc_sim`, `evc_logging`, `evc_dmi`, `rbc_4847343786` | 625.5..971.3 | [protocol-etcs.md](protocol-etcs.md#in-game-session-with-the-evc-capture-20261203-135454-36wed) (SB, SN, balises, RBC, Level 2 / FS; `evc_replay`, `decode_rbc`) | clean |
| `20261203-135454` | `1de89345e60` | 36WEd `dmi` | `evc_dmi` | 623.4..971.2 | protocol-etcs.md, browser-view.md | quiet start (623.4..626.1) |
| `20261203-135454` | `1e089815e60` | 36WEd `dmi` | `evc_dmi` | 623.4..971.2 | protocol-etcs.md | quiet start (623.4..626.1) |
| `20261203-135454` | `1dc894ca270` | 36WEd `36wed` | `pyscreen`, `io` | 1.3..349.6 | the memtap bug below; bus-hook.md | pre-fix: 32 resyncs, 7 reversals, 13 duplicates, 32 gaps (max 5.5 s), ~36 % lost |
| `20261203-150934` | `1dc7d8190d0` | 36WEd `evc` (cab loaded before memtap) | `evc_sim`, `evc_logging`, `evc_dmi` | 4450.3..5004.9 | - | attached late (4464.7..4870.0) |
| `20261203-150934` | `1dc7d8190d0-2` | 36WEd `evc` (cab reloaded) | as above + `rbc_4847343786`; reopens `evc_dmi` 27 times and the RBC once at 6336..6374 | 5006.0..6423.1 | `fake_hook` (bus-hook.md, browser-view.md) | clean |
| `20261203-150934` | `1e28c955e60` | 36WEd `dmi` | `evc_dmi` | 4451.9..5004.8 | - | attached late (4478.2..4815.7) |
| `20261203-150934` | `1e4f8f25e60` | 36WEd `dmi` | `evc_dmi` | 4451.9..5004.9 | - | attached late (4478.2..4815.7) |
| `20261203-150934` | `1e28c955e60-2` | 36WEd `dmi` | `evc_dmi` | 5007.9..6423.1 | browser-view.md (catch-up), bus-hook.md (`fake_hook`) | 3 gaps (6245.3..6336.6, 6338.5..6343.7, 6353.8..6355.2); each ends when the evc reopens `evc_dmi`, so likely a quiet bus, not a loss |
| `20261203-150934` | `1e4f8f25e60-2` | 36WEd `dmi` | `evc_dmi` | 5007.9..6423.1 | - | as `1e28c955e60-2` |
| `20261203-150934` | `1ded8aaa270` | 36WEd `36wed` (before reload) | `pyscreen`, `io` | 1.1..549.5 | `fake_hook` (`@490000`, browser-view.md) | attached late (1.3..485.3) |
| `20261203-150934` | `1dee4afa270` | 36WEd `36wed` (reloaded) | `pyscreen`, `io` | 1.1..1417.3 | protocol-pyscreen.md (main page renders), status.md, backlog D | 11 gaps (max 229 s), 2 duplicates; memtap reported 10,756 B lost (not analysed) |
| `20261203-155830` | `1dc7d8190d0` | 36WEd `evc` (`150934`'s reloaded cab) | `evc_sim`, `evc_logging`, `evc_dmi` | 5006.0..7890.9 | - | attached late (5020.0..7808.4) |
| `20261203-155830` | `1e28c955e60` | 36WEd `dmi` | `evc_dmi` | 5007.9..7890.8 | - | attached late (5033.4..7748.3) |
| `20261203-155830` | `1e4f8f25e60` | 36WEd `dmi` | `evc_dmi` | 5007.9..7890.9 | - | attached late (5032.0..7748.3) |
| `20261203-155830` | `1dee4afa270` | 36WEd `36wed` | `pyscreen`, `io` | 1.1..2882.5 | - | attached late (1.5..2859.1) |
| `20261203-155830` | `1dc7d8190d0-2` | 36WEd `evc` (next load) | as above + `rbc_4847343786` | 7892.1..8313.8 | - | clean |
| `20261203-155830` | `1e4f8f25e60-2` | 36WEd `dmi` | `evc_dmi` | 7894.1..8313.7 | - | clean |
| `20261203-155830` | `1e7108f5e60` | 36WEd `dmi` | `evc_dmi` | 7894.2..8313.7 | - | clean |
| `20261203-155830` | `1e28d70a270` | 36WEd `36wed` | `pyscreen`, `io` | 1.3..350.7 | - | 7 gaps (max 29 s) |
| `20261203-155830` | `1e7108d90d0` | 36WEd `evc` (game time restarted: another scenario) | `evc_sim`, `evc_logging`, `evc_dmi`, `rbc_48474252924` (opened twice) | 22.4..164.4 | - | clean |
| `20261203-155830` | `1e28c955e60-2` | 36WEd `dmi` | `evc_dmi` | 19.1..164.2 | - | quiet start (19.2..23.0) |
| `20261203-155830` | `1e4f8f25e60-3` | 36WEd `dmi` | `evc_dmi` | 19.2..164.2 | - | quiet start (19.2..23.0) |
| `20261203-155830` | `1e9116aa270` | 36WEd `36wed` | `pyscreen`, `io` | 16.3..143.8 | - | 1 gap (17.7..26.4) |
| `20261203-161111` | `1f39e1190d0` | 36WEd `evc` | `evc_sim`, `evc_logging`, `evc_dmi`, `rbc_48471793725` | 28.9..366.9 | - | clean |
| `20261203-161111` | `1eae74a5e60` | 36WEd `dmi` (four dmi blocks) | `evc_dmi` | 25.8..366.9 | - | quiet start (25.8..29.5) |
| `20261203-161111` | `1ece74a5e60` | 36WEd `dmi` | `evc_dmi` | 25.8..366.9 | - | quiet start (25.8..29.5) |
| `20261203-161111` | `1eee74a5e60` | 36WEd `dmi` | `evc_dmi` | 25.8..366.9 | - | quiet start (25.8..29.5) |
| `20261203-161111` | `1f0e74a5e60` | 36WEd `dmi` | `evc_dmi` | 25.8..366.9 | - | quiet start (25.8..29.5) |
| `20261203-161111` | `1f5f5a0a270` | 36WEd `36wed` | `pyscreen`, `io` | 11.9..344.2 | - | 9 gaps (max 86 s) |
| `20261203-161858` | `1f39e1190d0` | 36WEd `evc` (same cab as `161111`, second memtap run) | as in `161111` | 28.9..1032.3 | - | attached late (41.0..339.4; `161111` covers it) |
| `20261203-161858` | `1eae74a5e60` | 36WEd `dmi` | `evc_dmi` | 25.8..1032.3 | - | quiet start; attached late (51.5..299.8) |
| `20261203-161858` | `1ece74a5e60` | 36WEd `dmi` | `evc_dmi` | 25.8..1032.3 | - | quiet start; attached late (47.9..299.8) |
| `20261203-161858` | `1eee74a5e60` | 36WEd `dmi` | `evc_dmi` | 25.8..1032.3 | - | quiet start; attached late (47.9..299.8) |
| `20261203-161858` | `1f0e74a5e60` | 36WEd `dmi` | `evc_dmi` | 25.8..1032.3 | - | quiet start; attached late (47.9..299.8) |
| `20261203-161858` | `1f5f5a0a270` | 36WEd `36wed` | `pyscreen`, `io` | 11.9..716.5 | - | attached late (13.0..365.6), then 19 more gaps |
| `20261203-163055` | `1ef474890d0` | 36WEd `evc` (66 min, `mise run live:lan`, user driving) | `evc_sim`, `evc_logging`, `evc_dmi` (no RBC) | 16.6..3980.8 | - | clean |
| `20261203-163055` | `1eb274a5e60` | 36WEd `dmi` | `evc_dmi` | 14.5..3980.8 | - | quiet start (14.5..17.2) |
| `20261203-163055` | `1ed274a5e60` | 36WEd `dmi` | `evc_dmi` | 14.5..3980.8 | - | quiet start (14.5..17.2) |
| `20261203-163055` | `1f39a3ea270` | 36WEd `36wed` | `pyscreen`, `io` | 21.2..3967.1 | backlog D (stopped growing 17:30:03..~17:32:20 while dmi and evc grew) | not checked: on the 1.9 GB ring `check_capture.mjs` runs out of memory (default heap) or runs > 1 h (`--max-old-space-size=28000`) |

## memtap on fast rings (fixed)

Found in `20261203-135454`: `read_tap.mjs` prints "skipped 460 bytes to
resync" every ~5 MB of `ring_1dc894ca270.bin` (36wed). The cause is memtap
(`MemTap.cs` `Drain` and the `memtap.ps1` loop). `read_tap` and the
instrumented ring writer are fine.

**Fix** (commit "memtap: no torn or reordered records, ..."): the scan for new blocks
runs on a worker thread while memtap keeps draining. A drain re-reads the
write position after copying and keeps only whole records the game can't have
overwritten during the read. An overrun now shows as a gap (counted as lost),
never as torn or reordered records. Offline check, no game or wasm needed:
`.\tools\memtap_selftest.ps1`. It runs `ring_stress.mjs`, then memtap, then
`check_ring_seq.mjs`, at 4 MiB/s and at 64 MiB/s with forced overruns, and
prints PASS/FAIL. It fails on the unfixed memtap with the same pattern as the
game capture and passes with the fix. Not yet verified in SimRail with 36wed.

What follows describes captures made before the fix.

- **Loss** (verified): `memtap.ps1` runs `[MemTap]::Scan` (the search for new
  blocks) in the loop that drains the rings. A scan takes ~4-6 s ("Rescan took
  ~6000 ms" in the log), longer than the ~1.3 s a 36wed ring holds. memtap
  reported 85,062,356 of 235,889,224 bytes lost (~36 %; its "captured" count
  includes the lost bytes): 36 gaps of median 4.3 s (max 6.3 s), one every
  ~9.5 s.
- **Torn, reordered and duplicate records** (code path verified, mechanism
  inferred from the data): after an overrun, `Drain` copies exactly the
  window `[to - 1 MiB, to)` while the game keeps writing past `to`, which
  overwrites the oldest bytes of that window during the read. The file then
  gets the newest record first, a torn tail (the 460 bytes), then the older
  records: a timer jump back by about one ring span (-1.6 to -2.0 s). The
  first drain of a block that has already wrapped has the same race. In the
  36wed ring: 32 resyncs (24 right after a gap, the first at offset 460), 7
  timer reversals, 13 duplicate records.
- **Affected**: the 36wed ring of `135454`, and the first drain of the E186
  capture `033154` (1 reversal, 1 resync, 5 duplicates).
  The dmi and evc rings (~15 and ~31 KiB/s) and `043012` are clean.
- **Workaround for existing captures**: the gaps can't be recovered. When
  reading the 36wed ring, drop the one newest record before each torn tail,
  or sort by timer and remove exact duplicates. `blockRecords()` sorts by
  timer but keeps the duplicates.
- **Workaround for new captures without the fix**: `-RescanSeconds 0`
  stops scanning once something is found (start memtap after all screens are
  up), or a large `-RescanSeconds` (e.g. 60) makes the gaps rarer.

## Next capture: evc ring included

Done: `20261203-135454` (above). The steps stay as the recipe for another ETCS
cab.

Goal: learn what the game's sim peer sends on `evc_sim` and how the RBC is
connected, to reach Level 2 / FS offline (done: see [worklog.md](worklog.md#etcs)).

```powershell
# rebuild both from the originals (.wasm, or .wasm.orig while a build is swapped in)
node tools/instrument.mjs "$screens\dmi.wasm" build\dmi.instrumented.wasm
node tools/instrument.mjs "$screens\evc.wasm" build\evc.instrumented.wasm
.\tools\swap-module.ps1 -Module dmi -Tap build\dmi.instrumented.wasm
.\tools\swap-module.ps1 -Module evc -Tap build\evc.instrumented.wasm
# 36WEd (or another ETCS cab). Start memtap BEFORE switching ETCS on,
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

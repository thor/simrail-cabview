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
# load the cab in single player, then:
.\tools\memtap.ps1 -Seconds 90
.\tools\swap-module.ps1 -Module traxx_renderer -Restore
node tools/decode_pyscreen.mjs captures\<session> --changes
```

## Existing captures

| Session | Content |
|---|---|
| `20261203-032555` | ring only (no prologue, so no schema); same block address as `033154` (E186). One torn record at the first drain |
| `20261203-033154` | E186 `traxx_renderer`, prologue + ring; the reference for rendering checks (`REPLAY_FROM=40000`). One torn record at the first drain (record #1, 15174 then 8507 ms) |
| `20261203-043012` | 36WEd, two `dmi` blocks (`1aa6ca25e60`, `1ac6ca25e60`), **no evc block** (memtap then stopped scanning after the first blocks); ETCS set up on the touch screen and driven into Level 2 / FS. See [protocol-etcs.md](protocol-etcs.md) |
| `20261203-135454` | 36WEd (Impuls 2) with the **evc ring**: `evc` (`1e28c9390d0`, incl. `rbc_4847343786`), two `dmi` (`1de89345e60`, `1e089815e60`), 36wed `pyscreen` + `io` (`1dc894ca270`). SB, SN (SHP), balises, RBC session, Level 2 / FS. See [protocol-etcs.md](protocol-etcs.md#in-game-session-with-the-evc-capture-20261203-135454-36wed). evc and dmi rings are clean; the 36wed ring lost ~36 % and has torn records (see below) |
| `20261203-150934` | 36WEd, first in-game run of memtap **with the fast-ring fix** (25 min, `-RescanSeconds 5`), live relay following it. memtap attached to a cab loaded long before, then the cab was reloaded; blocks of the reload get a `-2` suffix (36wed: new address `1dee4afa270`). `check_capture.mjs` (sparse-tail fix in): no resyncs, reversals or torn records in any block. First instance (`evc 1dc7d8190d0`, 36wed `1ded8aaa270`, dmi `1e28c955e60` / `1e4f8f25e60`): one gap each between the prologue's end and the ring start (verified for the dmi blocks: the gap starts at the prologue's last record; attached late, not lost while capturing). After the reload: evc `1dc7d8190d0-2` **clean** (83,678 records, incl. `rbc_4847343786`); both dmi `-2` blocks have 3 gaps at the same times (largest 91 s, 6245255..6336610) with memtap reporting 0 lost and no gap in the evc then (a quiet bus? not verified); 36wed `1dee4afa270` has 11 gaps (largest 229 s) and 2 ring duplicates, memtap reported 10,756 bytes lost (cause not analysed yet) |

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
  captures `032555` and `033154` (1 reversal, 1 resync, 5 duplicates each).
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

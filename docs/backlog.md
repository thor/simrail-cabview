# Backlog

Next steps, roughly in order, and known issues. Background:
[architecture.md](architecture.md), [capture.md](capture.md),
[protocol-etcs.md](protocol-etcs.md), [browser-view.md](browser-view.md).

## Now

A. **Test capture + live relay in the game**: done for the Impuls 2
   (`20261203-150934`, verdict in [capture.md](capture.md#existing-captures);
   the user now runs it with `mise run live:lan`). No block has resyncs,
   reversals or torn records with the fixed memtap; the evc after the cab
   reload is clean; the relay took over the reloaded cab's blocks by itself.
   Open: the 36wed display's long silences (item E); the dmi blocks' 3 shared
   gaps (largest 91 s, memtap 0 lost, evc not silent: a quiet bus? not
   verified); latency on a real tablet with the sharp renderer and the hidden
   catch-up; E186 on the live feed (item 7).
B. **Fix the sparse prologue tail**: done (merged).
   A nearly full prologue keeps taking small records only, so its last time
   lies past what it covers, and `blockRecords()` and the live relay's history
   dropped every ring record older than it. Both now use `mergeBlock()` /
   `prologueOverlap()` in `src/tap.mjs`: ring records the prologue holds are
   matched by content, the rest merged in time order. Recovered: in
   `20261203-135454` 2467 records of DMI block `1de`, 546 of `1e0`, 1407 of the
   36wed ring (incl. its reordered records), 6 EVC outputs; 17-18 in each
   `043012` DMI block; 504 in each E186 capture. The records at the prologue's
   last timer are no longer delivered twice. `mirror.mjs` on `1de` now gets
   6921 records instead of 4455 (at 700000 it shows the Main menu and SHP
   instead of Driver ID entry); `evc_replay.mjs` is unchanged (Level 2 / FS at
   801909; 6198 sim statements instead of 6201, the 3 boundary duplicates
   gone). Tests: `src/tap.test.mjs`, `server/live-stream.test.mjs`.
C. **Doc findability** (from a review of what agents had to search for):
   1. capture.md "Existing captures": one row per block (session, block,
      module/tag, channels, span, where analysed, `check_capture.mjs`
      verdict), including the empty `20261203-135250`; "a folder not listed
      here isn't reviewed".
   2. A glossary (`docs/glossary.md`): train ↔ serie ↔ modules ↔ channels ↔
      tags (`DIS_`, `PNL_`, `DMI_`, `EVC_`, `SRV_`, `SIM_`, `SRC_`, `RBC_`) ↔
      `web/screens.mjs`; block, prologue, ring, session, record kinds, peer.
   3. "Facts at a glance" atop protocol-etcs.md (units, `T_TRAIN`, L_MESSAGE
      bytes vs L_PACKET bits, packet numbering per direction, message 33
      `Q_SCALE`, `Q_LINK=1`, SR hold, minimum sim input, compare outcomes),
      and split it into wire format vs sessions and recipes.
   4. tools.md by task: a "which tool for what" table first, recipes for
      "identify a session's blocks" and "check a block", the env tables as
      reference below.
   5. One gotchas page linking each pitfall to its source (sparse prologue,
      fixed in item B; fast rings before the fix, tag endianness, PowerShell env vars and
      `Select-Object -First`, `captures\` from worktrees, `EVC_` tag check,
      Q_LINK).
   6. AGENTS.md docs index: the glossary, the captures index (the README only
      points to AGENTS.md).
   7. Done: `tools/check_capture.mjs` and `npm test` (`node --test src/ web/ server/`).
   AGENTS.md's Captures and Names sections can then shrink to pointers.
D. **Pick the locomotive when starting `mise run live`** (user request). Today
   `tools/live.ps1` instruments and swaps a fixed set (`36wed`, `dmi`, `evc`,
   or `-Modules`). Instead, show a list of locomotives at start-up (and accept
   one as an argument, e.g. `mise run live -- -Train 36WEd`), and swap only that
   train's modules, so other trains' modules stay untouched. Needs a train →
   modules table, kept next to `web/screens.mjs` or in it, with each entry
   verified from a capture or the game data: 36WEd (Impuls 2) → `36wed`,
   `dmi`, `evc`; E186 → `traxx_renderer`; the others in the screens folder
   (`en76_renderer`, `en96_renderer`, `cd_163`, `dragon2`, `koliber`,
   `pendolino`, `radio_vo67`) still to be mapped. `live:restore` should then
   restore every module that has a `.orig` (today only the default three or
   `-Modules`).
E. **Find why the 36wed (Impuls 2) display stops getting records for minutes
   while driving.** Seen live in `20261203-163055` (user driving, `mise run
   live:lan`): `ring_1f39a3ea270.bin` (36wed) did not grow from 17:30:03 to
   ~17:32:20 while the dmi rings (+94 KB/10 s) and the evc ring (+171 KB/10 s)
   kept growing; then it resumed. Matches `150934`'s 36wed block `1dee4afa270`:
   11 gaps > 1 s (largest 229 s), 2 ring duplicates, memtap 10,756 B lost.
   Not yet known whether the module receives nothing (the game stops sending
   `pyscreen` / `io`: screen off, menu page, cab state, distance-based
   updates?), stops running (not ticked), or memtap stops draining that one
   block (ring header unreadable, "went away"/rescan, file not flushed). Look
   at: memtap's console during a silence, the ring header's write position
   over time (read-only), the last records before and first after each gap
   (`tools/read_tap.mjs --block`, `decode_pyscreen.mjs --block` for which
   fields changed), and what the cab was doing then. The live view freezes
   during these gaps.

## Next steps

1. **Impuls 2 capture with the evc ring**: done (`20261203-135454`). The sim
   peer's statements, the state timeline and the RBC channel
   (`rbc_<phone>`, binary Subset-026 messages) are in
   [protocol-etcs.md](protocol-etcs.md#in-game-session-with-the-evc-capture-20261203-135454-36wed).
2. **Fix memtap on fast rings**: done. Background scan, drains keep only
   whole, unoverwritten records, and `tools/memtap_selftest.ps1` checks it
   offline ([capture.md](capture.md#memtap-on-fast-rings-fixed)).
   In the game (`20261203-150934`): no torn or reordered records; the 36wed
   block's silences and 10,756 B lost are item E. Optional: a bigger ring in `instrument.mjs` (e.g. 8 MiB) for pauses
   such as GC. `blockRecords()` and the live relay now sort the reordered
   records of old captures by timer; they still deliver memtap's ring
   duplicates (13 in the 36wed ring of `135454`).
3. **RBC and balise decoder**: done (`tools/decode_rbc.mjs`; findings in
   [protocol-etcs.md](protocol-etcs.md#in-game-session-with-the-evc-capture-20261203-135454-36wed)).
   Open: field-level decoding of packets 3, 44, 68, 88 and the rest of 72.
4. **Replay the evc from the capture**: done (`src/evc_replay.mjs`). A fresh
   `evc.wasm` reaches Level 2 / FS at 801909 (capture 801930); see
   [protocol-etcs.md](protocol-etcs.md#replaying-the-evc).
5. **Script an RBC and balises in cohost**: done (`src/rbc_peer.mjs`,
   `DRIVE`/`RBC`/`BALISE` in cohost; Level 2 / FS offline, see
   [protocol-etcs.md](protocol-etcs.md#level-2--fs-with-a-scripted-rbc)).
   Open: the same in the browser page (`web/cohost.html`), a longer synthetic
   track (MA extension, speed changes), and the level acknowledgement in the
   script.
6. **36wed cab screens in the browser view**: done. `web/screens.mjs` has
   `36wed:main` (the whole 1024x768 display; rendered from `150934` block
   `1ded8aaa270`, see [browser-view.md](browser-view.md#screens-picker-and-multi-screen-view)).
   Open: the 36wed menu pages (Komunikaty, Prędkościomierz, Drzwi, ...) are
   picked by touch on the in-game screen; setting `menuposition` /
   `menuposition1` in replayed snapshots didn't change the page, so the
   mirrored view may stay on the main page while the cab shows another
   (needs a capture where the driver changes pages: does it show in
   `pyscreen`, `io`, or nowhere?). Which radio module (if any) the Impuls's
   cab runs is unknown: only `36wed`, `dmi` and `evc` are instrumented, and
   the 36WEd prefabs live in the patched `resources/assets_0001.unity3d.rep`.
7. **Live relay: try it in the game.** `server/main.mjs --live captures`
   follows memtap's files (see [browser-view.md](browser-view.md#live-relay)),
   tested offline with `fake_memtap.mjs` (E186) and `ring_host.mjs` + memtap
   (DMI). Still to check in a real session: latency on the tablet, E186 with
   memtap started before and after the cab, the ETCS DMI (block chosen by its
   `DMI_` tag), and a cab reload taking over.
8. **Long sessions**: memtap's ring files grow without bound (E186 pyscreen
   about 160 KB/s, 36wed pyscreen + io ~780 KiB/s); the relay replays at most the last 32 MiB plus the prologue to a
   new client. A rotating or size-capped memtap output would bound disk use.
9. **Screen picker**: done for known modules (`web/picker.html`, tables in
   `web/screens.mjs`, live thumbnails; see [browser-view.md](browser-view.md)).
   Open: list only the current train's modules (from the live feed instead of
   `modules=`), tables for more trains, and more than one instance of a module
   (the 36WEd capture has two DMIs, told apart only by `block`).
10. **Multi-screen with swipe**: done (`web/view.html`). Swipes and keys stay
   local; taps reach `cabview.onTap(x, y, screen)`, to be routed to the module
   once tablet input exists (item 12). Open: merge `web/main.mjs` into the view
   (start-up is duplicated in `web/guest.mjs`), and test on Safari.
11. **Tablet polish**: test on a real tablet, fullscreen and wake lock, regions
   per device.
12. **Tablet input** ([input.md](input.md)).
   - Done: touch in the browser (`web/input.mjs`, `input=1` / `input=tap`),
     and a fully interactive evc + dmi page (`web/cohost.html`).
   - Cab screens: buttons are game inputs
     (`physics_input_traxx_e186/display1_F1`, ...). Next: verify them in
     SimRail's built-in MQTT external input (`request_topics`), then a
     server-side MQTT client with an allow-list (design in input.md).
   - ETCS DMI in the game: touch would need the DMI's input or outgoing
     `evc_dmi` commands injected into the game; memtap is read-only and can't.

## Known issues

- **Atlas larger than 8192 texels**: the E186 atlas is 1141x7336. On GPUs with
  `MAX_TEXTURE_SIZE` < 8192 the renderer halves it (test with `maxtex=4096`),
  which softens text and washes out solid fills (they sample a single white
  texel). Splitting the atlas into tiles (and remapping UVs per draw command)
  would fix it.
- **memtap on fast rings**: captures made before the fix (all of
  2026-12-03's) lose data and contain torn, reordered and duplicate records
  on fast rings (item 2, [capture.md](capture.md#memtap-on-fast-rings-fixed)).
- `isPyscreenSnapshot()` (`src/host/feed.mjs`) takes every received type-2
  message for a pyscreen snapshot, whatever its socket, so 36wed's `io`
  type-2 messages (8192 B) are also skipped before `REPLAY_FROM` / the
  capture stream's `from`, and the live relay's history keeps only the last
  one. Harmless only if `io` type 2 is full state too (not decoded yet);
  `pyscreenSocket()` (`src/pyscreen.mjs`) would tell the sockets apart.
- The capture stream loops by re-sending the same records into the same guest
  instance; fine for pyscreen (full snapshots), not meaningful for ETCS.
- The browser view's default module (no `module`/`screens` given) is the E186's.
- The start-up manifest only lists files read during `init()`; the DMI reads
  about 20 more (symbols, a font) later, which the page fetches with synchronous
  XHR (status `sync reads`). A static per-module list, or a longer dry run,
  would avoid the stalls.
- What the game does on shutdown (`on_quit_request`, `on_quit`) is unverified;
  `screen.shutdown()` resolves `on_quit` and cancels pending receives.

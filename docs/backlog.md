# Backlog

Next steps, roughly in order, and known issues. Only open work: finished
items move to [worklog.md](worklog.md). Background:
[architecture.md](architecture.md), [capture.md](capture.md),
[protocol-etcs.md](protocol-etcs.md), [browser-view.md](browser-view.md).

## Now

A. **Hook in the game: what the first run (Impuls 2, 2026-12-15) left
   open** ([bus-hook.md](bus-hook.md#in-the-game)). Drive for a while (do
   the 36wed silences of item D show on the hook stream too?); switch cab
   ends and reload the cab (the relay should follow the active channel);
   restart the game with the app running (new pid and port); attach late
   (start the app after the cab: names come from tags, the EVC's start-up is
   missed); E186 live (`traxx_renderer:main`, `:speedo`, `:radio`); latency
   on a real tablet over Wi-Fi; Windows Defender's view of the unsigned
   injector on a clean machine.
B. **Doc findability** (from a review of what agents had to search for):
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
      fixed, see [worklog.md](worklog.md); fast rings before the fix, tag
      endianness, PowerShell env vars and `Select-Object -First`, `captures\`
      from worktrees, `EVC_` tag check, Q_LINK).
   6. AGENTS.md docs index: the glossary, the captures index (the README only
      links `docs/`).
   AGENTS.md's Captures and Names sections can then shrink to pointers.
C. **Every train's screens, picked from what the game loaded.** The hook
   needs no per-train swapping (the old "pick the locomotive for `mise run
   live`" request is moot on that route), but the picker and relay only know
   the Impuls 2 and E186. Needs: `web/screens.mjs` regions for `dragon2`,
   `pendolino`, `en76_renderer` / `en96_renderer`, `cd_163`, `radio_vo67`,
   `koliber` (estimates in [bus-hook.md](bus-hook.md#displays-all-11-modules),
   to confirm with the live feed); the relay's channel list per module
   (`HookTranslator`) for them; and which modules the current cab runs, so
   the picker lists only those (the DLL logs instances but not their module:
   hook `ExecutionEngine_createModule` or `InstanceOptions_setFilePath` and
   tie instances to their channels).
D. **Find why the 36wed (Impuls 2) display stops getting records for minutes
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
   during these gaps. The hook now tells the two apart: if `pyscreen` on the
   hook stream goes quiet as well, the game stops sending. The memtap-era
   dmi gaps (3 shared, largest 91 s, `150934`) belong here too.
E. **Input into the game through the hook** (the hook can inject; nothing
   was injected in the game yet). DMI touch: `input <instance> <type> <x>
   <y>` (`Instance_injectInput`) on the DMI's instance, which needs the
   instance-to-module mapping of item C (`instantiate` is hooked but was
   never seen offline); then route the browser's taps
   (`cabview.onTap`, `web/input.mjs`) to `/hook/cmd`. Bus messages:
   `join` / `send` on a channel, e.g. an `evc_dmi` command as the DMI would
   send it. Check what the game does with both before exposing them to
   users; keep `/hook/cmd` off by default (`--inject`).
F. **Late joiners lose one-time messages.** The relay's history starts when
   it connects to the hook, so a server started after the cab misses the
   pyscreen schema and the EVC's start-up (`setSerie`, ...). Suggested DLL
   changes: keep the first N KB per channel and send them to new clients
   after the open records; emit join/leave records (from `createSocket` /
   `BusSocket__destroy` or the router), so the relay needn't synthesize
   joins from first sends and learns indices of peers that never send.

## Next steps

1. **Bigger memtap ring** (optional): a bigger ring in `instrument.mjs` (e.g.
   8 MiB) for pauses such as GC. `blockRecords()` and the live relay still
   deliver memtap's ring duplicates of old captures (13 in the 36wed ring of
   `135454`).
2. **RBC decoder, field level**: decode packets 3, 44, 68, 88 and the rest of
   72 in `tools/decode_rbc.mjs`.
3. **Scripted RBC, beyond cohost's CLI**: the same in the browser page
   (`web/cohost.html`), a longer synthetic track (MA extension, speed
   changes), and the level acknowledgement in the script.
4. **36wed menu pages and radio.** The menu pages (Komunikaty,
   Prędkościomierz, Drzwi, ...) are picked by touch on the in-game screen;
   setting `menuposition` / `menuposition1` in replayed snapshots didn't change
   the page, so the mirrored view may stay on the main page while the cab
   shows another (needs a capture where the driver changes pages: does it show
   in `pyscreen`, `io`, or nowhere?). Which radio module (if any) the Impuls's
   cab runs is unknown: only `36wed`, `dmi` and `evc` are instrumented, and
   the 36WEd prefabs live in the patched `resources/assets_0001.unity3d.rep`.
5. **Live relay: remaining in-game checks.** `server/main.mjs --live captures`
   follows memtap's files (see [browser-view.md](browser-view.md#live-relay)),
   tested offline with `fake_memtap.mjs` (E186) and `ring_host.mjs` + memtap
   (DMI), and in the game for the Impuls 2 including a cab reload (item A has
   the rest). Still to check: E186 with memtap started before and after the
   cab, and the ETCS DMI's block chosen by its `DMI_` tag.
6. **Long sessions**: memtap's ring files grow without bound (E186 pyscreen
   about 160 KB/s, 36wed pyscreen + io ~780 KiB/s); the relay replays at most
   the last 32 MiB plus the prologue to a new client. A rotating or
   size-capped memtap output would bound disk use.
7. **Screen picker follow-ups**: list only the current train's modules (from
   the live feed instead of `modules=`), tables for more trains, and more than
   one instance of a module (the 36WEd capture has two DMIs, told apart only
   by `block`).
8. **Multi-screen view follow-ups**: route taps from
   `cabview.onTap(x, y, screen)` to the module, and into the game (item E); merge `web/main.mjs` into the view (start-up is duplicated in
   `web/guest.mjs`), and test on Safari.
9. **Tablet polish**: test on a real tablet, fullscreen and wake lock, regions
   per device.
10. **Tablet input** ([input.md](input.md)).
    - Cab screens: buttons are game inputs
      (`physics_input_traxx_e186/display1_F1`, ...). Next: verify them in
      SimRail's built-in MQTT external input (`request_topics`), then a
      server-side MQTT client with an allow-list (design in input.md).
    - ETCS DMI in the game: through the hook's `input` / `send` (item E).
11. **Release follow-ups**: release-please-action v4 runs on the deprecated
    Node 20 (v5 exists); code signing (SmartScreen warns, and an unsigned
    injector may be flagged); the README's "Quick start (from source)" still
    shows the memtap route for following the game (`--hook` with
    `mise run hook:build` is the current one).
12. **Start a test session faster** ([game-launch.md](game-launch.md)): the
    proposed `mise run game:start -- --train 36wed|e186 [--hook]`
    (`steam.exe -applaunch 1422130 -skipsplashscreen`, the inject loop, and
    a generated test scenario with the train fixed). Open checks, one game
    start each: does `-skipsplashscreen` skip the intro; what `-scene`
    does; does a scenario in `MissionData` show in the menu. Decision for the
    user: a test scenario has to go into the game install unless
    `MissionData` loads scenarios.

## Known issues

- **Atlas larger than 8192 texels**: the E186 atlas is 1141x7336. On GPUs with
  `MAX_TEXTURE_SIZE` < 8192 the renderer halves it (test with `maxtex=4096`),
  which softens text and washes out solid fills (they sample a single white
  texel). Splitting the atlas into tiles (and remapping UVs per draw command)
  would fix it.
- **memtap on fast rings**: captures made before the fix (all of
  2026-12-03's) lose data and contain torn, reordered and duplicate records
  on fast rings ([worklog.md](worklog.md#capture-and-memtap),
  [capture.md](capture.md#memtap-on-fast-rings-fixed)).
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
- **Hook DLL**:
  - Records are dropped without a count when its 64k-record queue is full
    (a slow client); nothing reports it.
  - A socket we `join` is drained one event per `run()`; a channel that
    broadcasts faster grows its queue until `leave` (`shortcut:` in
    `lib.rs`).
  - The detour's prologue decoder knows only the instruction forms the
    current runtime uses; after a game update some exports may log "not
    hooked" until it learns the new ones. The core RVAs are found from the
    exports at runtime, not hard-coded.
  - The 5-byte patch isn't atomic against a thread running those bytes; the
    injector's `--wait` (hook at runtime load) avoids it, a late attach
    doesn't.
- **Relay from the hook**: an unnamed `io` that only Unity talks on (`SIM_`)
  can't be named by tags and gets no history; a hook without the hello record
  (a DLL older than the relay) is dropped after 5 s, so the exe and DLL must
  come from the same build; `findHook()` runs `tasklist` (~1 s) per
  reconnect while a discovery file exists.

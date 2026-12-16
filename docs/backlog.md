# Backlog

Next steps, roughly in order, and known issues. Only open work: finished
items move to [worklog.md](worklog.md). Background:
[architecture.md](architecture.md), [capture.md](capture.md),
[protocol-etcs.md](protocol-etcs.md), [browser-view.md](browser-view.md).

## Now

A. **Hook in the game: what is still open** after the runs of 2026-12-15/16
   ([bus-hook.md](bus-hook.md#in-the-game); cab-end switches, cab reloads,
   a late attach with the reload notice, a game restart with the app
   running, the E186, Dragon2, EN76 and Pendolino live, and iPad latency
   over Wi-Fi are done, [worklog.md](worklog.md)): Windows Defender's view
   of the unsigned injector on a clean machine; the Rust relay (the app since
   the port, [release.md](release.md)) in the game: a cab load, a cab-end
   switch, a late page, taps and a long press, a tablet over LAN, and the
   window's Stop/Start and settings changes while SimRail runs.
B. **Doc findability** (from a review of what agents had to search for):
   1. A glossary (`docs/glossary.md`): train ↔ serie ↔ modules ↔ channels ↔
      tags (`DIS_`, `PNL_`, `DMI_`, `EVC_`, `SRV_`, `SIM_`, `SRC_`, `RBC_`) ↔
      `web/screens.mjs`; block, prologue, ring, session, record kinds, peer.
   2. "Facts at a glance" atop protocol-etcs.md (units, `T_TRAIN`, L_MESSAGE
      bytes vs L_PACKET bits, packet numbering per direction, message 33
      `Q_SCALE`, `Q_LINK=1`, SR hold, minimum sim input, compare outcomes),
      and split it into wire format vs sessions and recipes.
   3. tools.md by task: a "which tool for what" table first, recipes for
      "identify a session's blocks" and "check a block", the env tables as
      reference below.
   4. One gotchas page linking each pitfall to its source (sparse prologue,
      fixed, see [worklog.md](worklog.md); fast rings before the fix, tag
      endianness, PowerShell env vars and `Select-Object -First`, `captures\`
      from worktrees, `EVC_` tag check, Q_LINK).
   5. AGENTS.md docs index: the glossary.
   AGENTS.md's Captures and Names sections can then shrink to pointers.
C. **Every train's screens: the ones not yet seen live.** The automatic view
   (one reload per cab load, follows train changes) and the regions of the
   Impuls 2, E186, Dragon2, EN76 and Pendolino are confirmed in the game
   ([worklog.md](worklog.md)). Open: the EN96 (same layout as the EN76,
   still marked estimated), the ČD 163 (`cd_163`, `radio_vo67`) and the
   Koliber radio's region (`estimate: true` in `web/screens.mjs`; the view
   marks them and its warning button switches to the whole display), and
   each one's sockets (`MODULE_SOCKETS`: pyscreen with or without io).
D. **Taps into the game: leftovers.** Taps and long presses work in the
   game (DMI, Train data entry, the Impuls 2 cab screen's menu pages; both
   screens stay in step, [worklog.md](worklog.md),
   [input.md](input.md#into-the-game)); no screen needs drags. Open: bus
   messages (`join` / `send` on `evc_dmi`); why the first run's releases
   were held back (all came in one `run()` when the old train was
   unloaded; not reproduced offline, not seen since `tap`).

## Next steps

1. **RBC decoder, field level**: decode packets 3, 44, 68, 88 and the rest of
   72 in `tools/decode_rbc.mjs`.
2. **Scripted RBC, beyond cohost's CLI**: the same in the browser page
   (`web/cohost.html`), a longer synthetic track (MA extension, speed
   changes), and the level acknowledgement in the script.
3. **36wed menu pages and radio.** The menu pages (Komunikaty,
   Prędkościomierz, Drzwi, ...) are picked by touch on the in-game screen;
   setting `menuposition` / `menuposition1` in replayed snapshots didn't change
   the page, so the mirrored view may stay on the main page while the cab
   shows another (needs a session where the driver changes pages: does it
   show in `pyscreen`, `io`, or nowhere?). Since the 36wed taps (item D) the
   browser's page follows when the pages are tapped in the browser; touches
   in the game still don't reach it. The radio (`koliber`, one per cab end)
   now shows in the automatic view once the game made it (worklog). Open:
   check that in the game; what its `pyscreen` sends on a change (channel
   switched, a call: none seen yet); the relay draws the radio made last,
   not the active cab end's (pairing by environment order holds for the
   Impuls and EN76 but is reversed on the Dragon2).
4. **More than one instance of a module**: the memtap capture `150934` had
   two DMI instances, and the hook's first run four cab environments with a
   `pyscreen` each; the picker lists per module and the relay picks the
   busiest, so choosing a specific instance in the UI (today only
   `block=<channel>` in the URL) is open. Item C's instance records show how
   many there really are.
5. **Multi-screen view follow-ups**: route taps from
   `cabview.onTap(x, y, screen)` to the page's own module without `--inject`
   (with it, DMI taps go to both, item D); merge `web/main.mjs` into the view (start-up is duplicated in
   `web/guest.mjs`), and test on Safari. Grid layout follow-ups (the grid
   itself is done, worklog): test on a real tablet; choose the arrangement
   (order, which screen is large) instead of the automatic grid; a numeric
   `scale` is ignored in the grid; with many screens, pages of cells
   instead of all in one.
6. **Tablet polish**: test on a real tablet (fullscreen and wake lock buttons
   exist, browser-view.md "UI"; wake lock needs a secure page, so it is
   hidden over `http://<pc-ip>`), regions per device.
7. **Tablet input** ([input.md](input.md)).
   - Hardware keys around the cab screens: only the E186's are MQTT topics
     (`physics_input_traxx_e186/display1_F1`, ..., seen subscribed in the
     game log); the ED250's `display1/2_F*` and all Dragon2 display keys
     are not (input.md "Which display keys are MQTT inputs"). So the
     server-side MQTT client with an allow-list (design in input.md) would
     serve the E186 alone: on hold until a second train's keys become
     topics. Touch on the module is no route for `traxx_renderer`,
     `dragon2` or `pendolino` (they ignore it).
   - **Button presses from areas on the display** (user, 2026-12-16): tap
     areas drawn on or around a screen in the view (the ED250's F-keys under
     each display, Dragon2's TDD bar and keypad, the E186's soft keys) that
     press the game's own hardware button. The keys exist in the game
     (`Physics_Input_ED250` `display1/2_F*`, Dragon2's page and keypad
     handling in its cab controller), just not on MQTT. Routes to look into:
     the hook calling the game's own input path for a key (IL2CPP: find
     what a cab click on that button writes, e.g. the input enum member or
     the controller field, and whether it can be set from outside without
     side effects); synthesizing the click on the 3D cab button (Unity
     raycast: brittle); MQTT for the E186 only. Then a per-train key map
     (hit area → key) in `web/`, sent like `tap` through `/hook/cmd`
     (`--inject` only).
   - ETCS DMI in the game: taps through the hook's `input`, built (item D).
8. **Code signing** (no certificate yet): CA certificate, Azure Artifact
   Signing or SignPath Foundation; see [release.md](release.md#code-signing).
9. **Start a test session faster** ([game-launch.md](game-launch.md)): the
   proposed `mise run game:start -- --train 36wed|e186 [--hook]`
   (`steam.exe -applaunch 1422130 -skipsplashscreen`, the inject loop, and
   a generated test scenario with the train fixed). Open checks, one game
   start each: does `-skipsplashscreen` skip the intro; what `-scene`
   does; does a scenario in `MissionData` show in the menu. Decision for the
   user: a test scenario has to go into the game install unless
   `MissionData` loads scenarios.
10. **Start-up cache for a late attach**: the relay (or the DLL) keeps each
    module's start-up messages (pyscreen/io schema, the EVC's `imperial`,
    `language`, `setSerie`) on disk, per module, and replays them when the
    hook attached after the cab loaded (`late`, browser-view.md), so the
    screens draw without a cab reload. Open: which train is loaded when the
    instance records came before the hook (channels and tags may tell; a
    stale cache from another train must not be served).

### The older route: memtap

The hook replaces memtap for live use; these matter only for captures and
the memtap relay (`mise run live`, `--live`).

12. **Bigger memtap ring** (optional): a bigger ring in `instrument.mjs` (e.g.
    8 MiB) for pauses such as GC. `blockRecords()` and the live relay still
    deliver memtap's ring duplicates of old captures (13 in the 36wed ring of
    `135454`).
13. **memtap relay checks**: E186 with memtap started before and after the
    cab, and the ETCS DMI's block chosen by its `DMI_` tag
    ([browser-view.md](browser-view.md#live-relay)).
14. **Long sessions**: memtap's ring files grow without bound (E186 pyscreen
    about 160 KB/s, 36wed pyscreen + io ~780 KiB/s); the relay replays at most
    the last 32 MiB plus the prologue to a new client. A rotating or
    size-capped memtap output would bound disk use.
15. **36wed ring silences in memtap captures**: the 36wed block stops
    growing for minutes while the evc and dmi rings keep growing
    (`163055`'s `ring_1f39a3ea270.bin` 17:30:03 to ~17:32:20; `150934`'s
    `1dee4afa270`: 11 gaps > 1 s, largest 229 s, memtap 10,756 B lost;
    `161111` 9 gaps, largest 86 s; `161858` 19). Unknown whether the game
    stopped sending, the module stopped running, or memtap stopped draining
    that block. (The dmi `-2` gaps of `150934` are a quiet bus: each ends
    when the evc reopens `evc_dmi`, [capture.md](capture.md).) Nothing like
    it seen through the hook since 0.2.0 (the page-side `io` fix, worklog),
    so only for memtap use.
16. **`check_capture.mjs` on big rings**: it runs out of memory on
    `163055`'s 1.9 GB 36wed ring (unchecked; over an hour at ~6.3 GB with a
    28 GB heap), and it flags a dmi block's quiet start (one gap that ends
    when the evc opens `evc_dmi`, nothing sent yet) as not clean.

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
  capture stream's `from`, and the memtap relay's history keeps only the
  last one. `io` type 2 is full state, so values are right, but its
  `error_code` events in the skipped part are lost: a page that joins late
  doesn't list the cab's messages raised before it joined (until they are
  cleared and raised again). Fixed for the hook relay (it keeps the last
  `io` message per message id, browser-view.md "Late join"); open for
  `REPLAY_FROM`, the capture stream and the memtap relay
  (`server/live-stream.mjs`), and for a hook relay that connects after the
  cab load (the DLL's history is the first 128 KiB per socket only).
- The capture stream loops by re-sending the same records into the same guest
  instance; fine for pyscreen (full snapshots), not meaningful for ETCS.
- `web/index.html` (the old single view) without `module` still shows the
  E186's; `view.html` and `/` follow the loaded train (or open the picker).
- The auto view needs instance records: with a DLL older than them it waits
  for a cab forever (open the picker instead).
- A module's first load in a browser fetches each file with a synchronous XHR
  (dragon2: 217 files, 3.8 s at 10 ms latency); later loads preload the paths
  it read before (`web/files.mjs`). A list shipped per module would fix the
  first load if it matters.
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
  - A late attach (app started after the cab loaded) misses the module
    names and the one-time start-up (schema, `setSerie`): nothing can draw
    until the cab is reloaded. The browser says so (`late`,
    [browser-view.md](browser-view.md)); next steps item 10 would avoid it.
    Unchecked in the game: that a cab reload makes `createModule` run again
    (if the game keeps modules loaded, instances stay `?` and the notice
    stays up).
- **Relay from the hook**: an unnamed `io` that only Unity talks on (`SIM_`)
  can't be named by tags and gets no history; a hook without the hello record
  (a DLL older than the relay) is dropped after 5 s, so the exe and DLL must
  come from the same build. A page stream's queue is unbounded: a stalled
  client grows it until its 30 s write timeout ends the stream
  (`shortcut:` in `hook.rs`). The LAN address shown is the default route's
  only, not every adapter's (`lan_ip()` in `app.rs`). A killed app (not
  closed) leaves its waiting injector (`simrail-hook inject --wait`) behind;
  it injects at the next SimRail start and exits.

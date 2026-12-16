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
   missed, the browser asks for a cab reload: check that the reload names
   the modules and the screens then draw); E186 live (`traxx_renderer:main`, `:speedo`, `:radio`); latency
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
C. **Every train's screens, picked from what the game loaded: confirm in the
   game.** Built and checked offline (DLL names each instance's module and
   environment, `/feed/live/loaded`, the view opens on the current train's
   screens and follows train changes; [worklog.md](worklog.md)). Instance
   records confirmed in the game ([bus-hook.md](bus-hook.md#in-the-game),
   second run). A train reload made the view reload several times (new
   instances ~30 s before the old ones die, the radio busy then idle); now
   settled, sticky and newest-wins (`followTrain()`, browser-view.md). Open:
   that `/` shows the Impuls's `36wed:main` + DMI (+ the radio once busy)
   with one reload per cab load, and that switching trains switches the
   view; then each other train: confirm or fix the `estimate: true` regions
   in `web/screens.mjs` (the view and the picker show them marked as
   estimated; the view's warning button switches to the whole display) and its sockets (`MODULE_SOCKETS`: pyscreen with or
   without io). Dragon2's regions are measured from the module (worklog):
   check `dragon2:main` + `dragon2:tdd` with a live Dragon2 cab. Its TDD
   keys (TDD 1, TDD 2, NAPĘD, ...) are handled by the game, not the module,
   so a tap on the page can't reach them through `tap`; if they are MQTT
   inputs (input.md), that is the way.
D. **Find why the 36wed (Impuls 2) display stops getting records for minutes
   while driving.** Hook run 2026-12-15: the status page in the browser
   showed stale values for minutes (power while lowering the pantograph)
   although the hook recorded `pyscreen` steadily at ~100 messages/s in the
   active cab; so look at the relay and page side first (snapshot handling,
   `isPyscreenSnapshot`, which channel was served). Found and fixed on the
   page side: the module reads `io` once per frame and the page delivered
   all queued `io` messages before one frame, so short `io` events (the
   message list's `error_code` handshake) were lost below ~60 fps
   ([protocol-pyscreen.md](protocol-pyscreen.md#io-36wed), worklog). Still
   open: whether a stale power reading has another cause (check in the game
   with the fix), and the memtap-era silences below. Seen live in `20261203-163055` (user driving, `mise run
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
E. **DMI taps into the game: check `tap` in the game.** First runs
   (2026-12-15, two-request `input` taps): the game's DMI reacts and the
   pick is the drawn DMI, but releases from the page came late or
   interleaved (keypad auto-repeat, "hangs"). Now one `tap dmi x y` per tap,
   the DLL times press and release and serializes taps, and the page's DMI
   gets the same tap ([worklog.md](worklog.md)). Run the test plan
   ([bus-hook.md](bus-hook.md#input-in-the-game-test-plan)): one digit per
   tap also when tapping fast, browser and game DMI show the same entry, the
   pick follows a cab change. `tap` in the game (second run): DMI taps work;
   once a tap moved the game's DMI and not the browser's (the page released
   one frame after its press; not reproduced). Holding the page's tap 6
   frames like the DLL broke Train data field taps (the relayed EVC answer
   came before the page's release, which reselected the field); back to a
   1-frame hold ([input.md](input.md#into-the-game)): check in the game that
   Length, Brake percentage, Max speed move on in both DMIs. Impuls 2 cab
   screen taps (`tap 36wed`, its menu pages, item 3) are wired the same way
   since then: check them in the game. Open: why the first run's releases were held
   back (all came in one `run()` when the old train was unloaded; not
   reproduced offline), long press (SR ack) and moves, bus messages (`join`
   / `send` on `evc_dmi`).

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
   show in `pyscreen`, `io`, or nowhere?). Since the 36wed taps (item E) the
   browser's page follows when the pages are tapped in the browser; touches
   in the game still don't reach it. The radio is `koliber`, one per cab end
   (instance records, second run). In the automatic view it comes and goes
   (in the game, 2026-12-16): it is added only once its channel has traffic
   (`followTrain()`: activity adds), and its traffic depends on something
   else activating it, so whether it shows varies from cab load to cab load.
   Pin down what makes the radio's `pyscreen` talk (cab activation, the radio
   switched on, a call) and whether the view should show the active cab's
   radio from the start (it pairs with the cab end, not by activity).
4. **More than one instance of a module**: the memtap capture `150934` had
   two DMI instances, and the hook's first run four cab environments with a
   `pyscreen` each; the picker lists per module and the relay picks the
   busiest, so choosing a specific instance in the UI (today only
   `block=<channel>` in the URL) is open. Item C's instance records show how
   many there really are.
5. **Multi-screen view follow-ups**: route taps from
   `cabview.onTap(x, y, screen)` to the page's own module without `--inject`
   (with it, DMI taps go to both, item E); merge `web/main.mjs` into the view (start-up is duplicated in
   `web/guest.mjs`), and test on Safari. **Grid layouts** (user, 2026-12-16):
   show several screens at once instead of one at a time, e.g. two side by
   side, or two side by side plus one below; chosen in the view (or the
   URL), kept per device, fitted to the window or tablet, taps still routed
   to the screen under the finger.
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
   - ETCS DMI in the game: taps through the hook's `input`, built (item E).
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
11. **Port the release server to Rust, into the app window** (study,
    2026-12-15). The release only uses the hook relay: ~900 lines of JS
    (`server/main.mjs` routes, `server/hook-stream.mjs`, the parts of
    `src/tap.mjs` and `src/node/hook_discovery.mjs` it needs,
    `server/assets.mjs`, `release/cli.mjs` + `hook.mjs`); in Rust about
    900-1,100 lines plus ~300 of ported tests, std only or `tiny_http`, `web/`
    and `src/` embedded (~195 KB). Gains: one ~6 MB exe instead of 5.4 MB +
    100 MB, zip ~2.9 MB instead of 42.7 MB, no Node SEA, CLI process, job
    object or log scraping (the window reads status directly). Risk: two
    relays to keep in sync while the Node server keeps `--capture`, `--live`
    and cohost for development; the relay is the most-fixed code, so remove
    `--hook` from Node when Rust has it, and test the browser contract
    (`/feed/live/loaded`, the stream) end to end. Staged:
    1. Done 2026-12-16: the server no longer runs game wasm; `/game/manifest`
       is gone ([worklog.md](worklog.md)). Open: measure start-up on a real
       tablet (only emulated latency so far).
    2. Measure the whole hook stream's bandwidth in a busy cab (36wed with
       ETCS, E186) and the history size on connect: it decides between a dumb
       pipe (Rust forwards the DLL stream, the relay logic runs in the browser
       in its existing JS; ~300 lines of Rust) and a full Rust relay.
    3. Port once the relay has gone a few weeks without fixes: the server in
       `native/cabview-app` with a headless `serve` mode, findGame and the
       inject loop; status read directly.
    4. Delete the Node `--hook` relay (if ported), `release/cli.mjs` and the
       SEA build; Node stays for the developer tools.
    Alternatives looked at: a smaller Node build, bun or deno compile (~40-100
    MB, little gain).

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
  come from the same build; `findHook()` runs `tasklist` (~1 s) per
  reconnect while a discovery file exists.

# Backlog

Next steps, roughly in order, and known issues. Background:
[architecture.md](architecture.md), [capture.md](capture.md),
[protocol-etcs.md](protocol-etcs.md), [browser-view.md](browser-view.md).

## Next steps

1. **Impuls 2 capture with the evc ring**: done (`20261203-135454`). The sim
   peer's statements, the state timeline and the RBC channel
   (`rbc_<phone>`, binary Subset-026 messages) are in
   [protocol-etcs.md](protocol-etcs.md#in-game-session-with-the-evc-capture-20261203-135454-36wed).
2. **Fix memtap on fast rings** (in progress, branch `fix/memtap-resync`):
   scanning blocks draining, and `Drain` races the writer after an overrun
   ([capture.md](capture.md#known-issue-memtap-on-fast-rings)). Needed before
   any 36wed cab-screen capture is usable for replay or live relay.
3. **RBC and balise decoder** (e.g. `tools/decode_rbc.mjs`): split the
   `rbc_<phone>` messages into `NID_MESSAGE`, `T_TRAIN`, `NID_ENGINE` /
   `M_ACK` and packets, and decode the `etcs::telegram` bit strings (balise
   header, packets), so the MA (message 33) and the position reports can be
   read.
4. **Replay the evc from the capture**: feed the captured `evc_sim` traffic
   (socket 1 from `SIM_#1`) and the RBC's replies (socket 4) into a fresh
   `evc.wasm`, like `mirror.mjs` does for the DMI, and check it reaches
   Level 2 / FS (`etcs::level=2`, `etcs::mode=0` at 801930 in the capture).
   The RBC replies are a fixed script here, so they only fit while the replayed
   EVC sends what the captured one did.
5. **Script an RBC and balises in cohost**: an `RBC_` peer that answers
   155/159/129/136 with 32/8/24/33, and `etcs::telegram` at `distance`, so
   Level 2 / FS works without a capture.
6. **36wed cab screens in the browser view**: `web/screens.mjs` has no table
   for `36wed` yet; the `135454` ring has its `pyscreen` + `io` (usable after
   item 2 for new captures; the existing one has gaps).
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
- **Level 2 / FS offline**: needs items 3-5 (the capture now has the RBC and
  balise traffic); selecting Level 2 in cohost
  makes the EVC ask for RBC data (`EnterRBCdata()`) and nothing answers.
- **memtap on fast rings** loses data and writes torn, reordered and duplicate
  records (item 2, [capture.md](capture.md#known-issue-memtap-on-fast-rings)).
- `blockRecords` keeps ring records whose timer equals the prologue's last one,
  so the records at that one timestamp can be delivered twice (in the 36WEd
  capture, one 18-byte message at 6250156 for block `1ac`). The live relay
  drops ring records identical to the prologue's at that timer;
  `blockRecords` could do the same.
- The capture stream loops by re-sending the same records into the same guest
  instance; fine for pyscreen (full snapshots), not meaningful for ETCS.
- The browser view's default module (no `module`/`screens` given) is the E186's.
- The start-up manifest only lists files read during `init()`; the DMI reads
  about 20 more (symbols, a font) later, which the page fetches with synchronous
  XHR (status `sync reads`). A static per-module list, or a longer dry run,
  would avoid the stalls.
- What the game does on shutdown (`on_quit_request`, `on_quit`) is unverified;
  `screen.shutdown()` resolves `on_quit` and cancels pending receives.

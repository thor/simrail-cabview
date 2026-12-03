# Backlog

Next steps, roughly in order, and known issues. Background:
[architecture.md](architecture.md), [capture.md](capture.md),
[protocol-etcs.md](protocol-etcs.md), [browser-view.md](browser-view.md).

## Next steps

1. **Capture with the evc ring** (steps in [capture.md](capture.md#next-capture-evc-ring-included)).
   This unblocks Level 2 / FS offline: learn what the game's sim peer sends on
   `evc_sim` (`speed`, `distance`, `etcs::telegram`, ...) and how the RBC is
   connected (an extra channel such as `rbc_<phone>`?), then script it in cohost.
2. **Live relay: try it in the game.** `server/main.mjs --live captures`
   follows memtap's files (see [browser-view.md](browser-view.md#live-relay)),
   tested offline with `fake_memtap.mjs` (E186) and `ring_host.mjs` + memtap
   (DMI). Still to check in a real session: latency on the tablet, E186 with
   memtap started before and after the cab, the ETCS DMI (block chosen by its
   `DMI_` tag), and a cab reload taking over.
3. **Long sessions**: memtap's ring files grow without bound (pyscreen about
   160 KB/s); the relay replays at most the last 32 MiB plus the prologue to a
   new client. A rotating or size-capped memtap output would bound disk use.
4. **Screen picker**: done for known modules (`web/picker.html`, tables in
   `web/screens.mjs`, live thumbnails; see [browser-view.md](browser-view.md)).
   Open: list only the current train's modules (from the live feed instead of
   `modules=`), tables for more trains, and more than one instance of a module
   (the 36WEd capture has two DMIs, told apart only by `block`).
5. **Multi-screen with swipe**: done (`web/view.html`). Swipes and keys stay
   local; taps reach `cabview.onTap(x, y, screen)`, to be routed to the module
   once tablet input exists (item 7). Open: merge `web/main.mjs` into the view
   (start-up is duplicated in `web/guest.mjs`), and test on Safari.
6. **Tablet polish**: test on a real tablet, fullscreen and wake lock, regions
   per device.
7. **Tablet input** ([input.md](input.md)).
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
- **Level 2 / FS offline**: blocked on item 1; selecting Level 2 in cohost
  makes the EVC ask for RBC data (`EnterRBCdata()`) and nothing answers.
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

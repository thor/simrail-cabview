# Backlog

Next steps, roughly in order, and known issues. Background:
[architecture.md](architecture.md), [capture.md](capture.md),
[protocol-etcs.md](protocol-etcs.md), [browser-view.md](browser-view.md).

## Next steps

1. **Capture with the evc ring** (steps in [capture.md](capture.md#next-capture-evc-ring-included)).
   This unblocks Level 2 / FS offline: learn what the game's sim peer sends on
   `evc_sim` (`speed`, `distance`, `etcs::telegram`, ...) and how the RBC is
   connected (an extra channel such as `rbc_<phone>`?), then script it in cohost.
2. **Live relay.** A process that follows memtap's live records and serves the
   same tap-record stream as `/feed/capture` (`writeTapStream` in
   `server/capture-stream.mjs` takes any async iterable of record batches),
   plus a reconnecting feed in `web/feed.mjs`. Everything after `Feed.push()`
   stays as it is. Open points: memtap is a PowerShell script writing files;
   the relay needs its records as a stream (tail the capture files, or a
   variant that writes to stdout or a socket), and late joiners need the block's
   prologue (schema, ETCS join burst) before the live tail.
3. **Live ETCS DMI on the tablet**: mirror the in-game DMI from live `evc_dmi`
   traffic. Mirroring a capture already works in Node (`src/mirror.mjs`) and in
   the browser (`?module=dmi&region=0,0,640,480&block=1ac&from=6470000` on the
   36WEd capture shows FS); what's missing is the live feed (item 2).
4. **Screen picker start page**: list the screens available for the current
   train, ideally with a live or recent preview thumbnail each, and let the user
   pick one. Screens come from the module(s) the train uses and their regions on
   the sheet (today only the E186 has a table: `main`, `speedo`, `radio` in
   `web/main.mjs`), so region tables are needed per train/module. The current
   train will come from the live feed.
5. **Multi-screen with swipe**: select several screens and swipe between them
   on the tablet. The swipe is handled locally for navigation and must **not**
   be forwarded to SimRail as touch input; only deliberate taps on a screen
   count as input, once tablet input exists.
6. **Tablet polish**: test on a real tablet, fullscreen and wake lock, regions
   per device.
7. **Tablet input.**
   - Cab screens: buttons go through the game's input system
     (`physics_input_traxx_e186/display1_F1`, ...), not the bus, so the tablet
     needs another way to trigger them (for example SimRailConnect's commands).
   - ETCS DMI: touch would need the DMI's outgoing `evc_dmi` commands (or
     input events) injected into the game's bus; memtap is read-only and can't.
     Offline, `ui.input(type, x, y)` with type 0 press / 2 move / 1 release,
     normalized and y up, already drives the DMI (cohost).

## Known issues

- **Atlas larger than 8192 texels**: the E186 atlas is 1141x7336. On GPUs with
  `MAX_TEXTURE_SIZE` < 8192 the renderer halves it (test with `maxtex=4096`),
  which softens text and washes out solid fills (they sample a single white
  texel). Splitting the atlas into tiles (and remapping UVs per draw command)
  would fix it.
- **Level 2 / FS offline**: blocked on item 1; selecting Level 2 in cohost
  makes the EVC ask for RBC data (`EnterRBCdata()`) and nothing answers.
- `blockRecords` keeps ring records whose timer equals the prologue's last one,
  so a wrapped ring can repeat the records at that one timestamp (a one-shot
  ETCS message there could be delivered twice). Not seen in the existing captures,
  whose rings start with the prologue.
- The capture stream loops by re-sending the same records into the same guest
  instance; fine for pyscreen (full snapshots), not meaningful for ETCS.
- The browser view's region table and default module are E186-specific.
- The start-up manifest only lists files read during `init()`; the DMI reads
  about 20 more (symbols, a font) later, which the page fetches with synchronous
  XHR (status `sync reads`). A static per-module list, or a longer dry run,
  would avoid the stalls.
- What the game does on shutdown (`on_quit_request`, `on_quit`) is unverified;
  `screen.shutdown()` resolves `on_quit` and cancels pending receives.

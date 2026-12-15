# Worklog

Finished work and its key results, moved here from [backlog.md](backlog.md).
The linked doc sections hold the full story; open follow-ups stay in the
backlog.

## Capture and memtap

- **Capture + live relay in the game (Impuls 2)**: `20261203-150934`, verdict
  in [capture.md](capture.md#existing-captures); the user now runs it with
  `mise run live:lan`. No block has resyncs, reversals or torn records with the
  fixed memtap; the evc after the cab reload is clean; the relay took over the
  reloaded cab's blocks by itself.
- **memtap on fast rings fixed**: background scan, drains keep only whole,
  unoverwritten records; `tools/memtap_selftest.ps1` checks it offline
  ([capture.md](capture.md#memtap-on-fast-rings-fixed)). In the game
  (`20261203-150934`): no torn or reordered records (the 36wed block's
  silences and 10,756 B lost are [backlog.md](backlog.md) item D). `blockRecords()` and the
  live relay sort the reordered records of old captures by timer; they still
  deliver memtap's ring duplicates (13 in the 36wed ring of `135454`).
- **Sparse prologue tail fixed**: a nearly full prologue keeps taking small
  records only, so its last time lies past what it covers, and
  `blockRecords()` and the live relay's history dropped every ring record
  older than it. Both now use `mergeBlock()` / `prologueOverlap()` in
  `src/tap.mjs`: ring records the prologue holds are matched by content, the
  rest merged in time order. Recovered: in `20261203-135454` 2467 records of
  DMI block `1de`, 546 of `1e0`, 1407 of the 36wed ring (incl. its reordered
  records), 6 EVC outputs; 17-18 in each `043012` DMI block; 504 in each E186
  capture. The records at the prologue's last timer are no longer delivered
  twice. `mirror.mjs` on `1de` gets 6921 records instead of 4455 (at 700000 it
  shows the Main menu and SHP instead of Driver ID entry); `evc_replay.mjs` is
  unchanged (Level 2 / FS at 801909; 6198 sim statements instead of 6201, the
  3 boundary duplicates gone). Tests: `src/tap.test.mjs`,
  `server/live-stream.test.mjs`.
- **Impuls 2 capture with the evc ring**: `20261203-135454`. The sim peer's
  statements, the state timeline and the RBC channel (`rbc_<phone>`, binary
  Subset-026 messages) are in
  [protocol-etcs.md](protocol-etcs.md#in-game-session-with-the-evc-capture-20261203-135454-36wed).

## ETCS

- **RBC and balise decoder**: `tools/decode_rbc.mjs`; findings in
  [protocol-etcs.md](protocol-etcs.md#in-game-session-with-the-evc-capture-20261203-135454-36wed).
- **Replay the evc from the capture**: `src/evc_replay.mjs`. A fresh
  `evc.wasm` reaches Level 2 / FS at 801909 (capture 801930); see
  [protocol-etcs.md](protocol-etcs.md#replaying-the-evc).
- **Scripted RBC and balises in cohost**: `src/rbc_peer.mjs`,
  `DRIVE`/`RBC`/`BALISE` in cohost; Level 2 / FS offline, see
  [protocol-etcs.md](protocol-etcs.md#level-2--fs-with-a-scripted-rbc).

## Browser view and input

- **36wed cab screens in the browser view**: `web/screens.mjs` has
  `36wed:main` (the whole 1024x768 display; rendered from `150934` block
  `1ded8aaa270`, see
  [browser-view.md](browser-view.md#screens-picker-and-multi-screen-view)).
- **Screen picker** for known modules: `web/picker.html`, tables in
  `web/screens.mjs`, live thumbnails; see [browser-view.md](browser-view.md).
- **Multi-screen with swipe**: `web/view.html`. Swipes and keys stay local;
  taps reach `cabview.onTap(x, y, screen)`.
- **Touch in the browser**: `web/input.mjs` (`input=1` / `input=tap`), and a
  fully interactive evc + dmi page (`web/cohost.html`); see
  [input.md](input.md).

## Tooling

- **Capture check and unit tests**: `tools/check_capture.mjs` and `npm test`
  (`node --test src/ web/ server/`).

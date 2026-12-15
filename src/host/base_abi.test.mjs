import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BaseAbi } from './base_abi.mjs';
import { Bus, KIND } from './bus.mjs';

// A guest that logs what it receives and re-arms its receive right away, as
// the modules do; a UI whose frames are logged.
function setup(withUi = true) {
  const log = [];
  const base = new BaseAbi({ copyIn: d => d[0] }, { bus: new Bus(), clock: {} });
  const arm = s => { s.pending = { resolve: (kind, tag, index, ptr) => { arm(s); log.push(`${s.name}:${ptr}`); } }; };
  for (const name of ['pyscreen', 'io']) arm(base.sockets.get(base.open(name, 0)));
  if (withUi) base.ui = { frames: 0, frame() { this.frames++; log.push('frame'); return true; } };
  return { base, log, send: (h, n) => base.inject(h, { kind: KIND.MESSAGE, tag: 1, index: 1, data: new Uint8Array([n]) }) };
}

test('pump runs a frame between two io messages, so a one-message button press is seen', () => {
  const { base, log, send } = setup();
  for (const n of [1, 2, 3]) { send(1, n); send(2, n); }
  base.pump();
  assert.deepEqual(log, ['pyscreen:1', 'pyscreen:2', 'pyscreen:3', 'io:1', 'frame', 'io:2', 'frame', 'io:3']);
  log.length = 0;
  base.ui.frame(); // the host loop's own frame
  send(2, 4);
  base.pump();
  assert.deepEqual(log, ['frame', 'io:4']);
});

test('without a UI, io is delivered as it comes', () => {
  const { base, log, send } = setup(false);
  for (const n of [1, 2]) send(2, n);
  base.pump();
  assert.deepEqual(log, ['io:1', 'io:2']);
});

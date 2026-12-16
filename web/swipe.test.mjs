import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachGestures } from './swipe.mjs';

// A stand-in element: pointer listeners we fire by hand.
const element = () => {
  const on = {};
  return { style: {}, clientWidth: 640, addEventListener: (k, f) => { on[k] = f; }, removeEventListener() {}, fire: (k, e) => on[k]({ pointerId: 1, button: 0, ...e }) };
};

test('a press without movement is a tap with how long it lasted (touch or mouse)', () => {
  const el = element(), taps = [];
  attachGestures(el, { onTap: (...a) => taps.push(a) });
  el.fire('pointerdown', { clientX: 100, clientY: 50, timeStamp: 1000 });
  el.fire('pointermove', { clientX: 104, clientY: 50, timeStamp: 1500 }); // within the slop
  el.fire('pointerup', { clientX: 104, clientY: 50, timeStamp: 3100 });
  assert.deepEqual(taps, [[104, 50, 2100]]);
});

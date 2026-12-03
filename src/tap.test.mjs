import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeRecord, blockRecords } from './tap.mjs';

const rec = (timer, text, kind = 3) => encodeRecord({ sock: 1, kind, timer: BigInt(timer), peer: 1n, data: new TextEncoder().encode(text) });
const cat = list => { const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0)); let o = 0; for (const b of list) { out.set(b, o); o += b.length; } return out; };
const summary = streams => [...blockRecords(streams)].map(r => `${r.timer}:${new TextDecoder().decode(r.data).slice(0, 4)}`);

test('blockRecords: a sparse prologue tail keeps the ring records under it', () => {
  // The prologue filled up: it took the small record at 100 but not the big one at 50.
  const prologue = cat([rec(1, 'big'.repeat(50)), rec(100, 's')]);
  const ring = cat([rec(1, 'big'.repeat(50)), rec(50, 'big2'.repeat(50)), rec(100, 's'), rec(101, 'x')]);
  assert.deepEqual(summary([prologue, ring]), ['1:bigb', '50:big2', '100:s', '101:x']);
});

test('blockRecords: records at the prologue boundary come once', () => {
  const prologue = cat([rec(1, 'a'), rec(7, 'b'), rec(7, 'c')]);
  const ring = cat([rec(7, 'b'), rec(7, 'c'), rec(7, 'd'), rec(8, 'e')]); // wrapped, overlapping at 7
  assert.deepEqual(summary([prologue, ring]), ['1:a', '7:b', '7:c', '7:d', '8:e']);
});

test("blockRecords: the module's own repeats survive", () => {
  const prologue = cat([rec(1, 'a'), rec(1, 'a')]);
  const ring = cat([rec(1, 'a'), rec(1, 'a'), rec(2, 'b'), rec(2, 'b')]);
  assert.deepEqual(summary([prologue, ring]), ['1:a', '1:a', '2:b', '2:b']);
});

test('blockRecords: prologue only, ring only, unwrapped ring', () => {
  const prologue = cat([rec(1, 'a'), rec(2, 'b')]);
  assert.deepEqual(summary([prologue, undefined]), ['1:a', '2:b']);
  assert.deepEqual(summary([undefined, prologue]), ['1:a', '2:b']);
  assert.deepEqual(summary([prologue, cat([prologue, rec(3, 'c')])]), ['1:a', '2:b', '3:c']);
});

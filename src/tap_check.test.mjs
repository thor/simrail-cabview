import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeRecord } from './tap.mjs';
import { checkBlock } from './tap_check.mjs';

const rec = (timer, text, kind = 3) => encodeRecord({ sock: 1, kind, timer: BigInt(timer), peer: 1n, data: new TextEncoder().encode(text) });
const cat = list => { const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0)); let o = 0; for (const b of list) { out.set(b, o); o += b.length; } return out; };

test('a ring in order is clean', () => {
  const r = checkBlock({ ring: cat([rec(1, 'a'), rec(2, 'b'), rec(500, 'c')]) });
  assert.equal(r.clean, true);
  assert.deepEqual(r.records, { prologue: 0, ring: 3, merged: 3, blockRecordsMissing: 0 });
});

test('a torn record, a reversal and a gap are reported', () => {
  const torn = rec(5, 'xxxxxxxxxxxx').slice(10); // a record whose start was overwritten
  const r = checkBlock({ ring: cat([rec(100, 'new'), torn, rec(10, 'old'), rec(5000, 'late')]) }, { gapMs: 1000 });
  assert.equal(r.clean, false);
  assert.equal(r.resyncs.count, 1);
  assert.deepEqual(r.reversals.map(p => p.map(Number)), [[100, 10]]);
  assert.equal(r.gaps.length, 1);
});

test('ring records overlapping the prologue are merged once', () => {
  const prologue = cat([rec(1, 'a'), rec(7, 'b')]);
  const ring = cat([rec(7, 'b'), rec(8, 'c')]); // wrapped ring overlapping the prologue
  const r = checkBlock({ prologue, ring });
  assert.equal(r.records.merged, 3);
  assert.equal(r.duplicates.ring, 0);
  assert.equal(r.clean, true);
});

test('a sparse prologue tail: blockRecords misses nothing', () => {
  // the prologue filled up: it took the small record at 100 but not the big one at 50
  const prologue = cat([rec(1, 'big'.repeat(50)), rec(100, 's')]);
  const ring = cat([rec(1, 'big'.repeat(50)), rec(50, 'big2'.repeat(50)), rec(100, 's'), rec(101, 'x')]);
  const r = checkBlock({ prologue, ring });
  assert.equal(r.records.merged, 4);
  assert.equal(r.records.blockRecordsMissing, 0); // it used to drop the record at 50
});

test("the module's own repeats in the prologue don't make a block unclean", () => {
  const r = checkBlock({ prologue: cat([rec(1, 'a'), rec(1, 'a')]), ring: cat([rec(1, 'a'), rec(1, 'a'), rec(2, 'b')]) });
  assert.equal(r.duplicates.prologue, 1);
  assert.equal(r.records.merged, 3);
  assert.equal(r.clean, true);
});

test('open records name the channels', () => {
  const open = encodeRecord({ sock: 2, kind: 8, timer: 1n, peer: 0x45564320n, data: new TextEncoder().encode('evc_sim') });
  assert.equal(checkBlock({ ring: open }).channels[2], 'EVC  evc_sim');
});

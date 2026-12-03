import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeRecord, LIVE_EDGE } from '../src/tap.mjs';
import { readFeed, JoinGate } from './feed.mjs';

const rec = (timer, kind = 3) => ({ sock: 1, kind, timer: BigInt(timer), peer: 1n, data: new Uint8Array([timer & 255]) });
const edge = { sock: 0, kind: LIVE_EDGE, timer: 0n, peer: 0n, data: new Uint8Array() };

// Serve `list` as a chunked tap stream and read it into a recording feed;
// `seen` notes the gate's state as each record is pushed.
async function read(list, gate) {
  const bytes = list.map(encodeRecord);
  const saved = globalThis.fetch;
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(c) { for (const b of bytes) c.enqueue(b); c.close(); },
  }));
  const pushed = [], stats = { records: 0 };
  const feed = { base: { queued: () => 0 }, push: r => { pushed.push([Number(r.timer), gate.state]); } };
  try { await readFeed('http://x/feed/live', { feed, stats, gate }); } finally { globalThis.fetch = saved; }
  return { pushed, stats };
}

test('live join: history is fed but not shown; shown from the step after the edge', async () => {
  const gate = new JoinGate(true);
  const { pushed, stats } = await read([rec(1), rec(2), edge, rec(3)], gate);
  // Every record reaches the guest, the edge record doesn't.
  assert.deepEqual(pushed, [[1, 'history'], [2, 'history'], [3, 'edge']]);
  assert.equal(stats.records, 3);
  assert.equal(gate.shown, false); // not before the step that delivers the history
  assert.equal(gate.stepped(), true); // that step: show its frame
  assert.equal(gate.shown, true);
  assert.equal(gate.stepped(), false);
});

test('live join: a stream that ends without an edge is shown anyway', async () => {
  const gate = new JoinGate(true);
  await read([rec(1)], gate);
  assert.equal(gate.stepped(), true);
});

test('capture feed: shown from the start', () => {
  const gate = new JoinGate(false);
  assert.equal(gate.shown, true);
  assert.equal(gate.stepped(), false);
});

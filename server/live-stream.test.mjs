import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeRecord, LIVE_EDGE } from '../src/tap.mjs';
import { liveTapStream } from './live-stream.mjs';

const rec = (timer, text, kind = 3) => encodeRecord({ sock: 1, kind, timer: BigInt(timer), peer: 1n, data: new TextEncoder().encode(text) });
const cat = list => { const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0)); let o = 0; for (const b of list) { out.set(b, o); o += b.length; } return out; };

// The history a fresh client gets for a block with these files.
async function history(prologue, ring) {
  const dir = mkdtempSync(join(tmpdir(), 'live-stream-'));
  try {
    writeFileSync(join(dir, 'prologue_b.bin'), prologue);
    writeFileSync(join(dir, 'ring_b.bin'), ring);
    for await (const batch of liveTapStream(dir, 'b', { batch: 1000 })) {
      return batch.map(r => `${r.timer}:${new TextDecoder().decode(r.data).slice(0, 4)}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('live stream: history, then the live edge, then what memtap appends', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'live-stream-'));
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 3000).unref(); // no edge: fail instead of waiting forever
  try {
    writeFileSync(join(dir, 'prologue_b.bin'), cat([rec(1, 'a')]));
    writeFileSync(join(dir, 'ring_b.bin'), cat([rec(1, 'a'), rec(2, 'b')]));
    const seen = [];
    for await (const batch of liveTapStream(dir, 'b', { signal: ac.signal, poll: 5 })) {
      for (const r of batch) seen.push(r.kind === LIVE_EDGE ? 'edge' : `${r.timer}:${new TextDecoder().decode(r.data)}`);
      if (seen.at(-1) === 'edge') appendFileSync(join(dir, 'ring_b.bin'), rec(3, 'c'));
      if (seen.includes('3:c')) ac.abort();
    }
    assert.deepEqual(seen, ['1:a', '2:b', 'edge', '3:c']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('live stream: an empty history still ends with the live edge', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'live-stream-'));
  try {
    writeFileSync(join(dir, 'prologue_b.bin'), new Uint8Array());
    writeFileSync(join(dir, 'ring_b.bin'), new Uint8Array());
    for await (const batch of liveTapStream(dir, 'b')) {
      assert.deepEqual(batch.map(r => r.kind), [LIVE_EDGE]);
      break;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('live history: a sparse prologue tail keeps the ring records under it', async () => {
  const prologue = cat([rec(1, 'big'.repeat(50)), rec(100, 's')]);
  const ring = cat([rec(1, 'big'.repeat(50)), rec(50, 'big2'.repeat(50)), rec(100, 's'), rec(101, 'x')]);
  assert.deepEqual(await history(prologue, ring), ['1:bigb', '50:big2', '100:s', '101:x']);
});

test('live history: records at the prologue boundary come once, open records are left out', async () => {
  const prologue = cat([rec(0, 'chan', 8), rec(1, 'a'), rec(7, 'b'), rec(7, 'c')]);
  const ring = cat([rec(7, 'b'), rec(7, 'c'), rec(7, 'd'), rec(8, 'e')]);
  assert.deepEqual(await history(prologue, ring), ['1:a', '7:b', '7:c', '7:d', '8:e']);
});

// Tap-format record streams over HTTP. The wire format is a plain sequence
// of tap records (src/tap.mjs) in a chunked response; the browser parses it
// with TapStreamParser. A capture replay is one source; the live relay
// (live-stream.mjs) feeds writeTapStream() the same way.
import { encodeRecord, blockRecords } from '../src/tap.mjs';
import { receivedRecords, isPyscreenSnapshot } from '../src/host/feed.mjs';
import { pickBlock, blockStreams } from '../src/node/capture.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Replay one capture block's received records paced by their timer, as batches.
//   block:  capture block address (or part of it); needed if the session has several
//   from:   ms; records before it are sent at once, minus skippable ones (snapshots)
//   to:     ms; stop after the last record at or before it (no loop)
//   speed:  playback rate (1 = real time)
//   loop:   restart at `from` after the last record
//   maxGap: ms; longer pauses in the capture (prologue -> ring) are shortened to this
//   tick:   ms between batches
export async function* captureReplayStream(dir, { block, from = 0, to = Infinity, speed = 1, loop = false, maxGap = 250, tick = 15, signal } = {}) {
  const all = [...receivedRecords(blockRecords(blockStreams(dir, pickBlock(dir, block))))];
  from = BigInt(from);
  const head = all.filter(r => r.timer < from && !isPyscreenSnapshot(r));
  const body = all.filter(r => r.timer >= from && Number(r.timer) <= to);
  if (to !== Infinity) loop = false;
  if (!body.length) { yield head; return; }

  // Virtual time of each record, with gaps compressed.
  const at = new Float64Array(body.length);
  for (let i = 1; i < body.length; i++) at[i] = at[i - 1] + Math.min(Number(body[i].timer - body[i - 1].timer), maxGap);

  yield head;
  do {
    const t0 = performance.now();
    for (let i = 0; i < body.length && !signal?.aborted;) {
      const now = (performance.now() - t0) * speed;
      const batch = [];
      while (i < body.length && at[i] <= now) batch.push(body[i++]);
      if (batch.length) yield batch;
      await sleep(tick);
    }
  } while (loop && !signal?.aborted);
}

// Write batches of records to an HTTP response until the source ends or the
// client goes away.
export async function writeTapStream(req, res, source) {
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  let closed = false;
  res.on('close', () => { closed = true; });
  for await (const batch of source) {
    if (closed) break;
    const parts = batch.map(encodeRecord);
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    if (!res.write(out)) {
      await new Promise(r => {
        const done = () => { res.off('drain', done); res.off('close', done); r(); };
        res.on('drain', done).on('close', done);
      });
    }
  }
  if (!closed) res.end();
}

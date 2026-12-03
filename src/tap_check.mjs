// Integrity of one capture block (prologue + ring, as memtap writes them):
// what it is (channels per socket, time span) and whether its record order can
// be trusted. Environment-neutral; tools/check_capture.mjs is the CLI.
//
// - resyncs: places where the parser had to skip bytes to find the next record
//   (a torn record; memtap before the fast-ring fix, docs/capture.md)
// - reversals: a ring record older than the one before it, in file order
//   (blockRecords() sorts them back into time order)
// - duplicates: identical records (socket, kind, time, peer, payload) within
//   the prologue (the module's own repeats) or within the ring (real repeats,
//   or memtap re-reading after an overrun)
// - gaps: pauses between consecutive records of the merged block longer than
//   gapMs (loss, or the bus simply being quiet: judge against its cadence)
// - blockRecordsMissing: merged records that blockRecords() doesn't deliver.
//   Both now use mergeBlock() (src/tap.mjs), so this is 0 unless they drift
//   apart again (it was the sparse prologue tail; docs/backlog.md item B)
import { records, blockRecords, mergeBlock } from './tap.mjs';

export { mergeBlock };

const tagName = tag => String.fromCharCode(tag >>> 24, (tag >>> 16) & 255, (tag >>> 8) & 255, tag & 255);
const key = r => `${r.sock}/${r.kind}/${r.timer}/${r.peer}/${Buffer.from(r.data).toString('hex')}`;

export function checkBlock({ prologue, ring }, { gapMs = 1000 } = {}) {
  const resyncs = { count: 0, bytes: 0 };
  const parse = buf => (buf ? [...records(buf, n => { resyncs.count++; resyncs.bytes += n; })] : []);
  const pro = parse(prologue), raw = parse(ring);
  const kept = mergeBlock(pro, raw);
  // What blockRecords() (used by decode_text, mirror, evc_replay, ...) leaves out:
  // a guard that it keeps merging like mergeBlock().
  const delivered = new Map();
  for (const r of blockRecords([prologue, ring])) delivered.set(key(r), (delivered.get(key(r)) ?? 0) + 1);
  let blockRecordsMissing = 0;
  for (const r of kept) {
    const n = delivered.get(key(r));
    if (n) delivered.set(key(r), n - 1); else blockRecordsMissing++;
  }

  const reversals = [];
  for (let i = 1; i < raw.length; i++) if (raw[i].timer < raw[i - 1].timer) reversals.push([raw[i - 1].timer, raw[i].timer]);

  // Repeats inside the prologue are the module's own (only it writes the
  // prologue); repeats in the ring may come from memtap re-reading.
  // The ring repeats the prologue until it wraps, so a ring copy counts as a
  // duplicate only beyond the copies the prologue itself has.
  const count = list => list.reduce((m, r) => m.set(key(r), (m.get(key(r)) ?? 0) + 1), new Map());
  const proCount = count(pro), ringCount = count(raw);
  const duplicates = { prologue: 0, ring: 0, examples: [] };
  for (const n of proCount.values()) duplicates.prologue += n - 1;
  for (const r of raw) {
    const k = key(r), excess = ringCount.get(k) - Math.max(1, proCount.get(k) ?? 0);
    if (excess > 0) { duplicates.ring += excess; ringCount.set(k, ringCount.get(k) - excess); if (duplicates.examples.length < 3) duplicates.examples.push(r.timer); }
  }

  const gaps = [];
  let largestGap = 0;
  for (let i = 1; i < kept.length; i++) {
    const d = Number(kept[i].timer - kept[i - 1].timer);
    largestGap = Math.max(largestGap, d);
    if (d > gapMs) gaps.push([kept[i - 1].timer, kept[i].timer]);
  }

  const channels = {};
  for (const r of [...pro, ...raw]) if (r.kind === 8) channels[r.sock] = `${tagName(Number(r.peer & 0xffffffffn))} ${new TextDecoder().decode(r.data)}`;

  const clean = resyncs.count === 0 && reversals.length === 0 && duplicates.ring === 0 && gaps.length === 0;
  return {
    channels,
    span: kept.length ? [kept[0].timer, kept.at(-1).timer] : undefined,
    records: { prologue: pro.length, ring: raw.length, merged: kept.length, blockRecordsMissing },
    resyncs, reversals, duplicates, gaps, largestGap, clean,
  };
}

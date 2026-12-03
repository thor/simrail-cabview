// Checks a memtap session recorded from tools/ring_stress.mjs: every ring file
// must parse without resyncs, every payload must match its sequence number,
// and sequence numbers must strictly increase (no reordering, no duplicates).
// Gaps (records memtap lost to overrun) are allowed and reported.
//
// usage: node tools/check_ring_seq.mjs <session dir> [--expect-gaps]
//   --expect-gaps  also fail if nothing was lost (the run didn't exercise overruns)
// Exit code 0 = pass, 1 = fail.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { records } from '../src/tap.mjs';

const [dir, ...flags] = process.argv.slice(2);
if (!dir) {
  console.error('usage: node tools/check_ring_seq.mjs <session dir> [--expect-gaps]');
  process.exit(1);
}

// ring_stress payload: u32 seq, then bytes (seq + i) & 0xff.
const payloadOk = (d, seq) => {
  for (let i = 4; i < d.length; i++) if (d[i] !== ((seq + i) & 0xff)) return false;
  return true;
};

const rings = readdirSync(dir).filter(f => /^ring_.*\.bin$/.test(f));
if (!rings.length) { console.error(`no ring files in ${dir}`); process.exit(1); }
let failed = false;
for (const f of rings) {
  const buf = readFileSync(join(dir, f));
  const errors = [];
  let n = 0, prev = -1, gaps = 0, missing = 0, skipped = 0;
  for (const r of records(buf, (bytes, at) => { skipped += bytes; errors.push(`resync: skipped ${bytes} bytes at ${at}`); })) {
    const d = r.data;
    if (d.length < 4) { errors.push(`record ${n}: payload too short (${d.length})`); n++; continue; }
    const seq = (d[0] | d[1] << 8 | d[2] << 16 | d[3] << 24) >>> 0;
    if (!payloadOk(d, seq)) errors.push(`record ${n} (seq ${seq}): payload doesn't match its sequence number (torn)`);
    if (seq <= prev) errors.push(`record ${n}: seq ${seq} after ${prev} (${seq === prev ? 'duplicate' : 'out of order'})`);
    else if (prev >= 0 && seq !== prev + 1) { gaps++; missing += seq - prev - 1; }
    prev = Math.max(prev, seq);
    n++;
  }
  const lostNote = flags.includes('--expect-gaps') && gaps === 0 ? ' (expected gaps: overruns not exercised)' : '';
  if (lostNote) errors.push('no gaps');
  console.log(`${f}: ${n} records, last seq ${prev}, ${gaps} gaps (${missing} records lost), ${errors.length} errors${lostNote}`);
  for (const e of errors.slice(0, 10)) console.log(`  ${e}`);
  if (errors.length > 10) console.log(`  ... ${errors.length - 10} more`);
  if (errors.length) failed = true;
}
console.log(failed ? 'FAIL' : 'PASS');
process.exit(failed ? 1 : 0);

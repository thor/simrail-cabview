// Offline stand-in for memtap when testing the live relay: writes a new
// session from a capture block the way memtap does, in real time. The
// prologue is saved at once, the ring file gets the records before `--from`
// at once and the rest appended paced by their timer. Exits after the last
// record (or Ctrl+C).
//
// usage: node tools/fake_memtap.mjs <captures/session> <out dir> [--block b] [--from ms] [--speed 1] [--ring-start ms]
//   then: node server/main.mjs --live <out dir>
//   --ring-start: drop ring records before it, as if memtap attached late (default: keep all)
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { records, encodeRecord } from '../src/tap.mjs';
import { pickBlock, blockStreams } from '../src/node/capture.mjs';

const { values: o, positionals: [dir, out] } = parseArgs({
  allowPositionals: true,
  options: {
    block: { type: 'string' }, from: { type: 'string', default: '0' },
    speed: { type: 'string', default: '1' }, 'ring-start': { type: 'string', default: '0' },
  },
});
if (!out) { console.error('usage: node tools/fake_memtap.mjs <captures/session> <out dir> [--block b] [--from ms] [--speed 1]'); process.exit(1); }

const block = pickBlock(dir, o.block);
const [pro, ring] = blockStreams(dir, block);
const from = BigInt(o.from), speed = Number(o.speed), ringStart = BigInt(o['ring-start']);
const session = join(out, new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15));
mkdirSync(session, { recursive: true });
const proFile = join(session, `prologue_${block}.bin`), ringFile = join(session, `ring_${block}.bin`);
if (pro) writeFileSync(proFile, pro);

const recs = [...records(ring ?? new Uint8Array())].filter(r => r.timer >= ringStart);
const bytes = list => Buffer.concat(list.map(encodeRecord));
let i = recs.findIndex(r => r.timer >= from);
if (i < 0) i = recs.length;
writeFileSync(ringFile, bytes(recs.slice(0, i)));
console.log(`${session}: block ${block}, ${i} records at once, ${recs.length - i} to follow`);

const t0 = performance.now(), base = recs[i] ? Number(recs[i].timer) : 0;
const timer = setInterval(() => {
  const now = base + (performance.now() - t0) * speed;
  const batch = [];
  while (i < recs.length && Number(recs[i].timer) <= now) batch.push(recs[i++]);
  if (batch.length) appendFileSync(ringFile, bytes(batch));
  if (i >= recs.length) { clearInterval(timer); console.log('done'); }
}, 50);

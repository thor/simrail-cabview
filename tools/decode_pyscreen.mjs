// Decode pyscreen traffic from a memtap capture session into named fields.
//
// usage: node tools/decode_pyscreen.mjs <session dir> [--schema] [--last] [--changes] [--field a,b]
//   --schema   list the schema fields
//   --last     print the last snapshot
//   --changes  list fields that changed during the capture, with their range
//   --field    print a time series of these fields (one line per change)
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { records } from '../src/tapfile.mjs';
import { parseSchema, parseSnapshot, MSG, TYPES } from '../src/pyscreen.mjs';

const args = process.argv.slice(2);
const flag = f => args.includes(f);
const fi = args.indexOf('--field');
const fields = fi >= 0 ? args[fi + 1].split(',') : [];
const dir = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--field');

// Prologue first (has the schema), then the ring; drop ring records already in the prologue.
const files = readdirSync(dir).filter(f => /^(prologue|ring)_.*\.bin$/.test(f)).sort().map(f => join(dir, f));
let schema;
const snaps = [];
let lastTimer = -1n;
for (const f of files) {
  for (const r of records(readFileSync(f))) {
    if (r.kind !== 3 || r.timer < lastTimer) continue;
    lastTimer = r.timer;
    const type = r.data.readUInt32LE(0);
    if (type === MSG.SCHEMA) schema = parseSchema(Buffer.from(r.data));
    else if (type === MSG.SNAPSHOT && schema) snaps.push({ t: Number(r.timer), v: parseSnapshot(Buffer.from(r.data), schema) });
  }
}
if (!schema) { console.log('no schema in capture'); process.exit(1); }
console.log(`schema: ${TYPES.map(t => `${schema[t].length} ${t}`).join(', ')}; ${snaps.length} snapshots, t=${snaps[0]?.t}..${snaps.at(-1)?.t} ms`);

if (flag('--schema')) for (const t of TYPES) console.log(`${t}: ${schema[t].join(' ')}`);
if (flag('--last')) console.log(snaps.at(-1).v);

if (flag('--changes')) {
  const names = Object.keys(snaps[0].v);
  for (const n of names) {
    const vals = snaps.map(s => s.v[n]);
    const distinct = new Set(vals.map(String));
    if (distinct.size < 2) continue;
    const nums = vals.filter(v => typeof v === 'number');
    const range = nums.length ? `${Math.min(...nums).toFixed(3)}..${Math.max(...nums).toFixed(3)}` : [...distinct].slice(0, 4).join('|');
    console.log(`${n.padEnd(34)} ${String(distinct.size).padStart(5)} values  ${range}`);
  }
}

if (fields.length) {
  let prev = '';
  for (const s of snaps) {
    const line = fields.map(f => `${f}=${typeof s.v[f] === 'number' ? +s.v[f].toFixed(3) : s.v[f]}`).join('  ');
    if (line !== prev) console.log(`${String(s.t).padStart(7)}  ${line}`);
    prev = line;
  }
}

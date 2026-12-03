// Decode pyscreen traffic from a memtap capture session into named fields.
//
// usage: node tools/decode_pyscreen.mjs <session dir> [--block <addr>] [--schema] [--last] [--changes] [--field a,b]
//   --block    capture block (address or part of it); default: the one block
//              whose prologue holds a pyscreen socket
//   --schema   list the schema fields
//   --last     print the last snapshot
//   --changes  list fields that changed during the capture, with their range
//   --field    print a time series of these fields (one line per change)
//
// Only the pyscreen socket is decoded (pyscreenSocket() in src/pyscreen.mjs);
// other sockets of the block (36wed's io) are ignored.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { records, blockRecords } from '../src/tap.mjs';
import { decodePyscreen, pyscreenSocket, TYPES } from '../src/pyscreen.mjs';
import { captureBlocks, pickBlock, blockStreams } from '../src/node/capture.mjs';

const args = process.argv.slice(2);
const flag = f => args.includes(f);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const fields = opt('--field')?.split(',') ?? [];
const dir = args.find((a, i) => !a.startsWith('--') && !['--field', '--block'].includes(args[i - 1]));

// The block: --block, else the one whose prologue (open records, schema) shows a pyscreen socket.
const prologue = block => { try { return records(readFileSync(join(dir, `prologue_${block}.bin`))); } catch { return []; } };
let block = opt('--block');
if (block) block = pickBlock(dir, block);
else {
  const all = captureBlocks(dir);
  const hits = all.filter(b => pyscreenSocket(prologue(b)) !== undefined);
  if (hits.length !== 1) { console.log(`${hits.length ? 'several' : 'no'} blocks with a pyscreen socket${hits.length ? `: ${hits.join(', ')}` : ` (blocks: ${all.join(', ')})`}; pick one with --block`); process.exit(1); }
  block = hits[0];
}

const { schema, snaps } = decodePyscreen(blockRecords(blockStreams(dir, block)));
if (!schema) { console.log(`no pyscreen schema in block ${block}`); process.exit(1); }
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

// Find the fields that change across fixed-size messages in a capture:
// per 4-byte word, how many distinct values it takes and what it looks like
// as f32 / i32. Helps map an unknown state snapshot.
//
// usage: node tools/analyze_frames.mjs <capture.bin> [--sock N] [--size N] [--hex]
import { readFileSync } from 'node:fs';
import { records } from '../src/tapfile.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? Number(args.splice(i, 2)[1]) : def; };
const sock = opt('--sock', -1), size = opt('--size', -1);
const showHex = args.includes('--hex');
const file = args.find(a => !a.startsWith('--'));

const frames = [];
for (const r of records(readFileSync(file))) {
  if (r.kind !== 3 || (sock >= 0 && r.sock !== sock) || (size >= 0 && r.data.length !== size)) continue;
  frames.push(Buffer.from(r.data));
}
if (!frames.length) { console.log('no frames'); process.exit(0); }
const len = Math.min(...frames.map(f => f.length));
console.log(`${frames.length} frames, ${len} bytes`);

if (showHex) {
  const f = frames[frames.length - 1];
  for (let o = 0; o < len; o += 32) {
    const row = f.subarray(o, o + 32);
    if (row.every(b => b === 0)) continue;
    console.log(o.toString().padStart(5), [...row].map(b => b.toString(16).padStart(2, '0')).join(' '),
      [...row].map(b => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join(''));
  }
}

const zeroWords = [];
for (let o = 0; o + 4 <= len; o += 4) {
  const vals = new Set(frames.map(f => f.readUInt32LE(o)));
  const first = frames[0], last = frames[frames.length - 1];
  if (vals.size === 1) {
    if (first.readUInt32LE(o) === 0) zeroWords.push(o);
    continue;
  }
  const f32 = f => f.readFloatLE(o).toPrecision(5), i32 = f => f.readInt32LE(o);
  console.log(`@${String(o).padStart(4)} distinct=${String(vals.size).padStart(5)}  f32 ${f32(first)} -> ${f32(last)}   i32 ${i32(first)} -> ${i32(last)}`);
}
console.log(`constant zero words: ${zeroWords.length} of ${len / 4}`);

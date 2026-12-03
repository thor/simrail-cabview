// Decode tap capture files (tap_NNNNN.bin from build_tap.mjs, ring_*.bin from memtap.ps1).
//
// usage: node tools/read_tap.mjs <file-or-dir> [--sockets pyscreen,io] [--hex N] [--summary]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { records as recordsOf, KIND } from '../src/tapfile.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const sockets = opt('--sockets', '').split(',').filter(Boolean);
const hexBytes = Number(opt('--hex', 48));
const summaryMode = args.includes('--summary') && args.splice(args.indexOf('--summary'), 1);
const target = args[0];
if (!target) {
  console.error('usage: node tools/read_tap.mjs <file-or-dir> [--sockets a,b] [--hex N]');
  process.exit(1);
}

const files = statSync(target).isDirectory()
  ? readdirSync(target).filter(f => /\.bin$/.test(f)).sort().map(f => join(target, f))
  : [target];

const records = buf => recordsOf(buf, (n, at) => console.error(`skipped ${n} bytes to resync at ${at}`));
const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join(' ');
const ascii = b => [...b].map(x => (x >= 32 && x < 127 ? String.fromCharCode(x) : '.')).join('');

if (summaryMode) {
  for (const f of files) {
    const groups = new Map();
    let first, last;
    for (const r of records(readFileSync(f))) {
      first ??= r.timer; last = r.timer;
      const key = `${r.sock}/${KIND[r.kind] ?? r.kind}`;
      const g = groups.get(key) ?? { n: 0, bytes: 0, sizes: new Map(), peers: new Set() };
      g.n++; g.bytes += r.data.length; g.peers.add(r.peer);
      g.sizes.set(r.data.length, (g.sizes.get(r.data.length) ?? 0) + 1);
      groups.set(key, g);
    }
    console.log(`== ${f}  timer ${first}..${last}`);
    for (const [key, g] of groups) {
      const sizes = [...g.sizes].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([s, n]) => `${s}x${n}`).join(' ');
      console.log(`  sock/kind ${key.padEnd(10)} n=${g.n} bytes=${g.bytes} peers=${[...g.peers].join(',')} sizes: ${sizes}`);
    }
  }
  process.exit(0);
}

for (const f of files) {
  console.log(`== ${f}`);
  for (const r of records(readFileSync(f))) {
    const head = r.data.subarray(0, hexBytes);
    const sock = r.sock === 255 ? 'input' : sockets[r.sock] ?? `sock${r.sock}`;
    console.log(`${String(r.timer).padStart(14)} ${sock.padEnd(10)} ${KIND[r.kind] ?? r.kind} peer=${r.peer} len=${r.data.length}`);
    if (r.kind === 4) {
      const dv = new DataView(r.data.buffer, r.data.byteOffset, r.data.byteLength);
      console.log(`    type=${dv.getUint32(0, true)} x=${dv.getFloat32(4, true)} y=${dv.getFloat32(8, true)}`);
    } else if (r.data.length) console.log(`    ${hex(head)}\n    ${ascii(head)}`);
  }
}

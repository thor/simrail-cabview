// Decode tap_NNNNN.bin capture files written by the tap module (see build_tap.mjs).
//
// usage: node tools/read_tap.mjs <file-or-dir> [--sockets pyscreen,io] [--hex N]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const sockets = opt('--sockets', '').split(',').filter(Boolean);
const hexBytes = Number(opt('--hex', 48));
const target = args[0];
if (!target) {
  console.error('usage: node tools/read_tap.mjs <file-or-dir> [--sockets a,b] [--hex N]');
  process.exit(1);
}

const files = statSync(target).isDirectory()
  ? readdirSync(target).filter(f => /^tap_\d+\.bin$/.test(f)).sort().map(f => join(target, f))
  : [target];

export function* records(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  for (let o = 0; o + 28 <= buf.length;) {
    if (dv.getUint32(o, true) !== 0x50545253) throw new Error(`bad magic at ${o}`);
    const len = dv.getUint32(o + 24, true);
    yield {
      sock: dv.getUint8(o + 4),
      kind: dv.getUint8(o + 5),
      timer: dv.getBigInt64(o + 8, true),
      peer: dv.getBigUint64(o + 16, true),
      data: buf.subarray(o + 28, o + 28 + len),
    };
    o += 28 + len;
  }
}

const KIND = { 1: 'join', 2: 'leave', 3: 'msg', 4: 'input' };
const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join(' ');
const ascii = b => [...b].map(x => (x >= 32 && x < 127 ? String.fromCharCode(x) : '.')).join('');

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

// Print a capture of a text-protocol bus (evc_dmi, evc_sim) one statement per line.
//
// usage: node tools/decode_text.mjs <session dir> [regex] [--full]
//   regex   only statements matching it
//   --full  don't shorten long statements (json(...) is ~1 KB)
// Kinds: join, leave, msg (received), send_to, broadcast, broadcast_tid (sent).
import { readFileSync, readdirSync } from 'node:fs';
import { records } from '../src/tapfile.mjs';
import { tagName } from '../src/host/bus.mjs';

const args = process.argv.slice(2);
const full = args.includes('--full');
const [dir, pattern] = args.filter(a => a !== '--full');
if (!dir) {
  console.error('usage: node tools/decode_text.mjs <session dir> [regex] [--full]');
  process.exit(1);
}
const re = pattern ? new RegExp(pattern) : undefined;
const KINDS = { 1: 'join', 2: 'leave', 3: 'msg', 5: 'send_to', 6: 'broadcast', 7: 'broadcast_tid' };

// One capture block per module instance (prologue_<addr>.bin + ring_<addr>.bin).
const files = readdirSync(dir).filter(f => /^(prologue|ring)_.*\.bin$/.test(f)).sort();
const blocks = [...new Set(files.map(f => f.replace(/^(prologue|ring)_/, '')))];
function* blockRecords(block) {
  let last = -1n;
  for (const f of [`prologue_${block}`, `ring_${block}`].filter(f => files.includes(f))) {
    for (const r of records(readFileSync(`${dir}/${f}`))) {
      if (r.timer < last) continue; // the ring repeats the prologue
      last = r.timer;
      yield r;
    }
  }
}

for (const block of blocks) {
  if (blocks.length > 1) console.log(`== block ${block}`);
  for (const r of blockRecords(block)) {
    const lo = Number(r.peer & 0xffffffffn), hi = Number(r.peer >> 32n);
    // Received events carry the sender as {tag, index}; send_to a peer index; broadcast_tid a tag.
    const peer = r.kind === 5 ? `#${lo}` : r.kind === 7 ? tagName(lo) : r.kind === 6 ? '*' : `${tagName(lo)}#${hi}`;
    const text = new TextDecoder().decode(r.data);
    if (re && !re.test(text)) continue;
    const shown = full || text.length <= 160 ? text : `${text.slice(0, 160)}... (${text.length} B)`;
    console.log(`${r.timer}\tsock${r.sock}\t${KINDS[r.kind] ?? r.kind}\t${peer}\t${shown}`);
  }
}

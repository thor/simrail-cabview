// Decode the ETCS traffic of a capture: Euroradio messages on the evc's
// rbc_<phone> channel and the balise telegrams the sim sends on evc_sim
// (etcs::telegram=<bit string>). Field layouts follow ERA Subset-026
// (chapters 7 and 8); only the common packets are decoded field by field,
// the others are listed with their length.
//
// usage: node tools/decode_rbc.mjs <session dir> [--block <addr>] [--rbc | --balise] [--brief] [--only <ids>]
//   --block   only blocks whose address contains this string (default: all with an rbc_/evc_sim channel)
//   --rbc     only radio messages; --balise only telegrams
//   --brief   one line per message (header and packet ids)
//   --only    comma-separated NID_MESSAGE values to show (radio)
// Checks: L_MESSAGE against the message's byte length and every decoded
// packet's bits against its L_PACKET; a mismatch is printed as "!".
import { readFileSync, readdirSync } from 'node:fs';
import { blockRecords } from '../src/tap.mjs';
import { tagName } from '../src/host/bus.mjs';
import { decodeRadio as radio, decodeTelegram as telegram } from '../src/euroradio.mjs';

const argv = process.argv.slice(2);
const flag = f => { const i = argv.indexOf(f); if (i < 0) return false; argv.splice(i, 1); return true; };
const option = f => { const i = argv.indexOf(f); if (i < 0) return undefined; return argv.splice(i, 2)[1]; };
const brief = flag('--brief');
const rbcOnly = flag('--rbc');
const baliseOnly = flag('--balise');
const block = option('--block');
const only = option('--only')?.split(',').map(Number);
const [dir] = argv;
if (!dir) {
  console.error('usage: node tools/decode_rbc.mjs <session dir> [--block <addr>] [--rbc | --balise] [--brief] [--only <ids>]');
  process.exit(1);
}


function print(head, m) {
  const ids = m.packets.map(p => p.id).join(',');
  const err = [m.error, ...m.packets.map(p => p.error && `packet ${p.id}: ${p.error}`)].filter(Boolean);
  console.log(`${head}${m.id !== undefined ? `${m.id} ${m.name}  ` : ''}${m.fields.join(' ')}  [${ids}]${err.length ? `  ! ${err.join('; ')}` : ''}`);
  if (brief) return;
  for (const p of m.packets) {
    if (p.id === 255) continue;
    console.log(`    ${p.id} ${p.name}${p.Q_DIR !== undefined ? ` Q_DIR=${p.Q_DIR}` : ''} L_PACKET=${p.L_PACKET}${p.fields.length ? `  ${p.fields.join(' ')}` : ''}`);
  }
}

const files = readdirSync(dir).filter(f => /^(prologue|ring)_.*\.bin$/.test(f)).sort();
const blocks = [...new Set(files.map(f => f.replace(/^(prologue|ring)_/, '')))].filter(b => !block || b.includes(block));
let errors = 0, count = 0;
for (const b of blocks) {
  const channels = {};
  let header = false;
  const recs = blockRecords([`prologue_${b}`, `ring_${b}`].map(f => (files.includes(f) ? readFileSync(`${dir}/${f}`) : undefined)));
  for (const r of recs) {
    if (r.kind === 8) { channels[r.sock] = new TextDecoder().decode(r.data); continue; }
    const ch = channels[r.sock] ?? '';
    let m, head;
    if (!baliseOnly && ch.startsWith('rbc_') && r.data.length && [3, 5, 6, 7].includes(r.kind)) {
      const fromTrain = r.kind !== 3;
      m = radio(r.data, fromTrain);
      if (only && !only.includes(m.id)) continue;
      head = `${r.timer}\t${fromTrain ? 'EVC->RBC' : 'RBC->EVC'}\t`;
    } else if (!rbcOnly && ch === 'evc_sim' && r.kind === 3 && tagName(Number(r.peer & 0xffffffffn)) === 'SIM_') {
      const text = new TextDecoder().decode(r.data);
      if (!text.startsWith('etcs::telegram=')) continue;
      m = telegram(text.slice('etcs::telegram='.length));
      head = `${r.timer}\tbalise\t`;
    } else continue;
    if (!header) { console.log(`== block ${b}`); header = true; }
    count++;
    if (m.error || m.packets.some(p => p.error)) errors++;
    print(head, m);
  }
}
console.error(`${count} messages, ${errors} with a length mismatch`);

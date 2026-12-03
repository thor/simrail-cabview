// Print a capture of a text-protocol bus (evc_dmi, evc_sim) one statement per line.
//
// usage: node tools/decode_text.mjs <session dir> [regex] [--full] [--changes] [--block <addr>]
//   regex      only statements matching it
//   --full     don't shorten long statements (json(...) is ~1 KB)
//   --changes  for the periodic EVC state json({"ActiveWindow":..,"Status":..}),
//              print only the fields that changed (WallClockTime and the
//              continuous speed/distance values are left out)
//   --block    only the block whose address contains this string
// Kinds: join, leave, msg (received), send_to, broadcast, broadcast_tid (sent).
import { readFileSync, readdirSync } from 'node:fs';
import { records } from '../src/tapfile.mjs';
import { tagName, tagValue } from '../src/host/bus.mjs';

const argv = process.argv.slice(2);
const flag = f => { const i = argv.indexOf(f); if (i < 0) return false; argv.splice(i, 1); return true; };
const option = f => { const i = argv.indexOf(f); if (i < 0) return undefined; return argv.splice(i, 2)[1]; };
const full = flag('--full');
const changes = flag('--changes');
const only = option('--block');
const [dir, pattern] = argv;
if (!dir) {
  console.error('usage: node tools/decode_text.mjs <session dir> [regex] [--full] [--changes] [--block <addr>]');
  process.exit(1);
}
const re = pattern ? new RegExp(pattern) : undefined;
const KINDS = { 1: 'join', 2: 'leave', 3: 'msg', 5: 'send_to', 6: 'broadcast', 7: 'broadcast_tid' };

// A cohost traffic.tsv (time, channel, route, from->to, len, hex) is shown as
// the first DMI_ peer would have recorded it, so it compares with a capture.
const tsv = dir.endsWith('.tsv');
const ROUTES = { send_to: 5, broadcast: 6, broadcast_tid: 7 };
function* tsvRecords(file, as = 'DMI_') {
  let me;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const [t, , route, peers, , hex = ''] = line.split('\t');
    if (!peers) continue;
    const [from, to] = peers.split('->').map(p => { const [tag, i] = p.split('#'); return { tag, index: Number(i) }; });
    me ??= [from, to].find(p => p.tag === as)?.index;
    const kind = route === 'join' ? 1 : route === 'leave' ? 2 : 3;
    const data = Buffer.from(hex, 'hex');
    const peer = p => BigInt(tagValue(p.tag)) | (BigInt(p.index) << 32n);
    if (to.tag === as && to.index === me) yield { timer: BigInt(t), sock: 0, kind, peer: peer(from), data };
    else if (from.tag === as && from.index === me && kind === 3) {
      yield { timer: BigInt(t), sock: 0, kind: ROUTES[route] ?? 6, peer: route === 'broadcast_tid' ? BigInt(tagValue(to.tag)) : BigInt(to.index), data };
    }
  }
}

// One capture block per module instance (prologue_<addr>.bin + ring_<addr>.bin).
const files = tsv ? [] : readdirSync(dir).filter(f => /^(prologue|ring)_.*\.bin$/.test(f)).sort();
const blocks = tsv ? [dir] : [...new Set(files.map(f => f.replace(/^(prologue|ring)_/, '')))]
  .filter(b => !only || b.includes(only));
function* blockRecords(block) {
  if (tsv) return yield* tsvRecords(block);
  let last = -1n;
  for (const f of [`prologue_${block}`, `ring_${block}`].filter(f => files.includes(f))) {
    for (const r of records(readFileSync(`${dir}/${f}`))) {
      if (r.timer < last) continue; // the ring repeats the prologue
      last = r.timer;
      yield r;
    }
  }
}

// Flatten a json value into path -> printable value. Arrays stay whole.
const NOISY = /^Status\.(WallClockTime|SpeedMpS|TargetDistanceM|IndicationMarkerDistanceM|GradientProfile|SpeedTargets|PlanningTrackConditions|IndicationMarkerTarget|GeographicalPositionKM|TimeTo\w+)/;
function flatten(v, path = '', out = {}) {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v)) flatten(x, path ? `${path}.${k}` : k, out);
  } else out[path] = JSON.stringify(v);
  return out;
}
const stateJson = text => text.startsWith('json({"ActiveWindow"') ? JSON.parse(text.slice(5, -1)) : undefined;

for (const block of blocks) {
  if (blocks.length > 1) console.log(`== block ${block}`);
  let prev = {}, prevVset;
  for (const r of blockRecords(block)) {
    const lo = Number(r.peer & 0xffffffffn), hi = Number(r.peer >> 32n);
    // Received events carry the sender as {tag, index}; send_to a peer index; broadcast_tid a tag.
    const peer = r.kind === 5 ? `#${lo}` : r.kind === 7 ? tagName(lo) : r.kind === 6 ? '*' : `${tagName(lo)}#${hi}`;
    const text = new TextDecoder().decode(r.data);
    if (re && !re.test(text)) continue;
    const head = `${r.timer}\tsock${r.sock}\t${KINDS[r.kind] ?? r.kind}\t${peer}\t`;
    const state = changes && r.kind === 3 && stateJson(text);
    if (state) {
      const flat = flatten(state);
      const diff = Object.keys({ ...prev, ...flat })
        .filter(k => !NOISY.test(k) && prev[k] !== flat[k])
        .map(k => `${k}=${flat[k] ?? '(gone)'}`);
      prev = flat;
      if (diff.length) console.log(`${head}state ${diff.join(' ')}`);
      continue;
    }
    if (changes && r.kind === 3 && /^setVset\(/.test(text)) {
      if (text === prevVset) continue; // repeated every 100 ms
      prevVset = text;
    }
    const shown = full || text.length <= 160 ? text : `${text.slice(0, 160)}... (${text.length} B)`;
    console.log(head + shown);
  }
}

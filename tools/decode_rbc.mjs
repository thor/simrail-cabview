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

// Bit reader over bytes (radio) or a '0'/'1' string (telegram), MSB first.
class Bits {
  constructor(get, length) { this.get = get; this.length = length; this.pos = 0; }
  static bytes(b) { return new Bits(i => (b[i >> 3] >> (7 - (i & 7))) & 1, b.length * 8); }
  static text(s) { return new Bits(i => (s.charCodeAt(i) === 49 ? 1 : 0), s.length); }
  read(n) {
    if (this.pos + n > this.length) throw new Error(`read past end (${this.pos}+${n} > ${this.length})`);
    let v = 0n;
    for (let i = 0; i < n; i++) v = (v << 1n) | BigInt(this.get(this.pos++));
    return n > 52 ? v : Number(v);
  }
  get left() { return this.length - this.pos; }
}

const SCALE = [0.1, 1, 10]; // Q_SCALE: 10 cm, 1 m, 10 m
const kmh = v => (v === 127 ? 'n/a' : `${v * 5}km/h`);

const MESSAGES = {
  2: 'SR authorisation', 3: 'movement authority', 6: 'recognition of exit from TRIP', 8: 'ack of train data',
  9: 'request to shorten MA', 15: 'conditional emergency stop', 16: 'unconditional emergency stop',
  18: 'revocation of emergency stop', 24: 'general message', 27: 'SH refused', 28: 'SH authorised',
  32: 'configuration determination', 33: 'MA with shifted location reference', 34: 'track ahead free request',
  37: 'infill MA', 38: 'initiation of communication session', 39: 'ack of termination of session',
  40: 'train rejected', 41: 'train accepted', 43: 'SoM position report confirmed', 45: 'assignment of coordinate system',
  129: 'validated train data', 130: 'request for shunting', 132: 'MA request', 136: 'train position report',
  137: 'request to shorten MA granted', 138: 'request to shorten MA rejected', 146: 'acknowledgement',
  147: 'ack of emergency stop', 149: 'track ahead free granted', 150: 'end of mission', 153: 'radio infill request',
  154: 'no compatible version supported', 155: 'initiation of communication session', 156: 'termination of session',
  157: 'SoM position report', 159: 'session established',
};
const PACKETS = {
  0: 'position report', 1: 'position report two balise groups', 2: 'system version', 3: 'national values',
  4: 'distance information', 5: 'linking', 6: 'virtual balise cover', 11: 'validated train data',
  12: 'level 1 MA', 13: 'staff responsible distance', 15: 'level 2/3 MA', 16: 'repositioning', 21: 'gradient profile',
  27: 'international SSP', 39: 'track condition change of traction system', 40: 'track condition change of current consumption',
  41: 'level transition order', 42: 'session management', 44: 'data used by applications outside ERTMS',
  45: 'radio network registration', 46: 'conditional level transition order', 49: 'list of balises for SH',
  51: 'axle load speed profile', 52: 'permitted braking distance', 57: 'MA request parameters',
  58: 'position report parameters', 63: 'list of balises in SR authority', 64: 'inhibition of revocable TSRs',
  65: 'temporary speed restriction', 66: 'temporary speed restriction revocation', 67: 'track condition big metal masses',
  68: 'track condition', 69: 'track condition station platforms', 70: 'route suitability data', 71: 'adhesion factor',
  72: 'packet for sending plain text messages', 76: 'packet for sending fixed text messages', 79: 'geographical position',
  80: 'mode profile', 88: 'level crossing information', 90: 'track ahead free up to level 2/3 transition',
  131: 'RBC transition order', 132: 'danger for shunting', 133: 'radio infill area', 134: 'EOLM packet',
  135: 'stop shunting on desk opening', 136: 'infill location reference', 137: 'stop if in SR', 138: 'reversing area',
  139: 'reversing supervision', 140: 'train running number from RBC', 141: 'default gradient for TSR', 143: 'session management with neighbouring RIU',
  145: 'inhibition of balise group message consistency reaction', 254: 'default balise/loop/RIU information', 255: 'end of information',
};
const LEVELS = ['0', 'NTC', '1', '2', '3'];
const MODES = ['FS', 'OS', 'SR', 'SH', 'UN', 'SL', 'SB', 'TR', 'PT', 'SF', 'IS', 'NL', 'LS', 'SN', 'RV', 'PS'];

// Train-to-track packets have their own numbering (Subset-026 8.4.4.4 / 7.4.2).
const TRAIN_PACKETS = {
  0: 'position report', 1: 'position report two balise groups', 2: 'onboard supported system versions',
  3: 'onboard telephone numbers', 4: 'error reporting', 5: 'train running number', 9: 'level 2/3 transition information',
  11: 'validated train data', 44: 'data used by applications outside ERTMS', 255: 'end of information',
};
const TRAIN_BODIES = {
  2: f => { f('M_VERSION', 7); const n = f('N_ITER', 5); for (let i = 0; i < n; i++) f('M_VERSION', 7); },
  3: f => { const n = f('N_ITER', 5); for (let i = 0; i < n; i++) f('NID_RADIO', 64, 'hex'); },
  4: f => { f('M_ERROR', 8); },
  5: f => { f('NID_OPERATIONAL', 32, 'hex'); }, // BCD digits, F = unused
  9: f => { f('NID_LTRBG', 24); },
};

// Packet bodies (after NID_PACKET, [Q_DIR,] L_PACKET). f(name, bits) reads and records a field.
const BODIES = {
  0: f => {
    const s = SCALE[f('Q_SCALE', 2)] ?? 1;
    f('NID_LRBG', 24); f('D_LRBG', 15, s); f('Q_DIRLRBG', 2); f('Q_DLRBG', 2); f('L_DOUBTOVER', 15, s); f('L_DOUBTUNDER', 15, s);
    const ql = f('Q_LENGTH', 2); if (ql === 1 || ql === 2) f('L_TRAININT', 15, s);
    f('V_TRAIN', 7, 'v'); f('Q_DIRTRAIN', 2); f('M_MODE', 4, MODES); const lv = f('M_LEVEL', 3, LEVELS); if (lv === 1) f('NID_NTC', 8);
  },
  5: f => {
    const s = SCALE[f('Q_SCALE', 2)] ?? 1;
    const one = () => { f('D_LINK', 15, s); if (f('Q_NEWCOUNTRY', 1)) f('NID_C', 10); f('NID_BG', 14); f('Q_LINKORIENTATION', 1); f('Q_LINKREACTION', 2); f('Q_LOCACC', 6); };
    one(); const n = f('N_ITER', 5); for (let i = 0; i < n; i++) one();
  },
  11: f => {
    f('NC_CDTRAIN', 4); f('NC_TRAIN', 15); f('L_TRAIN', 12); f('V_MAXTRAIN', 7, 'v'); f('M_LOADINGGAUGE', 8); f('M_AXLELOADCAT', 7);
    f('M_AIRTIGHT', 2); f('N_AXLE', 10);
    const n = f('N_ITERENGINE', 5); for (let i = 0; i < n; i++) { if (f('M_VOLTAGE', 4)) f('NID_CTRACTION', 10); }
    const m = f('N_ITERNTC', 5); for (let i = 0; i < m; i++) f('NID_NTC', 8);
  },
  15: f => {
    const s = SCALE[f('Q_SCALE', 2)] ?? 1;
    f('V_LOA', 7, 'v'); f('T_LOA', 10);
    const timer = () => { if (f('Q_SECTIONTIMER', 1)) { f('T_SECTIONTIMER', 10); f('D_SECTIONTIMERSTOPLOC', 15, s); } };
    const n = f('N_ITER', 5); for (let i = 0; i < n; i++) { f('L_SECTION', 15, s); timer(); }
    f('L_ENDSECTION', 15, s); timer();
    if (f('Q_ENDTIMER', 1)) { f('T_ENDTIMER', 10); f('D_ENDTIMERSTARTLOC', 15, s); }
    if (f('Q_DANGERPOINT', 1)) { f('D_DP', 15, s); f('V_RELEASEDP', 7, 'v'); }
    if (f('Q_OVERLAP', 1)) { f('D_STARTOL', 15, s); f('T_OL', 10); f('D_OL', 15, s); f('V_RELEASEOL', 7, 'v'); }
  },
  21: f => {
    const s = SCALE[f('Q_SCALE', 2)] ?? 1;
    const one = () => { f('D_GRADIENT', 15, s); f('Q_GDIR', 1); f('G_A', 8); };
    one(); const n = f('N_ITER', 5); for (let i = 0; i < n; i++) one();
  },
  27: f => {
    const s = SCALE[f('Q_SCALE', 2)] ?? 1;
    const one = () => {
      f('D_STATIC', 15, s); f('V_STATIC', 7, 'v'); f('Q_FRONT', 1);
      const k = f('N_ITER', 5); for (let j = 0; j < k; j++) { if (f('Q_DIFF', 2) === 0) f('NC_CDDIFF', 4); else f('NC_DIFF', 4); f('V_DIFF', 7, 'v'); }
    };
    one(); const n = f('N_ITER', 5); for (let i = 0; i < n; i++) one();
  },
  41: f => {
    const s = SCALE[f('Q_SCALE', 2)] ?? 1;
    f('D_LEVELTR', 15, s);
    const one = () => { if (f('M_LEVELTR', 3, LEVELS) === 1) f('NID_NTC', 8); f('L_ACKLEVELTR', 15, s); };
    one(); const n = f('N_ITER', 5); for (let i = 0; i < n; i++) one();
  },
  42: f => { f('Q_RBC', 1); f('NID_C', 10); f('NID_RBC', 14); f('NID_RADIO', 64, 'hex'); f('Q_SLEEPSESSION', 1); },
  45: f => { f('NID_MN', 24, 'hex'); },
  57: f => { f('T_MAR', 8); f('T_TIMEOUTRQST', 10); f('T_CYCRQST', 8); },
  58: f => {
    const s = SCALE[f('Q_SCALE', 2)] ?? 1;
    f('T_CYCLOC', 8); f('D_CYCLOC', 15, s); f('M_LOC', 3);
    const n = f('N_ITER', 5); for (let i = 0; i < n; i++) { f('D_LOC', 15, s); f('Q_LGTLOC', 1); }
  },
  72: (f, r, end) => {
    f('Q_SCALE', 2); f('Q_TEXTCLASS', 2); f('Q_TEXTDISPLAY', 1); f('D_TEXTDISPLAY', 15); f('M_MODETEXTDISPLAY', 4); f('M_LEVELTEXTDISPLAY', 3);
    // the rest (conditions, text) is listed raw
    void r; void end;
  },
  137: f => { f('Q_SRSTOP', 1); },
};

// Read packets until `end` (bit position) or NID_PACKET 255. Trackside packets
// carry Q_DIR; train-to-track ones don't and are numbered differently.
function packets(r, end, trackside) {
  const names = trackside ? PACKETS : TRAIN_PACKETS;
  const out = [];
  while (r.pos + 8 <= end) {
    const start = r.pos;
    const id = r.read(8);
    if (id === 255) { out.push({ id, name: names[255] }); break; }
    const p = { id, name: names[id] ?? '?', fields: [] };
    if (trackside) p.Q_DIR = r.read(2);
    const len = r.read(13);
    p.L_PACKET = len;
    const stop = start + len;
    const body = trackside ? BODIES[id] : TRAIN_BODIES[id] ?? (id === 0 || id === 11 ? BODIES[id] : undefined);
    if (body) {
      const f = (name, bits, fmt) => {
        const v = r.read(bits);
        let shown = v;
        if (typeof fmt === 'number') shown = `${Math.round(v * fmt * 10) / 10}m`;
        else if (fmt === 'v') shown = kmh(v);
        else if (fmt === 'hex') shown = `0x${v.toString(16)}`;
        else if (Array.isArray(fmt)) shown = `${v}(${fmt[v] ?? '?'})`;
        p.fields.push(`${name}=${shown}`);
        return v;
      };
      try { body(f, r, stop); } catch (e) { p.error = e.message; }
      if (id !== 72 && r.pos !== stop) p.error = `decoded ${r.pos - start} bits, L_PACKET ${len}`;
    }
    if (stop > r.length) { p.error = `L_PACKET ${len} past end`; out.push(p); break; }
    r.pos = stop;
    out.push(p);
  }
  return out;
}

// Euroradio message: header per direction (Subset-026 8.4.4), then the message's own fields, then packets.
const TRAIN_EXTRA = { 146: ['T_TRAIN', 32], 137: ['T_TRAIN', 32], 138: ['T_TRAIN', 32], 132: ['Q_MARQSTREASON', 5], 157: ['Q_STATUS', 2], 147: ['NID_EM', 4, 'Q_EMERGENCYSTOP', 2] };
function radio(bytes, fromTrain) {
  const r = Bits.bytes(bytes);
  const m = { fields: [] };
  const f = (name, bits) => { const v = r.read(bits); m.fields.push(`${name}=${typeof v === 'bigint' ? `0x${v.toString(16)}` : v}`); return v; };
  m.id = r.read(8);
  m.name = MESSAGES[m.id] ?? '?';
  const len = r.read(10);
  m.fields.push(`L_MESSAGE=${len}`);
  if (len !== bytes.length) m.error = `L_MESSAGE ${len} bytes, got ${bytes.length}`; // bytes (L_PACKET counts bits)
  f('T_TRAIN', 32);
  if (fromTrain) {
    f('NID_ENGINE', 24);
    const extra = TRAIN_EXTRA[m.id] ?? [];
    for (let i = 0; i < extra.length; i += 2) f(extra[i], extra[i + 1]);
  } else {
    f('M_ACK', 1); f('NID_LRBG', 24);
    if (m.id === 8) f('T_TRAIN', 32);
    else if (m.id === 32) f('M_VERSION', 7);
    else if (m.id === 33 || m.id === 37) { f('Q_SCALE', 2); f('D_REF', 16); }
    else if (m.id === 2) { f('Q_SCALE', 2); f('D_SR', 15); }
    else if (m.id === 15 || m.id === 16) { f('NID_EM', 4); if (m.id === 15) f('D_EMERGENCYSTOP', 15); }
    else if (m.id === 18) f('NID_EM', 4);
    else if (m.id === 45) f('Q_ORIENTATION', 1);
  }
  // packets fill the message; what's left after the last one (< 8 bits, or zeros) is padding
  m.packets = packets(r, Math.min(len * 8, r.length), !fromTrain);
  return m;
}

// Balise telegram header (Subset-026 7.5.2), then trackside packets until 255.
function telegram(bits) {
  const r = Bits.text(bits);
  const m = { fields: [] };
  const f = (name, n) => { const v = r.read(n); m.fields.push(`${name}=${v}`); return v; };
  f('Q_UPDOWN', 1); f('M_VERSION', 7); f('Q_MEDIA', 1); f('N_PIG', 3); f('N_TOTAL', 3); f('M_DUP', 2); f('M_MCOUNT', 8);
  f('NID_C', 10); f('NID_BG', 14); f('Q_LINK', 1);
  m.packets = packets(r, r.length, true);
  if (m.packets.at(-1)?.id !== 255) m.error = 'no end packet';
  return m;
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

// ETCS messages: Euroradio messages (rbc_<phone> channel) and balise
// telegrams (etcs::telegram=<bit string> on evc_sim), decoded and encoded.
// Field layouts follow ERA Subset-026 (chapters 7 and 8); only the common
// packets are decoded field by field, the others by id and length.
// Radio: L_MESSAGE counts bytes, L_PACKET bits; trackside packets carry Q_DIR,
// train-to-track packets don't and are numbered differently.
// Bit reader over bytes (radio) or a '0'/'1' string (telegram), MSB first.
export class Bits {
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

export const SCALE = [0.1, 1, 10]; // Q_SCALE: 10 cm, 1 m, 10 m
const kmh = v => (v === 127 ? 'n/a' : `${v * 5}km/h`);

export const MESSAGES = {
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
export const PACKETS = {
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
export const LEVELS = ['0', 'NTC', '1', '2', '3'];
export const MODES = ['FS', 'OS', 'SR', 'SH', 'UN', 'SL', 'SB', 'TR', 'PT', 'SF', 'IS', 'NL', 'LS', 'SN', 'RV', 'PS'];

// Train-to-track packets have their own numbering (Subset-026 8.4.4.4 / 7.4.2).
export const TRAIN_PACKETS = {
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
export function decodePackets(r, end, trackside) {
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
export function decodeRadio(bytes, fromTrain) {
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
  m.packets = decodePackets(r, Math.min(len * 8, r.length), !fromTrain);
  return m;
}

// Balise telegram header (Subset-026 7.5.2), then trackside packets until 255.
export function decodeTelegram(bits) {
  const r = Bits.text(bits);
  const m = { fields: [] };
  const f = (name, n) => { const v = r.read(n); m.fields.push(`${name}=${v}`); return v; };
  f('Q_UPDOWN', 1); f('M_VERSION', 7); f('Q_MEDIA', 1); f('N_PIG', 3); f('N_TOTAL', 3); f('M_DUP', 2); f('M_MCOUNT', 8);
  f('NID_C', 10); f('NID_BG', 14); f('Q_LINK', 1);
  m.packets = decodePackets(r, r.length, true);
  if (m.packets.at(-1)?.id !== 255) m.error = 'no end packet';
  return m;
}

// ---- encoding

export class BitWriter {
  constructor() { this.bits = []; }
  get length() { return this.bits.length; }
  push(n, v) {
    const b = BigInt(v);
    if (b < 0n || b >= 1n << BigInt(n)) throw new Error(`value ${v} doesn't fit in ${n} bits`);
    for (let i = n - 1; i >= 0; i--) this.bits.push(Number((b >> BigInt(i)) & 1n));
  }
  patch(at, n, v) { for (let i = 0; i < n; i++) this.bits[at + i] = (v >> (n - 1 - i)) & 1; }
  bytes() {
    const out = new Uint8Array(Math.ceil(this.bits.length / 8));
    this.bits.forEach((b, i) => { out[i >> 3] |= b << (7 - (i & 7)); });
    return out;
  }
  text() { return this.bits.join(''); }
}

// A packet: { id, qdir (trackside only, default 2 = both directions), fields: [[bits, value], ...] }.
function writePacket(w, p, trackside) {
  const start = w.length;
  w.push(8, p.id);
  if (trackside) w.push(2, p.qdir ?? 2);
  const at = w.length;
  w.push(13, 0);
  for (const [n, v] of p.fields) w.push(n, v);
  w.patch(at, 13, w.length - start);
}

// Track-to-train radio message: header, the message's own fields, packets; padded to bytes.
export function encodeRadio({ id, tTrain, mAck = 0, nidLrbg = 0xffffff, fields = [], packets = [] }) {
  const w = new BitWriter();
  w.push(8, id); w.push(10, 0); w.push(32, tTrain); w.push(1, mAck); w.push(24, nidLrbg);
  for (const [n, v] of fields) w.push(n, v);
  for (const p of packets) writePacket(w, p, true);
  const bytes = w.bytes();
  w.patch(8, 10, bytes.length);
  return w.bytes();
}

// Balise telegram as the sim sends it (a '0'/'1' string), ending with packet 255.
export function encodeTelegram({ nidC, nidBg, nPig = 0, nTotal = 0, mCount = 255, qLink = 0, packets = [] }) {
  const w = new BitWriter();
  w.push(1, 1); w.push(7, 33); w.push(1, 0); w.push(3, nPig); w.push(3, nTotal); w.push(2, 0); w.push(8, mCount);
  w.push(10, nidC); w.push(14, nidBg); w.push(1, qLink);
  for (const p of packets) writePacket(w, p, true);
  w.push(8, 255);
  return w.text();
}

// Trackside packets, distances in metres (Q_SCALE 1), speeds in km/h (multiples of 5).
const v5 = kmh => Math.round(kmh / 5);
export const packet = {
  // Level 2/3 MA: one end section, no timers; optional danger point and release speed.
  ma: ({ endSection, vLoa = 0, dangerPoint, vRelease = 0 }) => ({ id: 15, fields: [
    [2, 1], [7, v5(vLoa)], [10, 0], [5, 0], [15, endSection], [1, 0], [1, 0],
    ...(dangerPoint !== undefined ? [[1, 1], [15, dangerPoint], [7, v5(vRelease)]] : [[1, 0]]), [1, 0],
  ] }),
  // Gradient profile [[distance from previous, gradient permille, up]], ending with G_A 255.
  gradient: steps => ({ id: 21, fields: [
    [2, 1], ...steps.flatMap(([d, g, up = 1], i) => [...(i === 1 ? [[5, steps.length - 1]] : []), [15, d], [1, up], [8, g]]),
    ...(steps.length === 1 ? [[5, 0]] : []),
  ] }),
  // Static speed profile [[distance from previous, km/h]] (127 = end of profile).
  ssp: steps => ({ id: 27, fields: [
    [2, 1], ...steps.flatMap(([d, kmh], i) => [...(i === 1 ? [[5, steps.length - 1]] : []), [15, d], [7, kmh === 'end' ? 127 : v5(kmh)], [1, 0], [5, 0]]),
    ...(steps.length === 1 ? [[5, 0]] : []),
  ] }),
  // Level transition order: [[M_LEVELTR, NID_NTC?]] in priority order (0 = L0, 1 = NTC, 2 = L1, 3 = L2, 4 = L3).
  levelTransition: ({ at, ackLength = 30, levels }) => ({ id: 41, fields: [
    [2, 1], [15, at], ...levels.flatMap(([m, ntc], i) => [...(i === 1 ? [[5, levels.length - 1]] : []), [3, m], ...(m === 1 ? [[8, ntc]] : []), [15, ackLength]]),
    ...(levels.length === 1 ? [[5, 0]] : []),
  ] }),
  // Session management: establish a session with this RBC (phone as decimal digits, BCD padded with F).
  session: ({ nidC, nidRbc, phone }) => ({ id: 42, fields: [
    [1, 1], [10, nidC], [14, nidRbc], [64, BigInt(`0x${phone.padEnd(16, 'f')}`)], [1, 0],
  ] }),
  // Position report parameters: report every `cycle` s (D_CYCLOC unused).
  positionReport: ({ cycle = 5 }) => ({ id: 58, fields: [[2, 1], [8, cycle], [15, 32767], [3, 0], [5, 0]] }),
};
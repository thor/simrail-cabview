// Decoder for the "pyscreen" bus socket, which feeds cab displays with train
// state. Learned from captures (see docs/protocol-pyscreen.md):
//
// Every message is a u32 type followed by a body. All offsets below are
// relative to the body (byte 4 of the message).
//   type 1, schema (8192 bytes): body starts with u32 offsets of 4 name
//     tables (bool, int, double, string). Each table is u32 offsets of
//     NUL-terminated names, with one trailing end marker.
//   type 2, snapshot (2048 bytes): body starts with u32 offsets of 4 value
//     sections, in the schema's order: bool (u8 each), int (i32), double
//     (f64), string (u32 offsets of NUL-terminated strings).
//   type 3 (256 bytes): seen once after the schema, all zero so far.

export const TYPES = ['bool', 'int', 'double', 'string'];
export const MSG = { SCHEMA: 1, SNAPSHOT: 2 };

const cstr = (body, at) => body.toString('latin1', at, body.indexOf(0, at));

export function parseSchema(buf) {
  if (buf.readUInt32LE(0) !== MSG.SCHEMA) throw new Error('not a schema message');
  const body = buf.subarray(4);
  const tables = TYPES.map((_, i) => body.readUInt32LE(4 * i));
  const schema = {};
  TYPES.forEach((type, i) => {
    // A table runs until the next one starts; the last one until the first
    // name (names follow the tables). Its last entry is an end marker.
    const end = i < 3 ? tables[i + 1] : body.readUInt32LE(tables[0]);
    const offsets = [];
    for (let o = tables[i]; o < end; o += 4) offsets.push(body.readUInt32LE(o));
    schema[type] = offsets.slice(0, -1).map(at => cstr(body, at));
  });
  return schema;
}

const OPEN = 8, MESSAGE = 3; // tap record kinds (src/tap.mjs)
const DIS = 0x4449535f; // 'DIS_', the screen module's own tag on pyscreen
const msgType = d => (d.length >= 4 ? (d[0] | d[1] << 8 | d[2] << 16 | d[3] << 24) >>> 0 : -1);

// The socket (tap record `sock`) that carries pyscreen in a record list of
// one block, or undefined. Instrumented builds write an open record per
// socket (kind 8: own tag in peer, channel name as data): the one with tag
// DIS_ or channel `pyscreen` wins. Older captures have none; then it is the
// lowest socket that received a schema (type 1) message, as modules open
// pyscreen first (36wed's io socket, PNL_, also gets a type 1 message, but on
// a later socket).
export function pyscreenSocket(records) {
  let schemaSock;
  for (const r of records) {
    if (r.kind === OPEN) {
      const tag = Number(BigInt(r.peer) & 0xffffffffn);
      if (tag === DIS || new TextDecoder().decode(r.data) === 'pyscreen') return r.sock;
    } else if (r.kind === MESSAGE && msgType(r.data) === MSG.SCHEMA && !(schemaSock <= r.sock)) schemaSock = r.sock;
  }
  return schemaSock;
}

// Schema and snapshots ({ t: ms, v: { name: value } }) of the pyscreen
// socket of one block's records (e.g. blockRecords()); other sockets are
// ignored. sock is undefined (and snaps empty) if there is none.
export function decodePyscreen(records) {
  records = [...records];
  const sock = pyscreenSocket(records);
  let schema;
  const snaps = [];
  for (const r of records) {
    if (r.kind !== MESSAGE || r.sock !== sock) continue;
    const buf = Buffer.from(r.data.buffer, r.data.byteOffset, r.data.length);
    const type = msgType(r.data);
    if (type === MSG.SCHEMA) schema = parseSchema(buf);
    else if (type === MSG.SNAPSHOT && schema) snaps.push({ t: Number(r.timer), v: parseSnapshot(buf, schema) });
  }
  return { sock, schema, snaps };
}

export function parseSnapshot(buf, schema) {
  if (buf.readUInt32LE(0) !== MSG.SNAPSHOT) throw new Error('not a snapshot message');
  const body = buf.subarray(4);
  const [b, i, d, s] = TYPES.map((_, k) => body.readUInt32LE(4 * k));
  const out = {};
  schema.bool.forEach((name, k) => { out[name] = body[b + k] !== 0; });
  schema.int.forEach((name, k) => { out[name] = body.readInt32LE(i + 4 * k); });
  schema.double.forEach((name, k) => { out[name] = body.readDoubleLE(d + 8 * k); });
  schema.string.forEach((name, k) => {
    const at = body.readUInt32LE(s + 4 * k);
    out[name] = at ? cstr(body, at) : '';
  });
  return out;
}

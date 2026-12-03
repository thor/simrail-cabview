// Decoder for the "pyscreen" bus socket, which feeds cab displays with train
// state. Learned from captures (see README):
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

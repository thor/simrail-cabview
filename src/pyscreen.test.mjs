import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pyscreenSocket, decodePyscreen } from './pyscreen.mjs';
import { tagValue } from './host/bus.mjs';

// A schema message: u32 type 1, then 4 table offsets, the tables (name
// offsets plus an end marker each), then the names; padded to `size`.
function schemaMsg(names, size = 8192) {
  const tables = ['bool', 'int', 'double', 'string'].map(t => names[t] ?? []);
  const all = tables.flat();
  let at = 16 + tables.reduce((n, t) => n + 4 * (t.length + 1), 0);
  const nameAt = all.map(n => { const o = at; at += n.length + 1; return o; });
  const body = new Uint8Array(size - 4), dv = new DataView(body.buffer);
  let o = 16, k = 0;
  tables.forEach((t, i) => {
    dv.setUint32(4 * i, o, true);
    for (const _ of t) { dv.setUint32(o, nameAt[k++], true); o += 4; }
    dv.setUint32(o, at, true); o += 4; // end marker
  });
  all.forEach((n, i) => body.set(new TextEncoder().encode(n), nameAt[i]));
  return withType(1, body);
}

// A snapshot message: u32 type 2, then 4 section offsets and the values.
function snapshotMsg({ bool = [], int = [], double = [] }, size = 2048) {
  const body = new Uint8Array(size - 4), dv = new DataView(body.buffer);
  const b = 16, i = 64, d = 128, s = 256;
  [b, i, d, s].forEach((v, k) => dv.setUint32(4 * k, v, true));
  bool.forEach((v, k) => { body[b + k] = v ? 1 : 0; });
  int.forEach((v, k) => dv.setInt32(i + 4 * k, v, true));
  double.forEach((v, k) => dv.setFloat64(d + 8 * k, v, true));
  return withType(2, body);
}

const withType = (type, body) => {
  const out = new Uint8Array(4 + body.length);
  new DataView(out.buffer).setUint32(0, type, true);
  out.set(body, 4);
  return out;
};

const peer = tag => BigInt(tagValue(tag));
const msg = (sock, timer, data, from = 'SRC_') => ({ sock, kind: 3, timer: BigInt(timer), peer: peer(from) | (1n << 32n), data });
const open = (sock, tag, channel) => ({ sock, kind: 8, timer: 0n, peer: peer(tag), data: new TextEncoder().encode(channel) });

// 36wed's io socket: a type-1 table of 65536 B whose tables are far longer
// than a pyscreen schema's, then type-2 messages of 8192 B.
const ioTable = schemaMsg({ bool: Array(300).fill('f'), int: Array(300).fill('f'), double: Array(300).fill('f'), string: [] }, 65536);
const ioData = () => withType(2, new Uint8Array(8188).fill(7));

const pyschema = schemaMsg({ bool: ['shp'], int: ['screenmode'], double: ['velocity'] });
const snap = v => snapshotMsg({ bool: [true], int: [3], double: [v] });

// sock 1 pyscreen, sock 2 io, interleaved the way 36wed captures are.
const wed = (opens) => [
  ...(opens ? [open(1, 'DIS_', 'pyscreen'), open(2, 'PNL_', 'io')] : []),
  msg(1, 10, pyschema),
  msg(2, 10, ioTable, 'SIM_'),
  msg(1, 20, snap(1.5)), msg(2, 20, ioData(), 'SIM_'),
  msg(1, 30, snap(2.5)), msg(2, 30, ioData(), 'SIM_'),
];

test('pyscreenSocket: the socket whose open record says DIS_ / pyscreen', () => {
  assert.equal(pyscreenSocket(wed(true)), 1);
  // Socket numbers come from the open records, not their order.
  const swapped = wed(true).map(r => ({ ...r, sock: 3 - r.sock }));
  assert.equal(pyscreenSocket(swapped), 2);
});

test('pyscreenSocket: without open records, the lowest socket that received a schema', () => {
  assert.equal(pyscreenSocket(wed(false)), 1);
  assert.equal(pyscreenSocket([msg(4, 10, pyschema), msg(4, 20, snap(1))]), 4);
  assert.equal(pyscreenSocket([open(1, 'EVC_', 'evc_sim'), msg(1, 10, new TextEncoder().encode('etcs::level=2'))]), undefined);
});

test('decodePyscreen: decodes only the pyscreen socket (36wed io socket alongside)', () => {
  for (const opens of [true, false]) {
    const { sock, schema, snaps } = decodePyscreen(wed(opens));
    assert.equal(sock, 1);
    assert.deepEqual(schema, { bool: ['shp'], int: ['screenmode'], double: ['velocity'], string: [] });
    assert.deepEqual(snaps, [
      { t: 20, v: { shp: true, screenmode: 3, velocity: 1.5 } },
      { t: 30, v: { shp: true, screenmode: 3, velocity: 2.5 } },
    ]);
  }
});

test('decodePyscreen: a single-socket capture (E186, no open records)', () => {
  const { sock, snaps } = decodePyscreen([msg(1, 5, pyschema), msg(1, 6, new Uint8Array(256).fill(0).map((_, i) => (i ? 0 : 3))), msg(1, 7, snap(9))]);
  assert.equal(sock, 1);
  assert.deepEqual(snaps.map(s => s.v.velocity), [9]);
});

// Tap record format, environment-neutral (Uint8Array only, no Buffer).
// Written by tools/instrument.mjs and tools/memtap.ps1, served by
// server/capture-stream.mjs, and parsed again in the browser.
//
// Record: u32 'SRTP', u8 socket, u8 kind, u16 0, i64 timer, u64 peer, u32 len, data.
// Parsed records are { sock, kind, timer: bigint, peer: bigint, data: Uint8Array }.
//
// peer is the bus peer as the guest sees it: low u32 = tag (e.g. 'SRC_' as a
// big-endian u32), high u32 = index (unique per bus). Kind 8 ('open') is
// written by instrumented builds on open_socket: own tag in peer, channel
// name as data.

export const KIND = { 1: 'join', 2: 'leave', 3: 'msg', 4: 'input', 5: 'send_to', 6: 'broadcast', 7: 'broadcast_tid', 8: 'open' };

export const peerParts = peer => ({ tag: Number(BigInt(peer) & 0xffffffffn), index: Number(BigInt(peer) >> 32n) });
export const peerOf = (tag, index) => BigInt(tag >>> 0) | (BigInt(index >>> 0) << 32n);
export const HEADER_SIZE = 28;
export const MAX_RECORD = 1 << 20; // larger lengths mean a false magic match
const MAGIC = 0x50545253; // 'SRTP' little-endian
const MAGIC_BYTES = [0x53, 0x52, 0x54, 0x50];

// Index of the next record magic at or after `from`, or -1.
export function findMagic(buf, from = 0) {
  for (let i = buf.indexOf(MAGIC_BYTES[0], from); i >= 0 && i + 4 <= buf.length; i = buf.indexOf(MAGIC_BYTES[0], i + 1)) {
    if (buf[i + 1] === MAGIC_BYTES[1] && buf[i + 2] === MAGIC_BYTES[2] && buf[i + 3] === MAGIC_BYTES[3]) return i;
  }
  return -1;
}

// A plausible header at `o` (magic, reserved 0, known kind, sane length).
// Payloads can contain 'SRTP', so a resync must not trust the magic alone.
const validHeader = (dv, o) => dv.getUint32(o, true) === MAGIC && dv.getUint16(o + 6, true) === 0 &&
  KIND[dv.getUint8(o + 5)] !== undefined && dv.getUint32(o + 24, true) <= MAX_RECORD;

// Parse one record at `o`. Returns { record, next } or null if incomplete.
function parseAt(buf, dv, o) {
  if (o + HEADER_SIZE > buf.length) return null;
  const len = dv.getUint32(o + 24, true);
  if (o + HEADER_SIZE + len > buf.length) return null;
  return {
    record: {
      sock: dv.getUint8(o + 4),
      kind: dv.getUint8(o + 5),
      timer: dv.getBigInt64(o + 8, true),
      peer: dv.getBigUint64(o + 16, true),
      // A subarray of the input (a Buffer stays a Buffer).
      data: buf.subarray(o + HEADER_SIZE, o + HEADER_SIZE + len),
    },
    next: o + HEADER_SIZE + len,
  };
}

// All records of a complete buffer. Captures from memtap can start
// mid-record (ring overrun), so skip ahead to the next magic whenever the
// stream isn't aligned; onSkip(bytes, at) reports each skip.
export function* records(buf, onSkip = () => {}) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  for (let o = 0; o + HEADER_SIZE <= buf.length;) {
    if (!validHeader(dv, o)) {
      const next = findMagic(buf, o + 1);
      if (next < 0) return;
      onSkip(next - o, next);
      o = next;
      continue;
    }
    const r = parseAt(buf, dv, o);
    if (!r) return;
    yield r.record;
    o = r.next;
  }
}

// Records of one capture block: [prologue, ring] streams (either may be
// missing). The ring repeats the prologue: if it starts with the same bytes
// (it hasn't wrapped), the prologue is skipped; otherwise ring records older
// than the prologue's last one are dropped.
export function* blockRecords(streams) {
  const [pro, ring] = streams;
  const prefix = pro && ring && ring.length >= pro.length && pro.every((b, i) => ring[i] === b);
  let last = -1n;
  for (const stream of prefix ? [ring] : streams) {
    if (!stream) continue;
    for (const r of records(stream)) {
      if (r.timer < last) continue;
      last = r.timer;
      yield r;
    }
  }
}

export function encodeRecord({ sock, kind, timer, peer = 0n, data = new Uint8Array() }) {
  const out = new Uint8Array(HEADER_SIZE + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint8(4, sock);
  dv.setUint8(5, kind);
  dv.setBigInt64(8, BigInt(timer), true);
  dv.setBigUint64(16, BigInt(peer), true);
  dv.setUint32(24, data.length, true);
  out.set(data, HEADER_SIZE);
  return out;
}

// Incremental parser for a byte stream that arrives in arbitrary chunks
// (fetch body, WebSocket). push(chunk) returns the records completed by it;
// their data is copied, so chunks can be dropped.
export class TapStreamParser {
  #buf = new Uint8Array(0);
  skipped = 0;

  push(chunk) {
    const buf = new Uint8Array(this.#buf.length + chunk.length);
    buf.set(this.#buf);
    buf.set(chunk, this.#buf.length);
    const dv = new DataView(buf.buffer);
    const out = [];
    let o = 0;
    while (o + 4 <= buf.length) {
      const bad = dv.getUint32(o, true) !== MAGIC || (o + HEADER_SIZE <= buf.length && !validHeader(dv, o));
      if (bad) {
        const next = findMagic(buf, o + 1);
        const skip = (next < 0 ? buf.length - 3 : next) - o;
        this.skipped += skip;
        o += skip;
        if (next < 0) break;
        continue;
      }
      const r = parseAt(buf, dv, o);
      if (!r) break;
      r.record.data = r.record.data.slice();
      out.push(r.record);
      o = r.next;
    }
    this.#buf = buf.slice(o);
    return out;
  }
}

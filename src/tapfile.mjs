// Parser for tap capture streams (build_tap.mjs, instrument.mjs, memtap.ps1).
//
// Record: u32 'SRTP', u8 socket, u8 kind, u16 0, i64 timer, u64 peer, u32 len, data.

export const KIND = { 1: 'join', 2: 'leave', 3: 'msg', 4: 'input', 5: 'send_to', 6: 'broadcast', 7: 'broadcast_tid', 8: 'open' };
const MAGIC = 0x50545253;

// Works on any Uint8Array (Buffer or not), so the parser runs in browsers too.
function findMagic(dv, from) {
  for (let o = from; o + 4 <= dv.byteLength; o++) if (dv.getUint32(o, true) === MAGIC) return o;
  return -1;
}

// Records of one capture block: [prologue, ring] streams (either may be missing).
// The ring repeats the prologue: if it starts at the same bytes (it hasn't
// wrapped), the prologue is skipped; otherwise ring records older than the
// prologue's last one are dropped.
export function* blockRecords(streams) {
  const [pro, ring] = streams;
  const prefix = pro && ring && ring.length >= pro.length && pro.every((b, i) => ring[i] === b);
  let last = -1n;
  for (const stream of prefix ? [ring] : streams) {
    for (const r of records(stream)) {
      if (r.timer < last) continue;
      last = r.timer;
      yield r;
    }
  }
}

// Captures from memtap can start mid-record (ring overrun), so skip ahead to
// the next record magic whenever the stream isn't aligned.
export function* records(buf, onSkip = () => {}) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  for (let o = 0; o + 28 <= buf.length;) {
    if (dv.getUint32(o, true) !== MAGIC) {
      const next = findMagic(dv, o + 1);
      if (next < 0) return;
      onSkip(next - o, next);
      o = next;
      continue;
    }
    const len = dv.getUint32(o + 24, true);
    if (o + 28 + len > buf.length) return;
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

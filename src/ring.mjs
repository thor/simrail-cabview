// Find the capture blocks of an instrumented module (tools/instrument.mjs) in
// its memory and return their contents in tap format, the same way
// tools/memtap.ps1 reads them out of the game. Environment-neutral.
const MARKER = new TextEncoder().encode('SIMRAIL-CABVIEW1');

// -> [{ address, records, prologue: Uint8Array, ring: Uint8Array (oldest first) }]
export function readRings(memory) {
  const m = new Uint8Array(memory);
  const out = [];
  for (let i = m.indexOf(MARKER[0]); i >= 0; i = m.indexOf(MARKER[0], i + 1)) {
    if (!MARKER.every((b, k) => m[i + k] === b)) continue;
    const dv = new DataView(m.buffer, i);
    const size = dv.getUint32(16, true), records = dv.getUint32(20, true), pos = Number(dv.getBigUint64(24, true));
    const proSize = dv.getUint32(32, true), proUsed = dv.getUint32(36, true);
    const ringArea = m.subarray(i + 192 + proSize, i + 192 + proSize + size);
    const start = Math.max(0, pos - size);
    const ring = new Uint8Array(pos - start);
    for (let k = 0; k < ring.length; k++) ring[k] = ringArea[(start + k) % size];
    out.push({ address: i, records, prologue: m.slice(i + 192, i + 192 + proUsed), ring });
  }
  return out;
}

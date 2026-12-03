// Offline stand-in for a fast instrumented module (like 36wed's pyscreen at
// ~780 KiB/s) when testing tools/memtap.ps1: one ring block with the layout and
// write order of tools/instrument.mjs, filled at RATE KiB/s with records whose
// payload carries a sequence number and a byte pattern, so
// tools/check_ring_seq.mjs can tell torn, reordered, duplicated and lost
// records apart. No wasm and no game files needed.
//
// usage: node tools/ring_stress.mjs     (prints "pid <n>"; exits after SECONDS)
// env:  SECONDS (20), RATE (4096 KiB/s), SIZES ("2048,8192": payload sizes, cycled),
//       BALLAST_MB (1024: extra committed memory, makes memtap's scans slow)
const SECONDS = Number(process.env.SECONDS ?? 20);
const RATE = Number(process.env.RATE ?? 4096) * 1024;
const SIZES = (process.env.SIZES ?? '2048,8192').split(',').map(Number);
// Committed memory that memtap's scan has to read through, so scans take
// noticeable time as they do in SimRail (~6 s there).
const BALLAST_MB = Number(process.env.BALLAST_MB ?? 1024);
const ballast = [];
for (let mb = 0; mb < BALLAST_MB; mb += 256) ballast.push(Buffer.alloc(Math.min(256, BALLAST_MB - mb) << 20, 0x5a));

// Block layout as in tools/instrument.mjs (header 0..191, prologue, ring).
const PROLOGUE = 192, PROLOGUE_SIZE = 0x40000, RING_SIZE = 0x100000, REC_HEADER = 28;
const RING = PROLOGUE + PROLOGUE_SIZE;
const block = Buffer.alloc(RING + RING_SIZE);
const pos64 = new BigInt64Array(block.buffer, block.byteOffset + 24, 1);   // published write position
const count32 = new Uint32Array(block.buffer, block.byteOffset + 20, 1);

// Header: marker last, so a scan never sees a half-made block.
block.writeUInt32LE(RING_SIZE, 16);
block.writeUInt32LE(PROLOGUE_SIZE, 32);
block.write(['SIMRAIL', 'CABVIEW1'].join('-'), 0, 'ascii');   // not one literal: keep the source text from matching

// Payload of record `seq`: u32 seq, then bytes (seq + i) & 0xff (checked by
// tools/check_ring_seq.mjs).
const payload = (seq, len) => {
  const d = Buffer.alloc(len);
  for (let i = 4; i < len; i++) d[i] = (seq + i) & 0xff;
  d.writeUInt32LE(seq >>> 0, 0);
  return d;
};

// Same as instrument.mjs $tap_write: copy into the ring at pos, wrapping.
const put = (pos, src) => {
  const off = Number(pos % BigInt(RING_SIZE)), first = Math.min(src.length, RING_SIZE - off);
  src.copy(block, RING + off, 0, first);
  src.copy(block, RING, first);
  return pos + BigInt(src.length);
};

const t0 = performance.now();
let seq = 0, bytes = 0;
const writeRecord = () => {
  const len = SIZES[seq % SIZES.length];
  const h = Buffer.alloc(REC_HEADER);
  h.writeUInt32LE(0x50545253, 0);   // 'SRTP'
  h[4] = 1; h[5] = 3;               // socket 1, received message
  h.writeBigInt64LE(BigInt(Math.round(performance.now() - t0)), 8);
  h.writeUInt32LE(len, 24);
  // Header, then data, then publish the position, as $tap_put does.
  let pos = Atomics.load(pos64, 0);
  pos = put(put(pos, h), payload(seq, len));
  Atomics.store(pos64, 0, pos);
  Atomics.add(count32, 0, 1);
  seq++; bytes += REC_HEADER + len;
};

console.log(`pid ${process.pid}: ring block at ${RATE / 1024} KiB/s for ${SECONDS} s`);
const tick = () => {
  const ms = performance.now() - t0;
  if (ms >= SECONDS * 1000) {
    console.log(`done: ${seq} records, ${bytes} bytes`);
    // Keep the block readable a little longer so memtap's last drain finds it.
    setTimeout(() => process.exit(0), 3000);
    return;
  }
  while (bytes < (ms / 1000) * RATE) writeRecord();
  setImmediate(tick);
};
tick();

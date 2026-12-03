// Instrument a SimRail screen module so it records its own bus traffic while
// working normally. Every socket event it receives is appended to a ring
// buffer in the module's memory, behind a marker that an external reader
// (tools/memtap.ps1) finds in the SimRail process and follows.
//
// The game's write_file doesn't land on disk, so the ring is the way out.
//
// Ring block layout (little endian), allocated with the module's alloc_mem:
//   0   16 bytes  marker "SIMRAIL-CABVIEW1"
//   16  u32       ring size
//   20  u32       record count
//   24  u64       write position (total bytes ever written; ring offset = pos % size)
//   32  u32       fulfiller->socket map (SOCK_SLOTS x {ful, sock})
//   ... ring bytes
// Records use the tap format: u32 'SRTP', u8 socket handle, u8 kind
// (1 join, 2 leave, 3 message), u16 0, i64 timer, u64 peer, u32 len, data.
//
// Works on your local copy at build time; the result is for local use only.
//
// usage: node tools/instrument.mjs <in.wasm> <out.wasm>
import { readFile, writeFile } from 'node:fs/promises';
import initWabt from 'wabt';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: node tools/instrument.mjs <in.wasm> <out.wasm>');
  process.exit(1);
}

const FEATURES = { bulk_memory: true, sign_extension: true, mutable_globals: true };
const RING_SIZE = 0x100000;    // 1 MiB
const SOCK_SLOTS = 16;         // fulfiller -> socket handle map entries
const MAP = 32;                // offset of the map in the block
const RING = MAP + SOCK_SLOTS * 8;
const MAX_RECORD = RING_SIZE / 2;

const wabt = await initWabt();
const mod = wabt.readWasm(await readFile(input), { readDebugNames: false, ...FEATURES });
let text = mod.toText({ foldExprs: false, inlineExport: false });

// Imports keep their order; find the indices we need by name.
const importIndex = name => {
  const m = text.match(new RegExp(`\\(import "simrail_base_v1" "${name}" \\(func \\(;(\\d+);\\)`));
  if (!m) throw new Error(`import ${name} not found`);
  return Number(m[1]);
};
const exportIndex = name => {
  const m = text.match(new RegExp(`\\(export "${name}" \\(func (\\d+)\\)\\)`));
  if (!m) throw new Error(`export ${name} not found`);
  return Number(m[1]);
};
const SOCKET_RECEIVE = importIndex('socket_receive');
const GET_TIMER = importIndex('get_timer');
const ALLOC = exportIndex('alloc_mem');

// Find the receive callback (callback_fulfill_socket_receive) by its debug
// name: count functions, imports first, in a name-annotated listing.
const names = wabt.readWasm(await readFile(input), { readDebugNames: true, ...FEATURES });
names.generateNames();
names.applyNames();
const namedText = names.toText({ foldExprs: false, inlineExport: false });
let funcIdx = -1, CALLBACK = -1;
for (const line of namedText.split('\n')) {
  const m = line.match(/^  \((func|import "[^"]+" "[^"]+" \(func) \$(\S+)/);
  if (!m) continue;
  funcIdx++;
  if (m[2].startsWith('callback_fulfill_socket_receive')) { CALLBACK = funcIdx; break; }
}
if (CALLBACK < 0) throw new Error('callback_fulfill_socket_receive not found (no debug names?)');
console.log(`socket_receive=${SOCKET_RECEIVE} get_timer=${GET_TIMER} alloc_mem=${ALLOC} callback=${CALLBACK}`);

// 1. Route every socket_receive call through $tap_socket_receive, which
//    remembers which socket a fulfiller belongs to.
const callRe = new RegExp(`(\\n\\s+)call ${SOCKET_RECEIVE}\\n`, 'g');
const callSites = text.match(callRe)?.length ?? 0;
text = text.replace(callRe, `$1call $tap_socket_receive\n`);

// 2. Record at the start of the receive callback.
const head = new RegExp(`(\\n  \\(func \\(;${CALLBACK};\\) \\(type \\d+\\) \\(param i32 i32 i32 i32 i32 i32\\)[^\\n]*\\n(?:    \\(local [^\\n]*\\n)*)`);
if (!head.test(text)) throw new Error('could not locate callback body');
text = text.replace(head, `$1    local.get 0\n    local.get 1\n    local.get 2\n    local.get 3\n    local.get 4\n    local.get 5\n    call $tap_record\n`);

// 3. Append the tap functions and state before the module's closing paren.
const marker = Buffer.from('SIMRAIL-CABVIEW1');
const tap = `
  (global $tap (mut i32) (i32.const 0))
  (func $tap_init
    (if (global.get $tap) (then (return)))
    (global.set $tap (call ${ALLOC} (i32.const ${RING + RING_SIZE})))
    (memory.fill (global.get $tap) (i32.const 0) (i32.const ${RING}))
    (i32.store offset=16 (global.get $tap) (i32.const ${RING_SIZE}))
    ;; marker last, so a reader never sees a half-initialised block
    (i64.store offset=8 (global.get $tap) (i64.const 0x${marker.readBigUInt64LE(8).toString(16)}))
    (i64.store (global.get $tap) (i64.const 0x${marker.readBigUInt64LE(0).toString(16)})))
  (func $tap_slot (param $ful i32) (result i32)
    (i32.add (i32.add (global.get $tap) (i32.const ${MAP}))
      (i32.shl (i32.rem_u (i32.shr_u (local.get $ful) (i32.const 3)) (i32.const ${SOCK_SLOTS})) (i32.const 3))))
  (func $tap_socket_receive (param $sock i32) (param $fn i32) (param $cancel i32) (param $ful i32)
    (local $slot i32)
    (call $tap_init)
    (local.set $slot (call $tap_slot (local.get $ful)))
    (i32.store (local.get $slot) (local.get $ful))
    (i32.store offset=4 (local.get $slot) (local.get $sock))
    (call ${SOCKET_RECEIVE} (local.get $sock) (local.get $fn) (local.get $cancel) (local.get $ful)))
  (func $tap_sock_of (param $ful i32) (result i32)
    (local $slot i32)
    (local.set $slot (call $tap_slot (local.get $ful)))
    (if (result i32) (i32.eq (i32.load (local.get $slot)) (local.get $ful))
      (then (i32.load offset=4 (local.get $slot)))
      (else (i32.const 255))))
  ;; Copy len bytes from src into the ring at pos, wrapping at the end, and
  ;; return the new position. The caller publishes it once the record is complete.
  (func $tap_write (param $pos i64) (param $src i32) (param $len i32) (result i64)
    (local $off i32) (local $first i32) (local $ring i32)
    (local.set $ring (i32.add (global.get $tap) (i32.const ${RING})))
    (local.set $off (i32.wrap_i64 (i64.rem_u (local.get $pos) (i64.const ${RING_SIZE}))))
    (local.set $first (i32.sub (i32.const ${RING_SIZE}) (local.get $off)))
    (if (i32.gt_u (local.get $first) (local.get $len)) (then (local.set $first (local.get $len))))
    (memory.copy (i32.add (local.get $ring) (local.get $off)) (local.get $src) (local.get $first))
    (memory.copy (local.get $ring) (i32.add (local.get $src) (local.get $first))
                 (i32.sub (local.get $len) (local.get $first)))
    (i64.add (local.get $pos) (i64.extend_i32_u (local.get $len))))
  (func $tap_record (param $ful i32) (param $kind i32) (param $lo i32) (param $hi i32) (param $data i32) (param $len i32)
    (local $h i32)
    (call $tap_init)
    (if (i32.ne (local.get $kind) (i32.const 3)) (then (local.set $len (i32.const 0))))
    (if (i32.gt_u (local.get $len) (i32.const ${MAX_RECORD})) (then (local.set $len (i32.const ${MAX_RECORD}))))
    ;; scratch space for the 28-byte record header, allocated once
    (local.set $h (global.get $tap_hdr))
    (if (i32.eqz (local.get $h)) (then
      (local.set $h (call ${ALLOC} (i32.const 32)))
      (global.set $tap_hdr (local.get $h))))
    (i32.store (local.get $h) (i32.const 0x50545253))
    (i32.store8 offset=4 (local.get $h) (call $tap_sock_of (local.get $ful)))
    (i32.store8 offset=5 (local.get $h) (local.get $kind))
    (i32.store16 offset=6 (local.get $h) (i32.const 0))
    (i64.store offset=8 (local.get $h) (call ${GET_TIMER}))
    (i32.store offset=16 (local.get $h) (local.get $lo))
    (i32.store offset=20 (local.get $h) (local.get $hi))
    (i32.store offset=24 (local.get $h) (local.get $len))
    (i64.store offset=24 (global.get $tap)
      (call $tap_write
        (call $tap_write (i64.load offset=24 (global.get $tap)) (local.get $h) (i32.const 28))
        (local.get $data) (local.get $len)))
    (i32.store offset=20 (global.get $tap) (i32.add (i32.load offset=20 (global.get $tap)) (i32.const 1))))
  (global $tap_hdr (mut i32) (i32.const 0))
`;
text = text.replace(/\)\s*$/, `${tap})\n`);

const out = wabt.parseWat('instrumented.wat', text, FEATURES);
out.validate();
const bin = Buffer.from(out.toBinary({}).buffer);
await WebAssembly.compile(bin);
await writeFile(output, bin);
console.log(`wrote ${output} (${bin.length} bytes, ${callSites} socket_receive call sites rerouted)`);

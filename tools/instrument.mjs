// Instrument a SimRail screen module so it records its own bus traffic while
// working normally. Every socket event it receives, and every message it
// sends, is appended to a ring buffer in the module's memory, behind a marker
// that an external reader (tools/memtap.ps1) finds in the SimRail process.
// The first records also go to a prologue area that is never overwritten, so
// start-up traffic (the field subscription) survives until the reader arrives.
//
// The game's write_file doesn't land on disk, so memory is the way out.
//
// Block layout (little endian), allocated with the module's alloc_mem:
//   0    16 bytes  marker "SIMRAIL-CABVIEW1"
//   16   u32       ring size
//   20   u32       record count
//   24   u64       ring write position (total bytes; ring offset = pos % size)
//   32   u32       prologue size
//   36   u32       prologue bytes used
//   64   map       SOCK_SLOTS x {u32 fulfiller, u32 socket handle + 1} (0 = free)
//   192  prologue  PROLOGUE_SIZE bytes
//   ...  ring      RING_SIZE bytes
// Records use the tap format: u32 'SRTP', u8 socket handle, u8 kind, u16 0,
// i64 timer, u64 peer, u32 len, data. Kinds: 1 join, 2 leave, 3 received,
// 5 send_to, 6 broadcast, 7 broadcast_tid (peer = target id for 5 and 7),
// 8 open_socket (peer = own tag, data = channel name).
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
export const LAYOUT = { MAP: 64, PROLOGUE: 192 };
const SOCK_SLOTS = 16;
const PROLOGUE_SIZE = 0x40000;   // 256 KiB
const RING_SIZE = 0x100000;      // 1 MiB
const RING = LAYOUT.PROLOGUE + PROLOGUE_SIZE;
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
const IMP = Object.fromEntries(['open_socket', 'socket_receive', 'socket_send_to', 'socket_broadcast', 'socket_broadcast_tid', 'get_timer']
  .map(n => [n, importIndex(n)]));
const ALLOC = exportIndex('alloc_mem');

// Find the receive callback (callback_fulfill_socket_receive) by its debug
// name: count functions, imports first, in a name-annotated listing.
const names = wabt.readWasm(await readFile(input), { readDebugNames: true, ...FEATURES });
names.generateNames();
names.applyNames();
let funcIdx = -1, CALLBACK = -1;
for (const line of names.toText({ foldExprs: false, inlineExport: false }).split('\n')) {
  const m = line.match(/^  \((func|import "[^"]+" "[^"]+" \(func) \$(\S+)/);
  if (!m) continue;
  funcIdx++;
  if (m[2].startsWith('callback_fulfill_socket_receive')) { CALLBACK = funcIdx; break; }
}
if (CALLBACK < 0) throw new Error('callback_fulfill_socket_receive not found (no debug names?)');
console.log(`imports ${JSON.stringify(IMP)} alloc_mem=${ALLOC} callback=${CALLBACK}`);

// 1. Route socket calls through wrappers.
const reroute = (index, wrapper) => {
  // A call can end its line or close the function: "call 12" or "call 12)".
  const re = new RegExp(`(\\n\\s+)call ${index}(?=[\\n)])`, 'g');
  const n = text.match(re)?.length ?? 0;
  text = text.replace(re, `$1call ${wrapper}`);
  return n;
};
const sites = {
  open_socket: reroute(IMP.open_socket, '$tap_open_socket'),
  receive: reroute(IMP.socket_receive, '$tap_socket_receive'),
  send_to: reroute(IMP.socket_send_to, '$tap_send_to'),
  broadcast: reroute(IMP.socket_broadcast, '$tap_broadcast'),
  broadcast_tid: reroute(IMP.socket_broadcast_tid, '$tap_broadcast_tid'),
};

// 2. Record at the start of the receive callback.
const head = new RegExp(`(\\n  \\(func \\(;${CALLBACK};\\) \\(type \\d+\\) \\(param i32 i32 i32 i32 i32 i32\\)[^\\n]*\\n(?:    \\(local [^\\n]*\\n)*)`);
if (!head.test(text)) throw new Error('could not locate callback body');
text = text.replace(head, `$1    local.get 0\n    local.get 1\n    local.get 2\n    local.get 3\n    local.get 4\n    local.get 5\n    call $tap_record\n`);

// 3. Append the tap functions and state before the module's closing paren.
const marker = Buffer.from('SIMRAIL-CABVIEW1');
const tap = `
  (global $tap (mut i32) (i32.const 0))
  (global $tap_hdr (mut i32) (i32.const 0))
  (func $tap_init
    (if (global.get $tap) (then (return)))
    (global.set $tap_hdr (call ${ALLOC} (i32.const 32)))
    (global.set $tap (call ${ALLOC} (i32.const ${RING + RING_SIZE})))
    (memory.fill (global.get $tap) (i32.const 0) (i32.const ${LAYOUT.PROLOGUE}))
    (i32.store offset=16 (global.get $tap) (i32.const ${RING_SIZE}))
    (i32.store offset=32 (global.get $tap) (i32.const ${PROLOGUE_SIZE}))
    ;; marker last, so a reader never sees a half-initialised block
    (i64.store offset=8 (global.get $tap) (i64.const 0x${marker.readBigUInt64LE(8).toString(16)}))
    (i64.store (global.get $tap) (i64.const 0x${marker.readBigUInt64LE(0).toString(16)})))
  ;; Fulfiller -> socket map: one slot per socket {u32 fulfiller, u32 socket + 1}
  ;; (0 = free). A socket has one pending receive at a time, so registering
  ;; overwrites that socket's slot; a fulfiller address reused by another
  ;; socket evicts the stale entry. Lookups search all slots.
  (func $tap_socket_receive (param $sock i32) (param $fn i32) (param $cancel i32) (param $ful i32)
    (local $p i32) (local $end i32) (local $key i32) (local $own i32) (local $free i32)
    (call $tap_init)
    (local.set $key (i32.add (local.get $sock) (i32.const 1)))
    (local.set $p (i32.add (global.get $tap) (i32.const ${LAYOUT.MAP})))
    (local.set $end (i32.add (local.get $p) (i32.const ${SOCK_SLOTS * 8})))
    (loop $next
      (if (i32.and (i32.eq (i32.load (local.get $p)) (local.get $ful))
                   (i32.ne (i32.load offset=4 (local.get $p)) (local.get $key)))
        (then (i64.store (local.get $p) (i64.const 0))))
      (if (i32.eq (i32.load offset=4 (local.get $p)) (local.get $key))
        (then (local.set $own (local.get $p))))
      (if (i32.and (i32.eqz (local.get $free)) (i32.eqz (i32.load offset=4 (local.get $p))))
        (then (local.set $free (local.get $p))))
      (local.set $p (i32.add (local.get $p) (i32.const 8)))
      (br_if $next (i32.lt_u (local.get $p) (local.get $end))))
    (if (local.get $own) (then (local.set $free (local.get $own))))
    (if (local.get $free)
      (then
        (i32.store (local.get $free) (local.get $ful))
        (i32.store offset=4 (local.get $free) (local.get $key))))
    (call ${IMP.socket_receive} (local.get $sock) (local.get $fn) (local.get $cancel) (local.get $ful)))
  (func $tap_sock_of (param $ful i32) (result i32)
    (local $p i32) (local $end i32)
    (local.set $p (i32.add (global.get $tap) (i32.const ${LAYOUT.MAP})))
    (local.set $end (i32.add (local.get $p) (i32.const ${SOCK_SLOTS * 8})))
    (loop $next
      (if (i32.and (i32.eq (i32.load (local.get $p)) (local.get $ful))
                   (i32.ne (i32.load offset=4 (local.get $p)) (i32.const 0)))
        (then (return (i32.sub (i32.load offset=4 (local.get $p)) (i32.const 1)))))
      (local.set $p (i32.add (local.get $p) (i32.const 8)))
      (br_if $next (i32.lt_u (local.get $p) (local.get $end))))
    (i32.const 255))
  ;; Record which channel name and tag each socket handle belongs to (kind 8).
  (func $tap_open_socket (param $name i32) (param $len i32) (param $tag i32) (result i32)
    (local $sock i32)
    (local.set $sock (call ${IMP.open_socket} (local.get $name) (local.get $len) (local.get $tag)))
    (call $tap_put (local.get $sock) (i32.const 8) (local.get $tag) (i32.const 0) (local.get $name) (local.get $len))
    (local.get $sock))
  (func $tap_send_to (param $sock i32) (param $tid i32) (param $data i32) (param $len i32)
    (call $tap_put (local.get $sock) (i32.const 5) (local.get $tid) (i32.const 0) (local.get $data) (local.get $len))
    (call ${IMP.socket_send_to} (local.get $sock) (local.get $tid) (local.get $data) (local.get $len)))
  (func $tap_broadcast (param $sock i32) (param $data i32) (param $len i32)
    (call $tap_put (local.get $sock) (i32.const 6) (i32.const 0) (i32.const 0) (local.get $data) (local.get $len))
    (call ${IMP.socket_broadcast} (local.get $sock) (local.get $data) (local.get $len)))
  (func $tap_broadcast_tid (param $sock i32) (param $tid i32) (param $data i32) (param $len i32)
    (call $tap_put (local.get $sock) (i32.const 7) (local.get $tid) (i32.const 0) (local.get $data) (local.get $len))
    (call ${IMP.socket_broadcast_tid} (local.get $sock) (local.get $tid) (local.get $data) (local.get $len)))
  (func $tap_record (param $ful i32) (param $kind i32) (param $lo i32) (param $hi i32) (param $data i32) (param $len i32)
    (call $tap_init)
    (if (i32.ne (local.get $kind) (i32.const 3)) (then (local.set $len (i32.const 0))))
    (call $tap_put (call $tap_sock_of (local.get $ful)) (local.get $kind) (local.get $lo) (local.get $hi) (local.get $data) (local.get $len)))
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
  (func $tap_put (param $sock i32) (param $kind i32) (param $lo i32) (param $hi i32) (param $data i32) (param $len i32)
    (local $h i32) (local $used i32)
    (call $tap_init)
    (if (i32.gt_u (local.get $len) (i32.const ${MAX_RECORD})) (then (local.set $len (i32.const ${MAX_RECORD}))))
    (local.set $h (global.get $tap_hdr))
    (i32.store (local.get $h) (i32.const 0x50545253))
    (i32.store8 offset=4 (local.get $h) (local.get $sock))
    (i32.store8 offset=5 (local.get $h) (local.get $kind))
    (i32.store16 offset=6 (local.get $h) (i32.const 0))
    (i64.store offset=8 (local.get $h) (call ${IMP.get_timer}))
    (i32.store offset=16 (local.get $h) (local.get $lo))
    (i32.store offset=20 (local.get $h) (local.get $hi))
    (i32.store offset=24 (local.get $h) (local.get $len))
    ;; prologue: append whole records while they fit
    (local.set $used (i32.load offset=36 (global.get $tap)))
    (if (i32.le_u (i32.add (local.get $used) (i32.add (local.get $len) (i32.const 28))) (i32.const ${PROLOGUE_SIZE}))
      (then
        (memory.copy (i32.add (i32.add (global.get $tap) (i32.const ${LAYOUT.PROLOGUE})) (local.get $used))
                     (local.get $h) (i32.const 28))
        (memory.copy (i32.add (i32.add (global.get $tap) (i32.const ${LAYOUT.PROLOGUE + 28})) (local.get $used))
                     (local.get $data) (local.get $len))
        (i32.store offset=36 (global.get $tap) (i32.add (local.get $used) (i32.add (local.get $len) (i32.const 28))))))
    (i64.store offset=24 (global.get $tap)
      (call $tap_write
        (call $tap_write (i64.load offset=24 (global.get $tap)) (local.get $h) (i32.const 28))
        (local.get $data) (local.get $len)))
    (i32.store offset=20 (global.get $tap) (i32.add (i32.load offset=20 (global.get $tap)) (i32.const 1))))
`;
text = text.replace(/\)\s*$/, `${tap})\n`);

const out = wabt.parseWat('instrumented.wat', text, FEATURES);
out.validate();
const bin = Buffer.from(out.toBinary({}).buffer);
await WebAssembly.compile(bin);
await writeFile(output, bin);
console.log(`wrote ${output} (${bin.length} bytes; call sites rerouted: ${JSON.stringify(sites)})`);

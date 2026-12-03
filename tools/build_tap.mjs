// Build a "tap" screen module: it speaks the same host ABI as SimRail's screen
// modules, joins the given bus sockets and records everything it receives into
// numbered files via write_file. Drop it in place of a screen module to capture
// real bus traffic.
//
// usage: node tools/build_tap.mjs <out.wasm> <socket>:<tag> [<socket>:<tag> ...]
//   e.g. node tools/build_tap.mjs build/tap-e186.wasm pyscreen:DIS_ io:POI_
//
// It also behaves like an idle display (creates a texture, registers frame and
// input callbacks) and starts with as little memory as the real modules,
// because the game blanks the whole cab when a bare-bones v1 tap is loaded.
//
// Capture file format (little endian), one file per flush, named tap_NNNNN.bin:
//   per record: u32 magic 'SRTP', u8 socket index, u8 kind (1 join, 2 leave,
//   3 message, 4 input event), u16 reserved, i64 timer, u64 peer, u32 len,
//   then len bytes. Input events carry {u32 type, f32 x, f32 y}, socket 255.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import initWabt from 'wabt';

const [out, ...specs] = process.argv.slice(2);
if (!out || !specs.length) {
  console.error('usage: node tools/build_tap.mjs <out.wasm> <socket>:<tag> ...');
  process.exit(1);
}
const sockets = specs.map(s => {
  const [name, tag] = s.split(':');
  if (!tag || tag.length !== 4) throw new Error(`tag must be 4 chars: ${s}`);
  // The game's tags read as big-endian ASCII, e.g. 0x4449535F = "DIS_".
  return { name, tag: [...tag].reduce((v, c) => (v << 8) | c.charCodeAt(0), 0) >>> 0 };
});

const NAMES = 0x100;          // socket name strings
const MSGS = 0x400;           // debug strings
const FNAME = 0x800;          // "tap_NNNNN.bin" scratch
const PIXELS = 0x900;         // 4x4 white RGBA texture
const INPUT = 0xa00;          // scratch for an input event payload
const CAP = 0x10000;          // capture buffer start
const CAP_LIMIT = 0x30000;    // flush when this many bytes are buffered
const HEAP = 0x50000;         // bump heap for host allocations
const PAGES = 6;              // initial memory; real modules start at 2 and grow

let off = NAMES;
const names = sockets.map(s => { const o = off; off += s.name.length + 1; return { ...s, ptr: o }; });
const msgs = {};
off = MSGS;
for (const m of ['tap: init', 'tap: join', 'tap: leave', 'tap: flush ok', 'tap: flush FAILED', 'tap: socket cancelled']) {
  msgs[m] = { ptr: off, len: m.length }; off += m.length + 1;
}
const esc = s => [...s].map(c => '\\' + c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
const print = m => `(call $debug_print (i32.const ${msgs[m].ptr}) (i32.const ${msgs[m].len}))`;

const wat = `(module
  (import "simrail_base_v1" "debug_print" (func $debug_print (param i32 i32)))
  (import "simrail_base_v1" "get_timer" (func $get_timer (result i64)))
  (import "simrail_base_v1" "write_file" (func $write_file (param i32 i32 i32 i32) (result i32)))
  (import "simrail_base_v1" "delay" (func $delay (param i32 i32 i32 i32)))
  (import "simrail_base_v1" "open_socket" (func $open_socket (param i32 i32 i32) (result i32)))
  (import "simrail_base_v1" "socket_receive" (func $socket_receive (param i32 i32 i32 i32)))
  (import "simrail_ui_v1" "texture_create" (func $texture_create (param i32 i32 i32) (result i32)))
  (import "simrail_ui_v1" "on_present_request" (func $on_present_request (param i32 i32 i32)))
  (import "simrail_ui_v1" "on_input_event" (func $on_input_event (param i32 i32 i32)))

  (memory (export "memory") ${PAGES})
  (table (export "__indirect_function_table") 6 funcref)
  (elem (i32.const 1) $on_receive $on_cancel $on_flush_timer $on_frame $on_input)
  (data (i32.const ${PIXELS}) "${'\\ff'.repeat(64)}")

  ${names.map(n => `(data (i32.const ${n.ptr}) "${esc(n.name)}")`).join('\n  ')}
  ${Object.entries(msgs).map(([m, { ptr }]) => `(data (i32.const ${ptr}) "${esc(m)}")`).join('\n  ')}
  (data (i32.const ${FNAME}) "tap_00000.bin")

  ;; handle per socket index, stored at 0x10 + 4*i
  (global $cap_end (mut i32) (i32.const ${CAP}))
  (global $heap (mut i32) (i32.const ${HEAP}))
  (global $last_alloc (mut i32) (i32.const 0))
  (global $file_no (mut i32) (i32.const 0))

  ;; Bump allocator. Host allocations are short-lived (alloc, call, free),
  ;; so freeing the most recent block rolls the pointer back.
  (func (export "alloc_mem") (param $n i32) (result i32)
    (local $p i32) (local $need i32)
    (local.set $p (i32.and (i32.add (global.get $heap) (i32.const 15)) (i32.const -16)))
    (local.set $need (i32.sub (i32.add (local.get $p) (local.get $n)) (i32.mul (memory.size) (i32.const 65536))))
    (if (i32.gt_s (local.get $need) (i32.const 0))
      (then (drop (memory.grow (i32.add (i32.shr_u (local.get $need) (i32.const 16)) (i32.const 1))))))
    (global.set $last_alloc (local.get $p))
    (global.set $heap (i32.add (local.get $p) (local.get $n)))
    (local.get $p))
  (func (export "free_mem") (param $p i32)
    (if (i32.eq (local.get $p) (global.get $last_alloc))
      (then (global.set $heap (local.get $p)) (global.set $last_alloc (i32.const 0)))))

  (func (export "_initialize"))

  (func $listen (param $i i32)
    (call $socket_receive (i32.load (i32.add (i32.const 0x10) (i32.shl (local.get $i) (i32.const 2))))
      (i32.const 1) (i32.const 2) (local.get $i)))

  (func (export "init")
    ${print('tap: init')}
    (drop (call $texture_create (i32.const 4) (i32.const 4) (i32.const ${PIXELS})))
    (call $on_input_event (i32.const 5) (i32.const 2) (i32.const 0))
    (call $on_present_request (i32.const 4) (i32.const 2) (i32.const 0))
    ${names.map((n, i) => `(i32.store (i32.const ${0x10 + 4 * i}) (call $open_socket (i32.const ${n.ptr}) (i32.const ${n.name.length}) (i32.const ${n.tag})))
    (call $listen (i32.const ${i}))`).join('\n    ')}
    (call $delay (i32.const 2000) (i32.const 3) (i32.const 2) (i32.const 255)))

  ;; Idle display: just keep asking for frames, like the real modules without data.
  (func $on_frame (param $ful i32)
    (call $on_present_request (i32.const 4) (i32.const 2) (i32.const 0)))

  (func $on_input (param $ful i32) (param $type i32) (param $x f32) (param $y f32)
    (i32.store (i32.const ${INPUT}) (local.get $type))
    (f32.store offset=4 (i32.const ${INPUT}) (local.get $x))
    (f32.store offset=8 (i32.const ${INPUT}) (local.get $y))
    (call $record (i32.const 255) (i32.const 4) (i32.const 0) (i32.const 0) (i32.const ${INPUT}) (i32.const 12))
    (call $on_input_event (i32.const 5) (i32.const 2) (i32.const 0)))

  ;; (fulfiller = socket index, kind, peer lo, peer hi, data, len)
  (func $on_receive (param $sock i32) (param $kind i32) (param $lo i32) (param $hi i32) (param $data i32) (param $len i32)
    (if (i32.ne (local.get $kind) (i32.const 3)) (then (local.set $len (i32.const 0))))
    (if (i32.eq (local.get $kind) (i32.const 1)) (then ${print('tap: join')}))
    (if (i32.eq (local.get $kind) (i32.const 2)) (then ${print('tap: leave')}))
    (call $record (local.get $sock) (local.get $kind) (local.get $lo) (local.get $hi) (local.get $data) (local.get $len))
    (call $listen (local.get $sock)))

  ;; Append one record to the capture buffer. Records too big for the buffer
  ;; are truncated to fit; the stored len reflects what was kept.
  (func $record (param $sock i32) (param $kind i32) (param $lo i32) (param $hi i32) (param $data i32) (param $len i32)
    (local $p i32)
    (if (i32.gt_u (local.get $len) (i32.const ${HEAP - CAP - 32})) (then (local.set $len (i32.const ${HEAP - CAP - 32}))))
    (if (i32.gt_u (i32.add (global.get $cap_end) (i32.add (local.get $len) (i32.const 32))) (i32.const ${HEAP}))
      (then (call $flush)))
    (local.set $p (global.get $cap_end))
    (i32.store (local.get $p) (i32.const 0x50545253))
    (i32.store8 offset=4 (local.get $p) (local.get $sock))
    (i32.store8 offset=5 (local.get $p) (local.get $kind))
    (i32.store16 offset=6 (local.get $p) (i32.const 0))
    (i64.store offset=8 (local.get $p) (call $get_timer))
    (i32.store offset=16 (local.get $p) (local.get $lo))
    (i32.store offset=20 (local.get $p) (local.get $hi))
    (i32.store offset=24 (local.get $p) (local.get $len))
    (memory.copy (i32.add (local.get $p) (i32.const 28)) (local.get $data) (local.get $len))
    (global.set $cap_end (i32.add (local.get $p) (i32.add (local.get $len) (i32.const 28))))
    (if (i32.gt_u (global.get $cap_end) (i32.const ${CAP + CAP_LIMIT})) (then (call $flush))))

  (func $on_cancel (param $ful i32)
    ${print('tap: socket cancelled')})

  (func $on_flush_timer (param $ful i32)
    (call $flush)
    (call $delay (i32.const 2000) (i32.const 3) (i32.const 2) (i32.const 255)))

  ;; Write buffered records to tap_NNNNN.bin and reset the buffer.
  (func $flush
    (local $n i32) (local $i i32)
    (if (i32.eq (global.get $cap_end) (i32.const ${CAP})) (then (return)))
    (global.set $file_no (i32.add (global.get $file_no) (i32.const 1)))
    (local.set $n (global.get $file_no))
    (local.set $i (i32.const 8))
    (loop $digits
      (i32.store8 (i32.add (i32.const ${FNAME}) (local.get $i)) (i32.add (i32.const 48) (i32.rem_u (local.get $n) (i32.const 10))))
      (local.set $n (i32.div_u (local.get $n) (i32.const 10)))
      (local.set $i (i32.sub (local.get $i) (i32.const 1)))
      (br_if $digits (i32.ge_u (local.get $i) (i32.const 4))))
    (if (i32.eqz (call $write_file (i32.const ${FNAME}) (i32.const 13)
                   (i32.const ${CAP}) (i32.sub (global.get $cap_end) (i32.const ${CAP}))))
      (then ${print('tap: flush ok')})
      (else ${print('tap: flush FAILED')}))
    (global.set $cap_end (i32.const ${CAP})))
)`;

const wabt = await initWabt();
const mod = wabt.parseWat('tap.wat', wat, { bulk_memory: true });
mod.validate();
await mkdir(dirname(out), { recursive: true });
await writeFile(out, mod.toBinary({}).buffer);
await writeFile(out.replace(/\.wasm$/, '.wat'), wat);
console.log(`wrote ${out} (sockets: ${sockets.map(s => s.name).join(', ')})`);

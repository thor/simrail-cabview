// Instrument a SimRail screen module so it records its own bus traffic while
// working normally: every socket event it receives is appended to a buffer
// that is saved as tap_NNNNN.bin via the module's own write_file import.
// The output uses the same record format as build_tap.mjs, so read_tap.mjs
// decodes it.
//
// Works on your local copy at build time; the result is for local use only.
//
// usage: node tools/instrument.mjs <in.wasm> <out.wasm> [--flush-every N]
import { readFile, writeFile } from 'node:fs/promises';
import initWabt from 'wabt';

const args = process.argv.slice(2);
const fe = args.indexOf('--flush-every');
const FLUSH_EVERY = fe >= 0 ? Number(args.splice(fe, 2)[1]) : 50; // flush after this many records
const [input, output] = args;
if (!input || !output) {
  console.error('usage: node tools/instrument.mjs <in.wasm> <out.wasm> [--flush-every N]');
  process.exit(1);
}

const FEATURES = { bulk_memory: true, sign_extension: true, mutable_globals: true };
const BUF_SIZE = 0x40000;      // capture buffer, allocated with the module's alloc_mem
const FLUSH_AT = 0x30000;      // flush once this many bytes are buffered
const SOCK_SLOTS = 16;         // fulfiller -> socket handle map entries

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
const WRITE_FILE = importIndex('write_file');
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
console.log(`socket_receive=${SOCKET_RECEIVE} write_file=${WRITE_FILE} get_timer=${GET_TIMER} alloc_mem=${ALLOC} callback=${CALLBACK}`);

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
const tap = `
  (global $tap_buf (mut i32) (i32.const 0))
  (global $tap_end (mut i32) (i32.const 0))
  (global $tap_count (mut i32) (i32.const 0))
  (global $tap_file (mut i32) (i32.const 0))
  (global $tap_map (mut i32) (i32.const 0))
  (func $tap_init
    (if (global.get $tap_buf) (then (return)))
    (global.set $tap_buf (call ${ALLOC} (i32.const ${BUF_SIZE + 32 + SOCK_SLOTS * 8})))
    ;; layout: [name "tap_00000.bin" 16 bytes][map ${SOCK_SLOTS} x {ful, sock}][records...]
    (i64.store (global.get $tap_buf) (i64.const 0x3030305f706174))      ;; "tap_000"
    (i64.store offset=7 (global.get $tap_buf) (i64.const 0x6e69622e3030))  ;; "00.bin"
    (global.set $tap_map (i32.add (global.get $tap_buf) (i32.const 16)))
    (memory.fill (global.get $tap_map) (i32.const 0) (i32.const ${SOCK_SLOTS * 8}))
    (global.set $tap_buf (i32.add (global.get $tap_map) (i32.const ${SOCK_SLOTS * 8})))
    (global.set $tap_end (global.get $tap_buf)))
  (func $tap_socket_receive (param $sock i32) (param $fn i32) (param $cancel i32) (param $ful i32)
    (local $slot i32)
    (call $tap_init)
    ;; slot = (ful >> 3) % SLOTS; collisions just overwrite
    (local.set $slot (i32.add (global.get $tap_map)
      (i32.shl (i32.rem_u (i32.shr_u (local.get $ful) (i32.const 3)) (i32.const ${SOCK_SLOTS})) (i32.const 3))))
    (i32.store (local.get $slot) (local.get $ful))
    (i32.store offset=4 (local.get $slot) (local.get $sock))
    (call ${SOCKET_RECEIVE} (local.get $sock) (local.get $fn) (local.get $cancel) (local.get $ful)))
  (func $tap_sock_of (param $ful i32) (result i32)
    (local $slot i32)
    (local.set $slot (i32.add (global.get $tap_map)
      (i32.shl (i32.rem_u (i32.shr_u (local.get $ful) (i32.const 3)) (i32.const ${SOCK_SLOTS})) (i32.const 3))))
    (if (result i32) (i32.eq (i32.load (local.get $slot)) (local.get $ful))
      (then (i32.load offset=4 (local.get $slot)))
      (else (i32.const 0))))
  (func $tap_record (param $ful i32) (param $kind i32) (param $lo i32) (param $hi i32) (param $data i32) (param $len i32)
    (local $p i32)
    (call $tap_init)
    (if (i32.ne (local.get $kind) (i32.const 3)) (then (local.set $len (i32.const 0))))
    (if (i32.gt_u (local.get $len) (i32.const ${BUF_SIZE - 64})) (then (local.set $len (i32.const ${BUF_SIZE - 64}))))
    (if (i32.gt_u (i32.add (i32.sub (global.get $tap_end) (global.get $tap_buf)) (i32.add (local.get $len) (i32.const 28)))
                  (i32.const ${BUF_SIZE}))
      (then (call $tap_flush)))
    (local.set $p (global.get $tap_end))
    (i32.store (local.get $p) (i32.const 0x50545253))
    (i32.store8 offset=4 (local.get $p) (call $tap_sock_of (local.get $ful)))
    (i32.store8 offset=5 (local.get $p) (local.get $kind))
    (i32.store16 offset=6 (local.get $p) (i32.const 0))
    (i64.store offset=8 (local.get $p) (call ${GET_TIMER}))
    (i32.store offset=16 (local.get $p) (local.get $lo))
    (i32.store offset=20 (local.get $p) (local.get $hi))
    (i32.store offset=24 (local.get $p) (local.get $len))
    (memory.copy (i32.add (local.get $p) (i32.const 28)) (local.get $data) (local.get $len))
    (global.set $tap_end (i32.add (local.get $p) (i32.add (local.get $len) (i32.const 28))))
    (global.set $tap_count (i32.add (global.get $tap_count) (i32.const 1)))
    (if (i32.or (i32.ge_u (global.get $tap_count) (i32.const ${FLUSH_EVERY}))
                (i32.gt_u (i32.sub (global.get $tap_end) (global.get $tap_buf)) (i32.const ${FLUSH_AT})))
      (then (call $tap_flush))))
  (func $tap_flush
    (local $n i32) (local $i i32) (local $name i32)
    (if (i32.eq (global.get $tap_end) (global.get $tap_buf)) (then (return)))
    (local.set $name (i32.sub (global.get $tap_buf) (i32.const ${16 + SOCK_SLOTS * 8})))
    (global.set $tap_file (i32.add (global.get $tap_file) (i32.const 1)))
    (local.set $n (global.get $tap_file))
    (local.set $i (i32.const 8))
    (loop $digits
      (i32.store8 (i32.add (local.get $name) (local.get $i)) (i32.add (i32.const 48) (i32.rem_u (local.get $n) (i32.const 10))))
      (local.set $n (i32.div_u (local.get $n) (i32.const 10)))
      (local.set $i (i32.sub (local.get $i) (i32.const 1)))
      (br_if $digits (i32.ge_u (local.get $i) (i32.const 4))))
    (drop (call ${WRITE_FILE} (local.get $name) (i32.const 13)
      (global.get $tap_buf) (i32.sub (global.get $tap_end) (global.get $tap_buf))))
    (global.set $tap_end (global.get $tap_buf))
    (global.set $tap_count (i32.const 0)))
`;
text = text.replace(/\)\s*$/, `${tap})\n`);

const out = wabt.parseWat('instrumented.wat', text, FEATURES);
out.validate();
const bin = Buffer.from(out.toBinary({}).buffer);
await WebAssembly.compile(bin);
await writeFile(output, bin);
console.log(`wrote ${output} (${bin.length} bytes, ${callSites} socket_receive call sites rerouted)`);

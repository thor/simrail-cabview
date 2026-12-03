// Make a tracing copy of a screen module: every function whose debug name
// matches the regex calls debug_print(<function index>, 0) on entry. The
// harness logs it as debug_print(<index>, 0), so you can count calls.
//
// usage: node tools/trace.mjs <in.wasm> <out.wasm> "<regex>"
import { readFile, writeFile } from 'node:fs/promises';
import initWabt from 'wabt';

const [input, output, pattern] = process.argv.slice(2);
const FEATURES = { bulk_memory: true, sign_extension: true, mutable_globals: true };
const wabt = await initWabt();
const bytes = await readFile(input);

const named = wabt.readWasm(bytes, { readDebugNames: true, ...FEATURES });
named.generateNames();
named.applyNames();
const re = new RegExp(pattern);
const targets = new Map();
let idx = -1;
for (const line of named.toText({ foldExprs: false, inlineExport: false }).split('\n')) {
  const m = line.match(/^  \((func|import "[^"]+" "[^"]+" \(func) \$(\S+)/);
  if (!m) continue;
  idx++;
  if (m[1] === 'func' && re.test(m[2])) targets.set(idx, m[2]);
}

let text = wabt.readWasm(bytes, { readDebugNames: false, ...FEATURES }).toText({ foldExprs: false, inlineExport: false });
const debugPrint = Number(text.match(/\(import "simrail_base_v1" "debug_print" \(func \(;(\d+);\)/)[1]);
for (const [i, name] of targets) {
  const head = new RegExp(`(\\n  \\(func \\(;${i};\\)[^\\n]*\\n(?:    \\(local [^\\n]*\\n)*)`);
  text = text.replace(head, `$1    i32.const ${i}\n    i32.const 0\n    call ${debugPrint}\n`);
  console.log(`${i}: ${name.slice(0, 100)}`);
}
const out = wabt.parseWat('trace.wat', text, FEATURES);
out.validate();
await writeFile(output, Buffer.from(out.toBinary({}).buffer));
console.log(`wrote ${output} (${targets.size} functions traced)`);

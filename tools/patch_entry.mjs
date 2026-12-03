// Make a probing copy of a screen module: insert a WAT snippet at the entry
// of every function whose debug name matches the regex. In the snippet,
// `$debug_print` names the debug_print import and `$FN` the function index,
// and locals are referenced by index (`local.get 0` is the first param).
// The snippet must leave the stack empty. The harness logs each call as
// debug_print(a, b), so `<expr a> <expr b> call $debug_print` logs two i32s.
//
// usage: node tools/patch_entry.mjs <in.wasm> <out.wasm> "<regex>" "<snippet>" [...more pairs]
// (the first matching pair wins for each function)
// e.g.   ... "draw_image" "local.get 1 i32.load offset=56 i32.const 0 call $debug_print"
import { readFile, writeFile } from 'node:fs/promises';
import initWabt from 'wabt';

const [input, output, ...pairs] = process.argv.slice(2);
if (!pairs.length || pairs.length % 2) {
  console.error('usage: node tools/patch_entry.mjs <in.wasm> <out.wasm> "<regex>" "<snippet>" [...more pairs]');
  process.exit(1);
}
const FEATURES = { bulk_memory: true, sign_extension: true, mutable_globals: true };
const wabt = await initWabt();
const bytes = await readFile(input);

const named = wabt.readWasm(bytes, { readDebugNames: true, ...FEATURES });
named.generateNames();
named.applyNames();
const rules = [];
for (let k = 0; k < pairs.length; k += 2) rules.push([new RegExp(pairs[k]), pairs[k + 1]]);
const targets = new Map();
let idx = -1;
for (const line of named.toText({ foldExprs: false, inlineExport: false }).split('\n')) {
  const m = line.match(/^  \((func|import "[^"]+" "[^"]+" \(func) \$(\S+)/);
  if (!m) continue;
  idx++;
  const rule = m[1] === 'func' && rules.find(([re]) => re.test(m[2]));
  if (rule) targets.set(idx, { name: m[2], snippet: rule[1] });
}

let text = wabt.readWasm(bytes, { readDebugNames: false, ...FEATURES }).toText({ foldExprs: false, inlineExport: false });
const debugPrint = Number(text.match(/\(import "simrail_base_v1" "debug_print" \(func \(;(\d+);\)/)[1]);
for (const [i, { name, snippet }] of targets) {
  const code = snippet.replaceAll('$debug_print', String(debugPrint)).replaceAll('$FN', String(i));
  const head = new RegExp(`(\\n  \\(func \\(;${i};\\)[^\\n]*\\n(?:    \\(local [^\\n]*\\n)*)`);
  text = text.replace(head, `$1    ${code}\n`);
  console.log(`${i}: ${name.slice(0, 100)}`);
}
const out = wabt.parseWat('patch.wat', text, FEATURES);
out.validate();
await writeFile(output, Buffer.from(out.toBinary({}).buffer));
console.log(`wrote ${output} (${targets.size} functions patched)`);

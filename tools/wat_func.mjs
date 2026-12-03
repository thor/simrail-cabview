// Print the WebAssembly text of functions whose name matches a regex.
// Meant for small host-glue functions (callback_*), to learn the ABI.
//
// usage: node tools/wat_func.mjs <module.wasm> "<regex>"
import { readFile } from 'node:fs/promises';
import initWabt from 'wabt';

const [path, pattern] = process.argv.slice(2);
const wabt = await initWabt();
const mod = wabt.readWasm(await readFile(path), { readDebugNames: true });
mod.generateNames();
mod.applyNames();
const text = mod.toText({ foldExprs: false, inlineExport: false });

const re = new RegExp(pattern);
for (const block of text.split(/\n(?=  \(func )/)) {
  const header = block.slice(0, block.indexOf('\n'));
  if (header.startsWith('  (func ') && re.test(header)) console.log(block.split('\n  (')[0].trimEnd(), '\n');
}

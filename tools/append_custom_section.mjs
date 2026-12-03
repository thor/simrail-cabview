// Append a harmless custom section to a wasm module. The result behaves
// identically but has different bytes, to test whether the game checks module
// integrity.
//
// usage: node tools/append_custom_section.mjs <in.wasm> <out.wasm>
import { readFileSync, writeFileSync } from 'node:fs';

const [input, output] = process.argv.slice(2);
const name = Buffer.from('simrail-cabview-test');
const payload = Buffer.from('integrity probe');
const body = Buffer.concat([Buffer.from([name.length]), name, payload]);
const section = Buffer.concat([Buffer.from([0, body.length]), body]);
const out = Buffer.concat([readFileSync(input), section]);
await WebAssembly.compile(out);
writeFileSync(output, out);
console.log(`wrote ${output} (${out.length} bytes, +${section.length})`);

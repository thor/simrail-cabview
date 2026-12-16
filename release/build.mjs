// Builds the Windows release zip into dist/ (docs/release.md):
//   dist/simrail-cabview-<version>-windows-x64.zip   simrail-cabview.exe (window, server and relay; web/ and src/
//                                                    embedded), simrail-hook.exe + simrail_hook.dll (the hook), README.txt
// Build the Rust parts first: cargo build --release in native/runtime-proxy and native/cabview-app.
//
// usage: node release/build.mjs      CABVIEW_DIST=<folder> builds there instead of dist/ (it is emptied first)
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, createWriteStream } from 'node:fs';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { zipFiles } from 'node:zlib';

const root = resolve(import.meta.dirname, '..');
const dist = resolve(process.env.CABVIEW_DIST ?? join(root, 'dist'));
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const bin = join(root, 'native', 'runtime-proxy', 'target', 'release');
const proxy = join(bin, 'libsimrailwasmruntime.dll'), injector = join(bin, 'simrail-hook.exe');
const app = join(root, 'native', 'cabview-app', 'target', 'release', 'simrail-cabview.exe');
for (const f of [proxy, injector, app]) if (!existsSync(f)) throw new Error(`No build at ${f}: cargo build --release in native/runtime-proxy and native/cabview-app`);

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
const readme = join(dist, 'README.txt');
writeFileSync(readme, readFileSync(join(root, 'release', 'README.txt'), 'utf8').replaceAll('{version}', version).replace(/\r?\n/g, '\r\n'));
const zip = join(dist, `simrail-cabview-${version}-windows-x64.zip`);
await pipeline(zipFiles([[app, 'simrail-cabview.exe'], [injector, 'simrail-hook.exe'], [proxy, 'simrail_hook.dll'], [readme, 'README.txt']]), createWriteStream(zip));
console.log(zip);

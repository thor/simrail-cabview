// Builds the Windows release into dist/ (docs/release.md):
//   dist/simrail-cabview.exe                         Node single executable: release/cli.mjs, with
//                                                    server/ src/ web/ package.json in its read-only VFS
//   dist/simrail-cabview-<version>-windows-x64.zip   the exe, simrail-hook.exe + simrail_hook.dll (the hook), README.txt
// Build the proxy first: cargo build --release (in native/runtime-proxy).
//
// usage: node release/build.mjs
import { readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, existsSync, createWriteStream } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { zipFiles } from 'node:zlib';

const root = resolve(import.meta.dirname, '..');
const dist = join(root, 'dist');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const bin = join(root, 'native', 'runtime-proxy', 'target', 'release');
const proxy = join(bin, 'libsimrailwasmruntime.dll'), injector = join(bin, 'simrail-hook.exe');
for (const f of [proxy, injector]) if (!existsSync(f)) throw new Error(`No hook build at ${f}: cargo build --release in native/runtime-proxy`);

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);

const assets = { 'package.json': join(root, 'package.json'), 'hook.mjs': join(root, 'release', 'hook.mjs') };
for (const dir of ['server', 'src', 'web']) {
  for (const f of readdirSync(join(root, dir), { recursive: true, withFileTypes: true })) {
    if (!f.isFile() || f.name.includes('.test.')) continue;
    const full = join(f.parentPath, f.name);
    assets[full.slice(root.length + 1).replaceAll('\\', '/')] = full;
  }
}
const exe = join(dist, 'simrail-cabview.exe');
writeFileSync(join(dist, 'sea-config.json'), JSON.stringify({
  main: join(root, 'release', 'cli.mjs'), output: exe, mainFormat: 'module',
  useVfs: true, disableExperimentalSEAWarning: true, assets,
}, null, 2));
execFileSync(process.execPath, ['--build-sea', join(dist, 'sea-config.json')], { stdio: 'inherit' });

const readme = join(dist, 'README.txt');
writeFileSync(readme, readFileSync(join(root, 'release', 'README.txt'), 'utf8').replaceAll('{version}', version).replace(/\r?\n/g, '\r\n'));
const zip = join(dist, `simrail-cabview-${version}-windows-x64.zip`);
await pipeline(zipFiles([[exe, 'simrail-cabview.exe'], [injector, 'simrail-hook.exe'], [proxy, 'simrail_hook.dll'], [readme, 'README.txt']]), createWriteStream(zip));
console.log(`${zip}  (${Object.keys(assets).length} embedded files)`);

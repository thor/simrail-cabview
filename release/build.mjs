// Builds the Windows release into dist/ (docs/release.md):
//   dist/simrail-cabview-cli.exe                     Node single executable: release/cli.mjs, with
//                                                    server/ src/ web/ package.json in its read-only VFS
//   dist/simrail-cabview-<version>-windows-x64.zip   the window (simrail-cabview.exe), the CLI exe,
//                                                    simrail-hook.exe + simrail_hook.dll (the hook), README.txt
// Build the Rust parts first: cargo build --release in native/runtime-proxy and native/cabview-app.
//
// usage: node release/build.mjs      CABVIEW_DIST=<folder> builds there instead of dist/ (it is emptied first)
import { readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, existsSync, copyFileSync, createWriteStream } from 'node:fs';
import { execFileSync } from 'node:child_process';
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

const assets = { 'package.json': join(root, 'package.json'), 'hook.mjs': join(root, 'release', 'hook.mjs') };
for (const dir of ['server', 'src', 'web']) {
  for (const f of readdirSync(join(root, dir), { recursive: true, withFileTypes: true })) {
    if (!f.isFile() || f.name.includes('.test.')) continue;
    const full = join(f.parentPath, f.name);
    assets[full.slice(root.length + 1).replaceAll('\\', '/')] = full;
  }
}
const exe = join(dist, 'simrail-cabview-cli.exe');
writeFileSync(join(dist, 'sea-config.json'), JSON.stringify({
  main: join(root, 'release', 'cli.mjs'), output: exe, mainFormat: 'module',
  useVfs: true, disableExperimentalSEAWarning: true, assets,
}, null, 2));
execFileSync(process.execPath, ['--build-sea', join(dist, 'sea-config.json')], { stdio: 'inherit' });

copyFileSync(app, join(dist, 'simrail-cabview.exe')); // the window finds the CLI beside it
const readme = join(dist, 'README.txt');
writeFileSync(readme, readFileSync(join(root, 'release', 'README.txt'), 'utf8').replaceAll('{version}', version).replace(/\r?\n/g, '\r\n'));
const zip = join(dist, `simrail-cabview-${version}-windows-x64.zip`);
await pipeline(zipFiles([[app, 'simrail-cabview.exe'], [exe, 'simrail-cabview-cli.exe'], [injector, 'simrail-hook.exe'], [proxy, 'simrail_hook.dll'], [readme, 'README.txt']]), createWriteStream(zip));
console.log(`${zip}  (${Object.keys(assets).length} embedded files)`);

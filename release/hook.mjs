// The hook plugin and where SimRail lives (native/runtime-proxy, docs/bus-hook.md).
// Two ways in, the same DLL:
// - injected (default): simrail-hook.exe loads simrail_hook.dll into the
//   running SimRail.exe; no game file changes (injectLoop);
// - installed: the DLL swapped into Plugins/ as libsimrailwasmruntime.dll, the
//   same steps as tools/swap-runtime.ps1: the original is kept as
//   libsimrailwasmruntime_orig.dll and put back on uninstall.
import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { existsSync, readFileSync, copyFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';

const DLL = 'libsimrailwasmruntime.dll';
const ORIG = 'libsimrailwasmruntime_orig.dll';

export const pluginsDir = game => join(game, 'SimRail_Data', 'Plugins');
export const screensDir = game => join(game, 'SimRail_Data', 'StreamingAssets', 'screens');
export const isGameDir = game => !!game && existsSync(join(pluginsDir(game), DLL));

// Every library "path" in Steam's libraryfolders.vdf (backslashes are escaped there).
export const libraryPaths = vdf => [...vdf.matchAll(/"path"\s+"([^"]+)"/g)].map(m => m[1].replace(/\\\\/g, '\\'));

function steamRoot() {
  for (const [key, value] of [['HKCU\\Software\\Valve\\Steam', 'SteamPath'], ['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath']]) {
    try {
      const out = execFileSync('reg', ['query', key, '/v', value], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      const m = out.match(/REG_SZ\s+(.+?)\s*$/m);
      if (m) return m[1];
    } catch {}
  }
  return null;
}

// <library>\steamapps\common\SimRail in any Steam library, or null.
export function findGame() {
  const root = steamRoot();
  if (!root) return null;
  let libs = [root];
  try { libs = [root, ...libraryPaths(readFileSync(join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8'))]; } catch {}
  return libs.map(l => join(l, 'steamapps', 'common', 'SimRail')).find(isGameDir) ?? null;
}

export function gameRunning() {
  const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq SimRail.exe', '/NH'], { encoding: 'utf8' });
  return /SimRail\.exe/i.test(out);
}

// Only the proxy contains the name of the file it forwards to.
const isProxy = file => readFileSync(file).includes('_orig.dll');

// Any build of the hook is installed as a file (then injecting would hook twice).
export const proxyInstalled = game => isProxy(join(pluginsDir(game), DLL));

// Inject into every SimRail.exe run: wait for the game, inject (as early as
// possible, before a cab loads), wait until it exits, repeat. Never returns;
// an injector error is logged and retried after a pause.
export async function injectLoop(injector, log, { running = gameRunning } = {}) {
  if (!existsSync(injector)) throw new Error(`${injector} is missing. Keep it next to simrail-cabview.exe (it is in the release zip).`);
  for (;;) {
    const code = await new Promise(ok => {
      const p = spawn(injector, ['inject', '--wait'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const out = d => String(d).trim().split(/\r?\n/).filter(Boolean).forEach(l => log(l.replace(/^simrail-hook: /, '')));
      p.stdout.on('data', out); p.stderr.on('data', out);
      p.on('error', e => { log(e.message); ok(1); }).on('exit', ok);
    });
    if (code !== 0) { await sleep(10000); continue; }
    while (running()) await sleep(5000);
    log('SimRail closed; waiting for it to start again.');
  }
}

// The game loads this exact proxy build.
export const hookInstalled = (game, proxy) =>
  existsSync(proxy) && readFileSync(join(pluginsDir(game), DLL)).equals(readFileSync(proxy));

function refuseWhileRunning(running) {
  // The game holds the DLL open (and has loaded it), so never swap under it.
  if (running()) throw new Error('SimRail is running. Close it first, then try again.');
}

export function install(game, proxy, { running = gameRunning } = {}) {
  refuseWhileRunning(running);
  if (!existsSync(proxy)) throw new Error(`${proxy} is missing. Keep it next to simrail-cabview.exe (it is in the release zip).`);
  const target = join(pluginsDir(game), DLL), backup = join(pluginsDir(game), ORIG);
  if (!existsSync(target)) throw new Error(`No ${DLL} in ${pluginsDir(game)}. Is this the SimRail folder?`);
  // After a game update the file is a new original: it replaces any old backup.
  const moved = !isProxy(target);
  if (moved) renameSync(target, backup);
  try { copyFileSync(proxy, target); } catch (e) {
    if (moved) renameSync(backup, target);
    throw e;
  }
}

// false if the original was already in place.
export function uninstall(game, { running = gameRunning } = {}) {
  refuseWhileRunning(running);
  const target = join(pluginsDir(game), DLL), backup = join(pluginsDir(game), ORIG);
  if (!existsSync(target)) throw new Error(`No ${DLL} in ${pluginsDir(game)}. Is this the SimRail folder?`);
  if (!isProxy(target)) return false;
  if (!existsSync(backup)) throw new Error(`The original ${ORIG} is missing. Use Steam's "Verify integrity of game files" on SimRail to restore it.`);
  renameSync(backup, target);
  return true;
}

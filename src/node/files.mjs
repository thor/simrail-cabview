// Node FileSource: reads a module's files from its root directories (first
// match wins) and writes to a scratch directory, never into the game.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';

export const DEFAULT_SCREENS = 'E:\\SteamLibrary\\steamapps\\common\\SimRail\\SimRail_Data\\StreamingAssets\\screens';
export const screensDir = () => process.env.SIMRAIL_SCREENS ?? DEFAULT_SCREENS;

// The game gives each module a file root: cab screens use res/, the ETCS pair (dmi, evc) etcs/.
export const rootsFor = (module, screens = screensDir()) =>
  (/^(dmi|evc)/.test(module) ? ['etcs', 'res'] : ['res', 'etcs']).map(d => join(screens, d));

// Resolve `path` under `root`, or null if it escapes it.
export function inside(root, path) {
  const base = resolve(root), full = resolve(base, path);
  return full.startsWith(base + sep) ? full : null;
}

export class DirFiles {
  // onRead(path, length | undefined) sees every read.
  constructor(roots, { writeDir, onRead = () => {} } = {}) {
    Object.assign(this, { roots, writeDir, onRead });
  }

  read(path) {
    for (const root of this.roots) {
      const full = inside(root, path);
      if (!full) continue;
      try {
        const data = new Uint8Array(readFileSync(full));
        this.onRead(path, data.length);
        return data;
      } catch {}
    }
    this.onRead(path, undefined);
  }

  write(path, bytes) {
    const out = this.writeDir && inside(this.writeDir, path);
    if (!out) return;
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, bytes);
  }
}

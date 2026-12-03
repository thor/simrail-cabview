// Node FileSource: reads a module's files from its root directories (first
// match wins) and writes to a scratch directory, never into the game.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';

export const DEFAULT_SCREENS = 'E:\\SteamLibrary\\steamapps\\common\\SimRail\\SimRail_Data\\StreamingAssets\\screens';
export const screensDir = () => process.env.SIMRAIL_SCREENS ?? DEFAULT_SCREENS;

// The game gives each module a file root: cab screens use res/, the ETCS pair (dmi, evc) etcs/.
export const rootsFor = module => (/^(dmi|evc)/.test(module) ? ['etcs', 'res'] : ['res', 'etcs']).map(d => join(screensDir(), d));

export class DirFiles {
  constructor(roots, { writeDir, onRead = () => {} } = {}) {
    Object.assign(this, { roots, writeDir, onRead });
  }

  read(path) {
    for (const root of this.roots) {
      try {
        const data = new Uint8Array(readFileSync(join(root, path)));
        this.onRead(path, data.length);
        return data;
      } catch {}
    }
    this.onRead(path, undefined);
  }

  write(path, bytes) {
    if (!this.writeDir) return;
    const out = join(this.writeDir, path);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, bytes);
  }
}

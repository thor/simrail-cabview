// Read-only access to the game's screen modules and their files, confined to
// the install's screens/ directory. Nothing is copied or modified.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SCREENS, ROOTS, inside, nodeFileSource } from '../src/node/files.mjs';
import { loadScreen } from '../src/host/screen.mjs';
import { ManualClock } from '../src/host/clock.mjs';

const MODULE_NAME = /^[a-z0-9_]+$/i;

export class GameAssets {
  #manifests = new Map();

  constructor(screens = SCREENS) { this.screens = screens; }

  // Bytes of screens/<name>.wasm, or null.
  async module(name) {
    if (!MODULE_NAME.test(name)) return null;
    const full = inside(this.screens, `${name}.wasm`);
    try { return full && await readFile(full); } catch { return null; }
  }

  // Bytes of a module file from the first root (res/, etcs/) that has it, or null.
  async file(path) {
    for (const r of ROOTS) {
      const full = inside(join(this.screens, r), path);
      if (!full) continue;
      try { return await readFile(full); } catch {}
    }
    return null;
  }

  // Paths a module reads while starting up, found by a dry run in Node, so
  // the browser can preload them (read_file is synchronous there too).
  async manifest(name) {
    if (!this.#manifests.has(name)) {
      this.#manifests.set(name, (async () => {
        const bytes = await this.module(name);
        if (!bytes) return null;
        const paths = new Set();
        const files = nodeFileSource({ screens: this.screens, onRead: (p, data) => data && paths.add(p) });
        let next = 1;
        await loadScreen(bytes, {
          files, clock: new ManualClock(),
          textures: { create: () => next++, destroy() {} },
        });
        return [...paths];
      })());
    }
    return this.#manifests.get(name);
  }
}

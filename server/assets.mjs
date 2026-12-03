// Read-only access to the game's screen modules and their files, confined to
// the install's screens/ directory. Nothing is copied or modified.
import { readFile } from 'node:fs/promises';
import { DEFAULT_SCREENS, rootsFor, inside, DirFiles } from '../src/node/files.mjs';
import { loadScreen } from '../src/host/screen.mjs';
import { ManualClock } from '../src/host/timers.mjs';

const MODULE_NAME = /^[a-z0-9_]+$/i;

export class GameAssets {
  #manifests = new Map();

  constructor(screens = DEFAULT_SCREENS) { this.screens = screens; }

  // Bytes of screens/<name>.wasm, or null.
  async module(name) {
    if (!MODULE_NAME.test(name)) return null;
    const full = inside(this.screens, `${name}.wasm`);
    try { return full && await readFile(full); } catch { return null; }
  }

  // Bytes of a module's file from the first of its roots that has it
  // (res/ for cab screens, etcs/ first for dmi and evc), or null.
  async file(name, path) {
    if (!MODULE_NAME.test(name)) return null;
    for (const root of rootsFor(name, this.screens)) {
      const full = inside(root, path);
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
        const files = new DirFiles(rootsFor(name, this.screens), { onRead: (p, n) => n !== undefined && paths.add(p) });
        let next = 1;
        const screen = await loadScreen(bytes, {
          name, files, clock: new ManualClock(),
          ui: { textures: { create: () => next++, destroy() {} } },
        });
        screen.start();
        return [...paths];
      })());
      // Don't cache a failed dry run.
      this.#manifests.get(name).catch(() => this.#manifests.delete(name));
    }
    return this.#manifests.get(name);
  }
}

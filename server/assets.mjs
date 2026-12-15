// Read-only access to the game's screen modules and their files, confined to
// the install's screens/ directory. Nothing is copied or modified.
import { readFile } from 'node:fs/promises';
import { DEFAULT_SCREENS, rootsFor, inside } from '../src/node/files.mjs';

const MODULE_NAME = /^[a-z0-9_]+$/i;

export class GameAssets {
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
}

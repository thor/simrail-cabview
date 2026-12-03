// Node FileSource over the game's screen asset roots (see src/host/base.mjs).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';

export const SCREENS = process.env.SIMRAIL_SCREENS ??
  'E:\\SteamLibrary\\steamapps\\common\\SimRail\\SimRail_Data\\StreamingAssets\\screens';

// The game sets a file root per module; cab screens use res/, the ETCS pair etcs/.
export const ROOTS = ['res', 'etcs'];

// Resolve `path` under `root`, or null if it escapes it.
export function inside(root, path) {
  const base = resolve(root), full = resolve(base, path);
  return full.startsWith(base + sep) ? full : null;
}

// read() searches the roots; write() goes to outDir (in-game, writes never land).
export function nodeFileSource({ screens = SCREENS, roots = ROOTS, outDir, onRead, onWrite } = {}) {
  return {
    read(path) {
      let data = null;
      for (const r of roots) {
        const full = inside(join(screens, r), path);
        if (!full) continue;
        try { data = new Uint8Array(readFileSync(full)); break; } catch {}
      }
      onRead?.(path, data);
      return data;
    },
    write(path, bytes) {
      const full = outDir && inside(outDir, path);
      if (full) {
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, bytes);
      }
      onWrite?.(path, bytes, full);
    },
  };
}

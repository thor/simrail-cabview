// Read a memtap capture session (captures/<session>/{prologue,ring}_*.bin).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { records } from '../tap.mjs';
import { replayable } from '../host/feed.mjs';

export const captureFiles = dir =>
  readdirSync(dir).filter(f => /^(prologue|ring)_.*\.bin$/.test(f)).sort().map(f => join(dir, f));

// All records of a session, prologue first, as stored.
export function* captureRecords(dir) {
  for (const f of captureFiles(dir)) yield* records(new Uint8Array(readFileSync(f)));
}

// Records in replay order (see replayable): { from } in ms.
export const captureReplay = (dir, options) => replayable(captureRecords(dir), options);

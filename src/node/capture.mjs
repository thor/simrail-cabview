// Read memtap capture sessions: captures/<session>/{prologue,ring}_<block>.bin,
// one block per instrumented module instance.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const FILE = /^(prologue|ring)_(.+)\.bin$/;

// Block addresses of a session, sorted.
export const captureBlocks = dir =>
  [...new Set(readdirSync(dir).map(f => FILE.exec(f)?.[2]).filter(Boolean))].sort();

// The only block, or the one whose address contains `wanted`; throws with the list otherwise.
export function pickBlock(dir, wanted) {
  const blocks = captureBlocks(dir);
  const hits = wanted ? blocks.filter(b => b.includes(wanted)) : blocks;
  if (hits.length === 1) return hits[0];
  throw new Error(`${dir}: ${hits.length ? 'several' : 'no'} capture blocks${wanted ? ` match ${wanted}` : ''}; pick one of: ${blocks.join(', ')}`);
}

// [prologue, ring] of a block (either undefined if missing), for blockRecords().
export const blockStreams = (dir, block) => ['prologue', 'ring'].map(p => {
  try { return new Uint8Array(readFileSync(join(dir, `${p}_${block}.bin`))); } catch { return undefined; }
});

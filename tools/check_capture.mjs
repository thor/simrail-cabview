// Check capture sessions block by block: channels, time span, and whether the
// record order can be trusted (resyncs, timer reversals, duplicates, gaps).
// Run it before reasoning about a block's order or counts (docs/capture.md).
//
// usage: node tools/check_capture.mjs <session dir | captures dir> [--gap ms] [--block addr] [--json]
//   a captures dir (holding session dirs) checks every session in it
//   --gap    report pauses longer than this between records (default 1000 ms)
//   --block  only blocks whose address contains this string
// Exit code 1 if any block isn't clean.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { checkBlock } from '../src/tap_check.mjs';

const argv = process.argv.slice(2);
const option = f => { const i = argv.indexOf(f); return i < 0 ? undefined : argv.splice(i, 2)[1]; };
const flag = f => { const i = argv.indexOf(f); return i < 0 ? false : !!argv.splice(i, 1); };
const gapMs = Number(option('--gap') ?? 1000);
const only = option('--block');
const json = flag('--json');
const [target] = argv;
if (!target) {
  console.error('usage: node tools/check_capture.mjs <session dir | captures dir> [--gap ms] [--block addr] [--json]');
  process.exit(2);
}

const isSession = d => readdirSync(d).some(f => /^(prologue|ring)_.*\.bin$/.test(f));
const sessions = isSession(target) ? [target]
  : readdirSync(target).map(d => join(target, d)).filter(d => statSync(d).isDirectory()).sort();

const results = [];
for (const dir of sessions) {
  const files = readdirSync(dir).filter(f => /^(prologue|ring)_.*\.bin$/.test(f));
  const blocks = [...new Set(files.map(f => f.replace(/^(prologue|ring)_/, '').replace(/\.bin$/, '')))].filter(b => !only || b.includes(only)).sort();
  if (!blocks.length) { results.push({ session: basename(dir), empty: true }); continue; }
  for (const block of blocks) {
    const read = f => (existsSync(join(dir, f)) ? new Uint8Array(readFileSync(join(dir, f))) : undefined);
    results.push({ session: basename(dir), block, ...checkBlock({ prologue: read(`prologue_${block}.bin`), ring: read(`ring_${block}.bin`) }, { gapMs }) });
  }
}

if (json) console.log(JSON.stringify(results, (k, v) => (typeof v === 'bigint' ? Number(v) : v), 1));
else {
  for (const r of results) {
    if (r.empty) { console.log(`${r.session}  (no blocks)`); continue; }
    const ch = Object.entries(r.channels).map(([s, c]) => `${s}:${c}`).join(', ') || 'no open records';
    console.log(`${r.session} ${r.block}  ${r.clean ? 'clean' : 'NOT CLEAN'}`);
    console.log(`  channels   ${ch}`);
    console.log(`  span       ${r.span?.[0]}..${r.span?.[1]} ms; records prologue ${r.records.prologue}, ring ${r.records.ring}, merged ${r.records.merged}`);
    console.log(`  resyncs ${r.resyncs.count} (${r.resyncs.bytes} B)  reversals ${r.reversals.length}  ring duplicates ${r.duplicates.ring} (module repeats in prologue ${r.duplicates.prologue})  gaps>${gapMs}ms ${r.gaps.length} (largest ${r.largestGap} ms)`);
    if (r.records.blockRecordsMissing) console.log(`  blockRecords() misses ${r.records.blockRecordsMissing} of these records (sparse prologue tail)`);
    if (r.reversals.length) console.log(`  first reversals ${r.reversals.slice(0, 3).map(([a, b]) => `${a}->${b}`).join(', ')}`);
    if (r.gaps.length) console.log(`  first gaps ${r.gaps.slice(0, 3).map(([a, b]) => `${a}..${b}`).join(', ')}`);
  }
}
process.exit(results.every(r => r.empty || r.clean) ? 0 : 1);

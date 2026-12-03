// Mirror a captured screen: replay one capture block's received traffic into
// a fresh copy of the module on the recorded timeline, with frames every
// FRAME_MS, and render PNGs. For the ETCS DMI this shows what the in-game DMI
// showed (all of its state comes from the EVC), without an EVC of our own.
//
// usage: node src/mirror.mjs <session dir> [module.wasm]
// env:  BLOCK=<addr>                  capture block (required if the session has several)
//       AT=<t>,<t>,...                recorded times (ms, as decode_text.mjs prints them) to render
//       EVERY_MS=<ms>                 also render every <ms> of recorded time
//       FROM=<t>, TO=<t>              recorded time range to run (default: all)
//       OUT (build/mirror), PNG_SCALE (1), FRAME_MS (50), VERBOSE=1
// The module defaults to dmi.wasm from the game's screens directory.
import { readFile } from 'node:fs/promises';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { loadScreen } from './host/screen.mjs';
import { ManualClock } from './host/timers.mjs';
import { Bus } from './host/bus.mjs';
import { TextureStore, LastFrame } from './host/ui_abi.mjs';
import { TimedReplay } from './replay.mjs';
import { step } from './host/loop.mjs';
import { DirFiles, rootsFor, screensDir } from './node/files.mjs';
import { writeFramePng } from './node/png_out.mjs';

const [dir, wasm = join(screensDir(), 'dmi.wasm')] = process.argv.slice(2);
if (!dir) {
  console.error('usage: node src/mirror.mjs <session dir> [module.wasm]');
  process.exit(1);
}
const env = process.env;
const OUT = env.OUT ?? 'build/mirror';
const FRAME_MS = Number(env.FRAME_MS ?? 50);
mkdirSync(OUT, { recursive: true });

const files = readdirSync(dir).filter(f => /^(prologue|ring)_.*\.bin$/.test(f));
const blocks = [...new Set(files.map(f => f.replace(/^(prologue|ring)_|\.bin$/g, '')))];
const block = env.BLOCK ? blocks.find(b => b.includes(env.BLOCK)) : blocks.length === 1 ? blocks[0] : undefined;
if (!block) {
  console.error(`pick a block with BLOCK=<addr>: ${blocks.join(', ')}`);
  process.exit(1);
}
const streams = ['prologue', 'ring'].map(p => `${dir}/${p}_${block}.bin`)
  .filter(f => files.includes(basename(f))).map(f => readFileSync(f));
const replay = new TimedReplay(streams);

const name = basename(wasm).replace(/\..*$/, '');
const clock = new ManualClock();
const textures = new TextureStore();
const frames = new LastFrame();
const screen = await loadScreen(await readFile(wasm), {
  name, clock, bus: new Bus(), ui: { textures, presenter: frames },
  files: new DirFiles(rootsFor(name)),
  log: text => env.VERBOSE && console.log(`[${name} ${clock.now()}] ${text.trimEnd()}`),
});
screen.guest.start();

// Recorded time t runs at clock time t - start (the clock starts at 0 here).
const from = Number(env.FROM ?? replay.start), to = Number(env.TO ?? replay.end);
const at = (env.AT ?? '').split(',').filter(Boolean).map(Number).sort((a, b) => a - b);
const every = Number(env.EVERY_MS ?? 0);
let nextEvery = from;
const recorded = () => replay.start + clock.now();
// Skip straight to FROM (the module still gets every record before it).
const png = t => {
  if (!frames.draw) return;
  const file = join(OUT, `${name}-${t}.png`);
  writeFramePng(file, frames.draw, textures, Number(env.PNG_SCALE ?? 1));
  console.log(`wrote ${file}`);
};
while (recorded() < to) {
  step(clock, [screen], recorded() < from - 1000 ? 1000 : FRAME_MS, {
    beforeFrame: () => replay.deliverUntil(recorded(), screen.base),
  });
  while (at.length && at[0] <= recorded()) png(at.shift());
  if (every && recorded() >= nextEvery && recorded() >= from) { png(recorded()); nextEvery += every; }
}
console.log(`mirrored ${replay.next} of ${replay.records.length} records of block ${block}, recorded ${from}..${recorded()} ms; ${frames.count} frames`);

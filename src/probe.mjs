// Load one SimRail screen module, log every host call, and drive it: frames on
// a manual clock (delay timers fire as time advances), simulated or replayed
// bus traffic, PNG output.
//
// usage: node src/probe.mjs <module.wasm>
// env:  FRAMES (5), FRAME_MS (50)     frames to run after init / replay, clock step per frame
//       PNG=<file>, PNG_SCALE (0.5)   render the last frame; PNG_EVERY=n also writes <file>-<frame>.png
//       DUMP_TEXTURES=1, UVSTATS=1    texture PNGs, vertex uv/alpha statistics
//       SIMULATE=1                    fake join + message on every socket and one input event
//       REPLAY=<session dir>          REPLAY_N (200), REPLAY_EVERY (10), REPLAY_FROM (ms), REPLAY_BLOCK (addr)
//       RING=1                        save instrumented ring buffers (tools/instrument.mjs) to OUT_DIR
//       OUT_DIR (build/files)         write_file and RING output
//       RAW_DEBUG=1                   debug_print carries two ints (tools/patch_entry.mjs)
//       QUIET=1                       don't log host calls
import { readFile } from 'node:fs/promises';
import { writeFileSync, mkdirSync } from 'node:fs';
import { basename } from 'node:path';
import { loadScreen } from './host/screen.mjs';
import { ManualClock } from './host/timers.mjs';
import { Bus } from './host/bus.mjs';
import { TextureStore, LastFrame } from './host/ui_abi.mjs';
import { Feed, replay, receivedRecords } from './host/feed.mjs';
import { blockRecords } from './tap.mjs';
import { pickBlock, blockStreams } from './node/capture.mjs';
import { readRings } from './ring.mjs';
import { step } from './host/loop.mjs';
import { DirFiles, rootsFor } from './node/files.mjs';
import { writeFramePng, writeTexturePngs } from './node/png_out.mjs';

const path = process.argv[2];
if (!path) {
  console.error('usage: node src/probe.mjs <module.wasm>');
  process.exit(1);
}
const env = process.env;
const OUT_DIR = env.OUT_DIR ?? 'build/files';
const moduleName = basename(path).replace(/\..*$/, '');

// Imports whose first two args look like (ptr, len) of a string.
const STRING_ARGS = new Set(['debug_print', 'read_file', 'write_file', 'open_socket']);
let guest;
const trace = (ns, name, args) => {
  if (env.QUIET) return;
  let note = '';
  if (STRING_ARGS.has(name) && !(name === 'debug_print' && env.RAW_DEBUG)) {
    try { note = ` "${guest.str(args[0], args[1])}"`; } catch { note = ' <bad string>'; }
  }
  console.log(`  ${ns}.${name}(${args.join(', ')})${note}`);
};

const textures = new TextureStore();
const uvStats = draw => {
  // Histogram of vertex v coordinates (tenths of the atlas height), plus vertex alpha.
  const bins = Array(10).fill(0), alpha = new Map();
  let neg = 0;
  for (const l of draw.lists) {
    const v = new DataView(l.vtx);
    for (let o = 0; o < l.vtx.byteLength; o += 20) {
      if (v.getFloat32(o + 8, true) < 0 || v.getFloat32(o + 12, true) < 0) neg++;
      bins[Math.min(9, Math.max(0, Math.floor(Math.abs(v.getFloat32(o + 12, true)) * 10)))]++;
      const a = v.getUint32(o + 16, true) >>> 24;
      alpha.set(a, (alpha.get(a) ?? 0) + 1);
    }
  }
  console.log(`    v histogram: ${bins.join(' ')}; negative uv: ${neg}; alpha: ${[...alpha].map(([a, n]) => `${a}x${n}`).join(' ')}`);
};
const frames = new LastFrame(draw => {
  if (env.QUIET) return;
  const cmds = draw.lists.reduce((n, l) => n + l.cmds.length, 0);
  console.log(`    draw data: ${draw.displaySize.join('x')}, ${draw.lists.length} lists, ${cmds} cmds, ${draw.totalVtx} vtx, textures ${[...new Set(draw.lists.flatMap(l => l.cmds.map(c => c.texture)))].join(',')}`);
  if (env.UVSTATS) uvStats(draw);
});

const clock = new ManualClock();
const bus = new Bus();
const files = new DirFiles(rootsFor(moduleName), {
  writeDir: OUT_DIR,
  onRead: (p, n) => env.QUIET || console.log(n === undefined ? '    missing' : `    ${n} bytes`),
});
const screen = await loadScreen(await readFile(path), {
  name: moduleName, files, clock, bus, trace,
  ui: { textures, presenter: frames },
  log: env.RAW_DEBUG ? () => {} : text => env.QUIET && console.log(`[${moduleName}] ${text}`),
});
guest = screen.guest;
const { base, ui } = screen;
const ex = guest.exports;
console.log('exports:', Object.entries(ex).map(([k, v]) => typeof v === 'function' ? `${k}/${v.length}` : k).join(', '));
console.log(`memory: ${ex.memory.buffer.byteLength} bytes`);
console.log('init()');
console.log('  ->', screen.start());

let frameNo = 0;
const pngFrame = () => {
  if (!env.PNG || !frames.draw) return;
  const file = env.PNG.replace(/\.png$/, `-${String(frameNo).padStart(4, '0')}.png`);
  writeFramePng(file, frames.draw, textures, Number(env.PNG_SCALE ?? 0.5));
  console.log(`wrote ${file}`);
};
// One host frame: advance the clock (firing due delay timers), deliver queued
// bus traffic, then ask for a frame.
const tick = (ms = Number(env.FRAME_MS ?? 50)) => {
  if (step(clock, [screen], ms) && env.QUIET === undefined) console.log(`frame ${frameNo} at ${clock.now()} ms`);
  frameNo++;
  if (env.PNG_EVERY && frameNo % Number(env.PNG_EVERY) === 0) pngFrame();
};

// Deliver a fake join + message to every socket, and one input event.
if (env.SIMULATE) {
  for (const handle of base.sockets.keys()) {
    console.log(`deliver join + message to socket ${handle}`);
    base.inject(handle, { kind: 1, tag: 0x5352435f, index: 7 });
    base.inject(handle, { kind: 3, tag: 0x5352435f, index: 7, data: new TextEncoder().encode(`hello socket ${handle}`) });
  }
  base.pump();
  if (ui?.input(1, 0.5, 0.25)) console.log('input event (1, 0.5, 0.25)');
}

// Replay a memtap capture session: its joins and first REPLAY_N messages in
// order, with a frame after every REPLAY_EVERY. REPLAY_FROM=<ms> skips
// snapshots recorded before then (the schema is always delivered).
if (env.REPLAY) {
  const dir = env.REPLAY;
  // REPLAY_BLOCK=<addr> picks one module's block when a session has several.
  const streams = blockStreams(dir, pickBlock(dir, env.REPLAY_BLOCK));
  const sent = replay(receivedRecords(blockRecords(streams), { from: Math.floor(Number(env.REPLAY_FROM ?? 0)) }), {
    feed: new Feed(base), clock, frame: () => ui?.frame(),
    limit: Number(env.REPLAY_N ?? 200), every: Number(env.REPLAY_EVERY ?? 10),
  });
  console.log(`replayed ${sent} messages from ${dir}`);
}

for (let f = 0; f < Number(env.FRAMES ?? 5); f++) tick();

if (env.PNG && frames.draw) {
  writeFramePng(env.PNG, frames.draw, textures, Number(env.PNG_SCALE ?? 0.5));
  console.log(`wrote ${env.PNG} (${frames.count} frames presented, clock ${clock.now()} ms)`);
  if (env.DUMP_TEXTURES) for (const f of writeTexturePngs(env.PNG, textures)) console.log(`wrote ${f}`);
}

// Find instrumented ring blocks (see tools/instrument.mjs) and save their
// records in tap format, the same way tools/memtap.ps1 reads the game process.
if (env.RING) {
  for (const r of readRings(guest.buffer)) {
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(`${OUT_DIR}/ring_${r.address}.bin`, r.ring);
    writeFileSync(`${OUT_DIR}/prologue_${r.address}.bin`, r.prologue);
    console.log(`ring at ${r.address}: records=${r.records} ring=${r.ring.length} prologue=${r.prologue.length} -> ${OUT_DIR}`);
  }
}

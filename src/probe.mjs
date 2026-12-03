// Load a SimRail screen module on the host core (src/host/), log every host
// call, and optionally simulate, replay a capture and render PNGs.
//
// usage: node src/probe.mjs <module.wasm>
// env: SIMULATE, REPLAY/REPLAY_N/REPLAY_EVERY/REPLAY_FROM, PNG/PNG_SCALE,
//      DUMP_TEXTURES, UVSTATS, RING, OUT_DIR, FRAMES, SEND_EMPTY, RAW_DEBUG,
//      TIMER_SCALE, SIMRAIL_SCREENS (see README).
import { readFile } from 'node:fs/promises';
import { writeFileSync, mkdirSync } from 'node:fs';
import { loadScreen } from './host/screen.mjs';
import { MemoryTextureStore } from './host/textures.mjs';
import { ManualClock, WallClock } from './host/clock.mjs';
import { FeedPlayer } from './host/feed.mjs';
import { nodeFileSource } from './node/files.mjs';
import { captureReplay } from './node/capture.mjs';
import { render } from './raster.mjs';
import { encodePng } from './png.mjs';

const path = process.argv[2];
if (!path) {
  console.error('usage: node src/probe.mjs <module.wasm>');
  process.exit(1);
}

const OUT_DIR = process.env.OUT_DIR ?? 'build/files';
// Imports whose first two args look like (ptr, len) of a string.
const STRING_ARGS = new Set(['debug_print', 'read_file', 'write_file', 'open_socket']);

let screen;
// During a replay the clock follows the recorded timer (milliseconds).
const wall = new WallClock(0n, Number(process.env.TIMER_SCALE ?? 1e3) / 1e3);
const replayClock = new ManualClock();
let replaying = false;
const clock = { now: () => (replaying ? replayClock : wall).now() };

const textures = new MemoryTextureStore();
let lastDraw;

const onCall = (ns, name, args) => {
  let note = '';
  // RAW_DEBUG=1: debug_print carries two ints from tools/patch_entry.mjs probes.
  if (STRING_ARGS.has(name) && !(name === 'debug_print' && process.env.RAW_DEBUG)) {
    try { note = ` "${screen?.guest.string(args[0], args[1]) ?? ''}"`; } catch { note = ' <bad string>'; }
  }
  console.log(`  ${ns}.${name}(${args.join(', ')})${note}`);
};

const onPresent = draw => {
  lastDraw = draw;
  const cmds = draw.lists.reduce((n, l) => n + l.cmds.length, 0);
  console.log(`    draw data: ${draw.displaySize.join('x')}, ${draw.lists.length} lists, ${cmds} cmds, ${draw.totalVtx} vtx, textures ${[...new Set(draw.lists.flatMap(l => l.cmds.map(c => c.texture)))].join(',')}`);
  if (process.env.UVSTATS) {
    // Histogram of vertex v coordinates (tenths of the atlas height), plus vertex alpha.
    const bins = Array(10).fill(0), alpha = new Map();
    let neg = 0;
    for (const l of draw.lists) {
      const v = new DataView(l.vtx);
      for (let o = 0; o < l.vtx.byteLength; o += 20) {
        if (v.getFloat32(o + 8, true) < 0 || v.getFloat32(o + 12, true) < 0) neg++;
        bins[Math.min(9, Math.max(0, Math.floor(v.getFloat32(o + 12, true) * 10)))]++;
        const a = v.getUint32(o + 16, true) >>> 24;
        alpha.set(a, (alpha.get(a) ?? 0) + 1);
      }
    }
    console.log(`    v histogram: ${bins.join(' ')}; negative uv: ${neg}; alpha: ${[...alpha].map(([a, n]) => `${a}x${n}`).join(' ')}`);
  }
};

const files = nodeFileSource({
  outDir: OUT_DIR,
  onRead: (p, data) => console.log(data ? `    ${data.length} bytes` : '    missing'),
  onWrite: (p, bytes, full) => console.log(`    wrote ${bytes.length} bytes to ${full}`),
});

const module = await WebAssembly.compile(await readFile(path));
const ex0 = WebAssembly.Module.exports(module);
console.log('exports:', ex0.map(e => e.name).join(', '));
console.log('_initialize(), init()');
screen = await loadScreen(module, { files, clock, textures, onPresent, onCall, autostart: false });
screen.initResult = screen.start();
console.log('  ->', screen.initResult);
const { guest, sockets, ui } = screen;
console.log(`memory: ${guest.memory.buffer.byteLength} bytes; sockets: ${sockets.list().map(s => `${s.handle}=${s.name}/${s.tag}`).join(' ')}; ui: ${ui ? 'yes' : 'no'}`);

// Deliver a fake join + message to every socket the module listens on,
// then fire pending delay timers.
if (process.env.SIMULATE) {
  for (const s of sockets.list()) {
    console.log(`deliver join + message to socket ${s.handle}`);
    sockets.deliver(s.handle, 1, 7n);
    sockets.deliver(s.handle, 3, 7n, new TextEncoder().encode(`hello socket ${s.handle}`));
  }
  if (ui?.inputEvent.pending) {
    console.log('input event (1, 0.5, 0.25)');
    ui.input(1, 0.5, 0.25);
  }
  console.log(`fire ${screen.timers.fireDue(null)} delay timers`);
}

// Replay a memtap capture session into the module: the join, then the first
// REPLAY_N received messages in order, with a frame after every REPLAY_EVERY.
// REPLAY_FROM=<ms> skips snapshots recorded before then (other messages,
// like the schema, are always delivered).
if (process.env.REPLAY) {
  const dir = process.env.REPLAY;
  const n = Number(process.env.REPLAY_N ?? 200), every = Number(process.env.REPLAY_EVERY ?? 10);
  const player = new FeedPlayer(sockets, { onTimer: t => replayClock.set(t) });
  replaying = true;
  let sent = 0;
  for (const r of captureReplay(dir, { from: BigInt(process.env.REPLAY_FROM ?? 0) })) {
    if (r.kind !== 1 && r.kind !== 3) continue;
    if (!player.push(r)) continue;
    if (r.kind === 3 && ++sent % every === 0) ui?.requestFrame();
    if (sent >= n) break;
  }
  console.log(`replayed ${sent} messages from ${dir}`);
  if (process.env.PNG && lastDraw) {
    const img = render(lastDraw, textures, Number(process.env.PNG_SCALE ?? 0.5));
    writeFileSync(process.env.PNG, encodePng(img.width, img.height, img.pixels));
    console.log(`wrote ${process.env.PNG} (${img.width}x${img.height})`);
    if (process.env.DUMP_TEXTURES) {
      for (const [id, t] of textures) {
        const file = process.env.PNG.replace(/\.png$/, `.tex${id}.png`);
        writeFileSync(file, encodePng(t.w, t.h, t.pixels));
        console.log(`wrote ${file} (${t.w}x${t.h})`);
      }
    }
  }
}

// Find instrumented ring blocks (see tools/instrument.mjs) and save their
// records in tap format, the same way tools/memtap.ps1 reads the game process.
if (process.env.RING) {
  const m = guest.bytes();
  const marker = new TextEncoder().encode('SIMRAIL-CABVIEW1');
  for (let i = m.indexOf(marker[0]); i >= 0; i = m.indexOf(marker[0], i + 1)) {
    if (!marker.every((b, k) => m[i + k] === b)) continue;
    const dv = new DataView(m.buffer, i);
    const size = dv.getUint32(16, true), count = dv.getUint32(20, true), pos = Number(dv.getBigUint64(24, true));
    const proSize = dv.getUint32(32, true), proUsed = dv.getUint32(36, true);
    const ring = m.subarray(i + 192 + proSize, i + 192 + proSize + size);
    const start = Math.max(0, pos - size);
    const bytes = new Uint8Array(pos - start);
    for (let k = 0; k < bytes.length; k++) bytes[k] = ring[(start + k) % size];
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(`${OUT_DIR}/ring_${i}.bin`, bytes);
    writeFileSync(`${OUT_DIR}/prologue_${i}.bin`, m.slice(i + 192, i + 192 + proUsed));
    console.log(`ring at ${i}: size=${size} records=${count} pos=${pos} prologue=${proUsed} -> ${OUT_DIR}`);
  }
}

// Fire the registered present-request callback a few times, like the host would per frame.
if (ui?.presentRequest.pending) {
  const p = ui.presentRequest;
  console.log(`callbacks: present=table[${p.fn}] cancel=table[${p.cancel}]`);
  for (const s of sockets.list()) {
    const r = s.receive;
    console.log(`receive cb for socket ${s.handle} (${s.name}): table[${r.fn}], cancel table[${r.cancel}], pending=${r.pending}`);
  }
  if (process.env.SEND_EMPTY) {
    const s = sockets.list()[0];
    console.log(`deliver empty message to socket ${s.handle}`);
    try { sockets.deliver(s.handle, 3, 0n); } catch (e) { console.log('  threw:', e.message); }
  }
  for (let f = 0; f < Number(process.env.FRAMES ?? 5); f++) {
    console.log(`frame ${f}: table[${ui.presentRequest.fn}](${ui.presentRequest.fulfiller})`);
    await new Promise(res => setTimeout(res, 20));
    ui.requestFrame();
  }
}

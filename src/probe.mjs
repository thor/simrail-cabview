// Load a SimRail screen module with logging stubs for every host import,
// run its startup exports, and report what it asks the host for.
//
// usage: node src/probe.mjs <module.wasm>
import { readFile } from 'node:fs/promises';
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { readDrawData } from './imgui_draw.mjs';
import { render } from './raster.mjs';
import { encodePng } from './png.mjs';

const path = process.argv[2];
if (!path) {
  console.error('usage: node src/probe.mjs <module.wasm>');
  process.exit(1);
}

const module = await WebAssembly.compile(await readFile(path));
let instance;
const mem = () => new Uint8Array(instance.exports.memory.buffer);
const str = (ptr, len) => new TextDecoder().decode(mem().subarray(ptr, ptr + len));

// Imports whose first two args look like (ptr, len) of a string.
const STRING_ARGS = new Set(['debug_print', 'read_file', 'write_file', 'open_socket']);

const calls = [];
const imports = {};
for (const { module: ns, name, kind } of WebAssembly.Module.imports(module)) {
  if (kind !== 'function') throw new Error(`unexpected import kind ${kind} for ${ns}.${name}`);
  imports[ns] ??= {};
  imports[ns][name] = (...args) => {
    let note = '';
    // RAW_DEBUG=1: debug_print carries two ints from tools/patch_entry.mjs probes.
    if (STRING_ARGS.has(name) && !(name === 'debug_print' && process.env.RAW_DEBUG)) {
      try { note = ` "${str(args[0], args[1])}"`; } catch { note = ' <bad string>'; }
    }
    console.log(`  ${ns}.${name}(${args.join(', ')})${note}`);
    calls.push({ name, args });
    return OVERRIDES[name] ? OVERRIDES[name](...args) : 0;
  };
}

const SCREENS = process.env.SIMRAIL_SCREENS ?? 'E:\\SteamLibrary\\steamapps\\common\\SimRail\\SimRail_Data\\StreamingAssets\\screens';
// The game sets a file root per module; cab screens use res/, the ETCS pair uses etcs/.
const ROOTS = ['res', 'etcs'].map(d => `${SCREENS}\\${d}`);
const findFile = p => { for (const r of ROOTS) { try { return readFileSync(`${r}\\${p}`); } catch {} } };
const OUT_DIR = process.env.OUT_DIR ?? 'build/files';
let nextSocket = 1;
let nextTexture = 1;
const textures = new Map();
let lastDraw;
const dump = (ptr, n = 16) => [...mem().subarray(ptr, ptr + n)].map(b => b.toString(16).padStart(2, '0')).join(' ');

// Experimental host behaviour, refined as we learn the ABI.
const TIMER_SCALE = Number(process.env.TIMER_SCALE ?? 1e3); // timer units per second (ms, per captures)
let replayTime;
const t0 = performance.now();
const OVERRIDES = {
  // During a replay the clock follows the recorded timer (milliseconds).
  get_timer: () => replayTime ?? BigInt(Math.round((performance.now() - t0) / 1000 * TIMER_SCALE)),
  open_socket: () => nextSocket++,
  texture_create: (w, h, ptr) => {
    const id = nextTexture++;
    textures.set(id, { w, h, pixels: mem().slice(ptr, ptr + w * h * 4) });
    return id;
  },
  texture_destroy: id => { textures.delete(id); },
  present: ptr => {
    lastDraw = readDrawData(instance.exports.memory.buffer, ptr);
    const cmds = lastDraw.lists.reduce((n, l) => n + l.cmds.length, 0);
    console.log(`    draw data: ${lastDraw.displaySize.join('x')}, ${lastDraw.lists.length} lists, ${cmds} cmds, ${lastDraw.totalVtx} vtx, textures ${[...new Set(lastDraw.lists.flatMap(l => l.cmds.map(c => c.texture)))].join(',')}`);
    if (process.env.UVSTATS) {
      // Histogram of vertex v coordinates (tenths of the atlas height), plus vertex alpha.
      const bins = Array(10).fill(0), alpha = new Map();
      let neg = 0;
      for (const l of lastDraw.lists) {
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
  },
  // Returns a host-allocated (alloc_mem) copy of the file, or 0 if missing,
  // and writes the length at out. The guest copies the data and frees it.
  read_file: (ptr, len, out) => {
    const data = findFile(str(ptr, len));
    if (!data) { console.log('    missing'); return 0; }
    const buf = instance.exports.alloc_mem(data.length);
    mem().set(data, buf);
    new DataView(instance.exports.memory.buffer).setUint32(out, data.length, true);
    console.log(`    ${data.length} bytes at ${buf}`);
    return buf;
  },
  write_file: (ptr, len, data, size) => {
    const out = `${OUT_DIR}/${str(ptr, len)}`;
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(out, mem().slice(data, data + size));
    console.log(`    wrote ${size} bytes to ${out}`);
    return 0;
  },
};

instance = await WebAssembly.instantiate(module, imports);
const ex = instance.exports;
console.log('exports:', Object.entries(ex).map(([k, v]) => typeof v === 'function' ? `${k}/${v.length}` : k).join(', '));
console.log(`memory: ${ex.memory.buffer.byteLength} bytes`);

console.log('_initialize()');
ex._initialize?.();
console.log(`init(${'0, '.repeat(ex.init.length).slice(0, -2)})`);
console.log('  ->', ex.init(...Array(ex.init.length).fill(0)));

const table = ex.__indirect_function_table;

// Deliver a fake join + message to every socket the module listens on,
// then fire pending delay timers. Messages are host-allocated and freed after.
if (process.env.SIMULATE) {
  const deliver = (sock, kind, payload = new Uint8Array()) => {
    const r = calls.findLast(c => c.name === 'socket_receive' && c.args[0] === sock);
    const buf = ex.alloc_mem(Math.max(payload.length, 1));
    mem().set(payload, buf);
    console.log(`deliver kind=${kind} len=${payload.length} to socket ${sock}`);
    table.get(r.args[1])(r.args[3], kind, 7, 0, buf, payload.length);
    ex.free_mem(buf);
  };
  const socks = [...new Set(calls.filter(c => c.name === 'socket_receive').map(c => c.args[0]))];
  for (const s of socks) {
    deliver(s, 1);
    deliver(s, 3, new TextEncoder().encode(`hello socket ${s}`));
  }
  const input = calls.findLast(c => c.name === 'on_input_event');
  if (input) {
    console.log(`input event: table[${input.args[0]}](${input.args[2]}, 1, 0.5, 0.25)`);
    table.get(input.args[0])(input.args[2], 1, 0.5, 0.25);
  }
  for (const d of calls.filter(c => c.name === 'delay')) {
    console.log(`fire delay(${d.args[0]}): table[${d.args[1]}](${d.args[3]})`);
    table.get(d.args[1])(d.args[3]);
  }
}

// Replay a memtap capture session into the module: the join, then the first
// REPLAY_N received messages in order, with a frame after every REPLAY_EVERY.
// REPLAY_FROM=<ms> skips snapshots recorded before then (other messages,
// like the schema, are always delivered).
if (process.env.REPLAY) {
  const { records } = await import('./tapfile.mjs');
  const dir = process.env.REPLAY;
  const files = readdirSync(dir).filter(f => /^(prologue|ring)_.*\.bin$/.test(f)).sort();
  const n = Number(process.env.REPLAY_N ?? 200), every = Number(process.env.REPLAY_EVERY ?? 10);
  const from = BigInt(process.env.REPLAY_FROM ?? 0);
  let sent = 0, lastTimer = -1n;
  const frame = () => {
    const r = calls.findLast(c => c.name === 'on_present_request');
    if (r) table.get(r.args[0])(r.args[2]);
  };
  outer: for (const f of files) {
    for (const r of records(readFileSync(`${dir}/${f}`))) {
      if (r.timer < lastTimer || ![1, 3].includes(r.kind)) continue;
      lastTimer = r.timer;
      if (r.timer < from && r.kind === 3 && r.data.readUInt32LE(0) === 2) continue;
      replayTime = r.timer;
      const reg = calls.findLast(c => c.name === 'socket_receive' && c.args[0] === r.sock);
      if (!reg) continue;
      const buf = ex.alloc_mem(Math.max(r.data.length, 1));
      mem().set(r.data, buf);
      table.get(reg.args[1])(reg.args[3], r.kind, Number(r.peer & 0xffffffffn), Number(r.peer >> 32n), buf, r.data.length);
      ex.free_mem(buf);
      if (r.kind === 3 && ++sent % every === 0) frame();
      if (sent >= n) break outer;
    }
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
  const m = mem();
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

// Fire the registered present-request callback once, like the host would per frame.
const reg = calls.find(c => c.name === 'on_present_request');
if (reg) {
  const [cb, aux, ud] = reg.args;
  console.log(`callbacks: present=${cb}/${table.get(cb).length} aux=${aux}/${table.get(aux).length}`);
  for (const rx of calls.filter(c => c.name === 'socket_receive')) {
    const [sock, fn, cancel, ful] = rx.args;
    console.log(`receive cb for socket ${sock}: table[${fn}]/${table.get(fn).length}, cancel table[${cancel}]/${table.get(cancel).length}`);
  }
  if (process.env.SEND_EMPTY) {
    const [, fn, , ful] = calls.find(c => c.name === 'socket_receive').args;
    const buf = ex.alloc_mem(16);
    console.log(`deliver empty message to pyscreen: table[${fn}](${ful}, ...)`);
    try { table.get(fn)(ful, ...[0, buf, 0].slice(0, table.get(fn).length - 1)); } catch (e) { console.log('  threw:', e.message); }
  }
  for (let f = 0; f < Number(process.env.FRAMES ?? 5); f++) {
    const r = calls.findLast(c => c.name === 'on_present_request');
    console.log(`frame ${f}: table[${r.args[0]}](${r.args[2]})`);
    await new Promise(res => setTimeout(res, 20));
    table.get(r.args[0])(r.args[2]);
  }
}

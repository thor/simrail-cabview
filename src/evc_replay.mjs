// Replay a capture's inputs into a fresh evc.wasm and compare what it does
// with what the captured evc did: the game's statements on evc_sim (SIM_),
// the driver's DMI commands on evc_dmi (DMI_ to EVC_) and the RBC's messages
// on rbc_<phone> (RBC_), each at its recorded time. The clock starts at the
// capture's first evc record, so the EVC's T_TRAIN matches the recorded RBC
// replies.
//
// usage: node src/evc_replay.mjs <session dir> [evc block, default: the block with an evc_sim channel]
// env:  FRAME_MS (10)        step
//       UNTIL (end of capture) game ms to stop at
//       PNG_AT=t,t,...       also host dmi.wasm and render its frame at these game ms -> OUT/dmi-<t>.png
//       OUT (build/evc_replay), PNG_SCALE (1), VERBOSE=1, EVC_WASM, DMI_WASM
// Output: the EVC's published etcs::level / etcs::mode next to the capture's,
// and its RBC messages (NID_MESSAGE sequence, identical bytes) against the capture's.
import { readFile } from 'node:fs/promises';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadScreen } from './host/screen.mjs';
import { ManualClock } from './host/timers.mjs';
import { Bus, tagName, tagValue } from './host/bus.mjs';
import { TextureStore, LastFrame } from './host/ui_abi.mjs';
import { DirFiles, rootsFor, screensDir } from './node/files.mjs';
import { writeFramePng } from './node/png_out.mjs';
import { blockRecords } from './tap.mjs';
import { step, pumpAll } from './host/loop.mjs';

const env = process.env;
const [dir, blockArg] = process.argv.slice(2);
if (!dir) {
  console.error('usage: node src/evc_replay.mjs <session dir> [evc block]');
  process.exit(1);
}
const OUT = env.OUT ?? 'build/evc_replay';
const FRAME_MS = Number(env.FRAME_MS ?? 10);
const text = d => new TextDecoder().decode(d);

// --- the capture: inputs to replay and the captured evc's outputs to compare with
const files = readdirSync(dir).filter(f => /^(prologue|ring)_.*\.bin$/.test(f));
const blocks = [...new Set(files.map(f => f.replace(/^(prologue|ring)_/, '').replace(/\.bin$/, '')))];
const load = b => [...blockRecords([`prologue_${b}.bin`, `ring_${b}.bin`].map(f => (files.includes(f) ? readFileSync(join(dir, f)) : undefined)))];
const withChannels = recs => {
  const ch = {};
  return recs.map(r => { if (r.kind === 8) ch[r.sock] = text(r.data); return { ...r, channel: ch[r.sock], t: Number(r.timer), from: tagName(Number(r.peer & 0xffffffffn)) }; });
};
const block = blocks.find(b => (blockArg ? b.includes(blockArg) : withChannels(load(b)).some(r => r.kind === 8 && r.channel === 'evc_sim')));
if (!block) { console.error('no evc block (a block that opens evc_sim) in', dir); process.exit(1); }
const recs = withChannels(load(block));
const T0 = recs[0].t;
const UNTIL = Number(env.UNTIL ?? recs.at(-1).t);
const received = (channel, from) => r => r.kind === 3 && (channel instanceof RegExp ? channel.test(r.channel ?? '') : r.channel === channel) && r.from === from;
// The game sends on evc_sim to the server socket only (SRV_); take those, not the copies the client socket gets.
const simIn = recs.filter(r => received('evc_sim', 'SIM_')(r)).map(r => ({ at: r.t, data: r.data }));
const dmiIn = recs.filter(received('evc_dmi', 'DMI_')).map(r => ({ at: r.t, data: r.data }));
const rbcIn = recs.filter(received(/^rbc_/, 'RBC_')).map(r => ({ at: r.t, data: r.data }));
const capState = recs.filter(r => r.t <= UNTIL && r.kind === 7 && r.channel === 'evc_sim' && /^etcs::(level|mode)=/.test(text(r.data))).map(r => [r.t, text(r.data)]);
const capRbc = recs.filter(r => r.t <= UNTIL && /^rbc_/.test(r.channel ?? '') && [5, 6, 7].includes(r.kind) && r.data.length).map(r => [r.t, r.data]);
console.log(`capture block ${block}: ${simIn.length} sim statements, ${dmiIn.length} DMI commands, ${rbcIn.length} RBC messages; game ms ${T0}..${UNTIL}`);

// --- hosts
const clock = new ManualClock(T0);
const bus = new Bus();
const log = name => s => env.VERBOSE && console.log(`[${name} ${clock.now()}] ${s.trimEnd()}`);
const wasmPath = name => env[`${name.toUpperCase()}_WASM`] ?? join(screensDir(), `${name}.wasm`);
const host = async (name, ui) => loadScreen(await readFile(wasmPath(name)), {
  name, clock, bus, ui, log: log(name),
  files: new DirFiles(rootsFor(name), { writeDir: join(OUT, 'files', name) }),
  onMissing: (ns, fn) => console.log(`${name}: unimplemented ${ns}.${fn}`),
});
mkdirSync(OUT, { recursive: true });
const pngAt = (env.PNG_AT ?? '').split(',').filter(Boolean).map(Number);
const evc = await host('evc');
const screens = [evc];
const textures = new TextureStore(), frames = new LastFrame();
if (pngAt.length) screens.push(await host('dmi', { textures, presenter: frames }));
for (const s of screens) s.start();

// What the replayed evc does
const repState = [], repRbc = [];
bus.observe(({ channel, from, data, route }) => {
  if (!data || !from) return;
  if (channel === 'evc_sim' && tagName(from.tag) === 'EVC_' && route === 'broadcast_tid' && /^etcs::(level|mode)=/.test(text(data))) {
    if (repState.at(-1)?.[1] !== text(data) || repState.at(-1)?.[0] !== clock.now()) repState.push([clock.now(), text(data)]);
  }
  if (channel.startsWith('rbc_') && tagName(from.tag) === 'EVC_') repRbc.push([clock.now(), data]);
});

// Peers standing in for the game: sim on evc_sim, the driver's DMI on evc_dmi, the RBC on rbc_<phone> once the evc opens it.
const sim = bus.join('evc_sim', tagValue('SIM_'), () => {});
const dmiPeer = bus.join('evc_dmi', tagValue('DMI_'), () => {});
let rbc;
const due = (list, send) => { for (const m of list) if (!m.done && m.at <= clock.now()) { m.done = true; send(m.data); } };
const beforeFrame = () => {
  due(simIn, d => sim.broadcastTag(tagValue('SRV_'), d));
  due(dmiIn, d => dmiPeer.broadcastTag(tagValue('EVC_'), d));
  if (!rbc) {
    const name = [...bus.channels.keys()].find(c => c.startsWith('rbc_'));
    if (name) { rbc = bus.join(name, tagValue('RBC_'), () => {}); console.log(`${clock.now()}: evc opened ${name} (capture: ${recs.find(r => r.kind === 8 && /^rbc_/.test(r.channel ?? ''))?.t})`); }
  }
  if (rbc) due(rbcIn, d => rbc.broadcastTag(tagValue('EVC_'), d));
  pumpAll(screens);
};

const shots = [...pngAt];
while (clock.now() < UNTIL) {
  step(clock, screens, FRAME_MS, { beforeFrame });
  while (shots.length && clock.now() >= shots[0] && frames.draw) {
    const file = join(OUT, `dmi-${shots.shift()}.png`);
    writeFramePng(file, frames.draw, textures, Number(env.PNG_SCALE ?? 1));
    console.log(`wrote ${file}`);
  }
}

// --- compare
console.log('\nstate (etcs::level / etcs::mode), replay vs capture:');
const n = Math.max(repState.length, capState.length);
for (let i = 0; i < n; i++) {
  const [rt, rs] = repState[i] ?? ['', ''], [ct, cs] = capState[i] ?? ['', ''];
  console.log(`  ${String(rt).padStart(7)} ${rs.padEnd(16)} ${String(ct).padStart(7)} ${cs.padEnd(16)} ${rs === cs ? '' : '<-- differs'}`);
}
const ids = l => l.map(([, d]) => d[0]);
const [ri, ci] = [ids(repRbc), ids(capRbc)];
const firstDiff = ri.findIndex((v, i) => v !== ci[i]);
const same = repRbc.filter(([, d], i) => capRbc[i] && Buffer.compare(Buffer.from(d), Buffer.from(capRbc[i][1])) === 0).length;
console.log(`\nEVC->RBC: replay ${repRbc.length} messages, capture ${capRbc.length}; NID_MESSAGE sequence ${firstDiff < 0 && ri.length === ci.length ? 'identical' : `differs at #${firstDiff < 0 ? Math.min(ri.length, ci.length) : firstDiff}`}; ${same} byte-identical`);
if (firstDiff >= 0) console.log(`  replay ${ri.slice(firstDiff, firstDiff + 8).join(',')}  capture ${ci.slice(firstDiff, firstDiff + 8).join(',')}  (at ${repRbc[firstDiff]?.[0]} / ${capRbc[firstDiff]?.[0]})`);
const counts = l => l.reduce((m, id) => m.set(id, (m.get(id) ?? 0) + 1), new Map());
const [rc, cc] = [counts(ri), counts(ci)];
console.log(`  per NID_MESSAGE (replay/capture): ${[...new Set([...cc.keys(), ...rc.keys()])].sort((a, b) => a - b).map(id => `${id}: ${rc.get(id) ?? 0}/${cc.get(id) ?? 0}`).join(', ')}`);
console.log(`RBC->EVC: ${rbcIn.filter(m => m.done).length} of ${rbcIn.length} replayed`);

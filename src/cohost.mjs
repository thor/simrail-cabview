// Host evc.wasm (ETCS logic) and dmi.wasm (ETCS display) together on one
// in-process bus and clock, with no sim attached, and render DMI frames.
//
// usage: node src/cohost.mjs
// env:  SECONDS (20), FRAME_MS (50)        simulated run time and frame step
//       OUT (build/cohost)                 PNGs and traffic log go here
//       PNG_EVERY_MS (1000), PNG_SCALE (1) frame PNG cadence, <OUT>/dmi-<ms>.png
//       LOG_ALL=1                          log every channel, not only evc_dmi
//       VERBOSE=1                          print module debug output
//       INPUT="ms:x:y[:hold];..."          DMI taps (pixels) at given times, held 100 ms
//                                          or <hold> ms (SR acknowledgement needs >= 2000)
//       SIM="ms:statement|..."             scripted sim peer, e.g. SIM="200:serie=SimRail/36WEd|24000:ackButton=1"
//       CLOCK=h:m:s                        sim wall clock (wall_clock_time=h:m:s every second)
//       DRIVE=ms:kmh                       from ms on, speed=kmh and distance=<m> every 500 ms
//       RBC=<phone>                        scripted RBC on rbc_<phone> (src/rbc_peer.mjs)
//       BALISE=m                           at distance m, the balise group that opens the RBC
//                                          session and orders Level 2 60 m later (needs RBC)
//       EVC_WASM, DMI_WASM, RING=1         module overrides; dump instrumented capture rings
import { readFile } from 'node:fs/promises';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadScreen } from './host/screen.mjs';
import { ManualClock } from './host/timers.mjs';
import { Bus, tagName, tagValue } from './host/bus.mjs';
import { TextureStore, LastFrame } from './host/ui_abi.mjs';
import { DirFiles, rootsFor, screensDir } from './node/files.mjs';
import { writeFramePng } from './node/png_out.mjs';
import { readRings } from './ring.mjs';
import { step, pumpAll } from './host/loop.mjs';
import { ScriptedRbc, levelTwoEntry } from './rbc_peer.mjs';

const env = process.env;
const OUT = env.OUT ?? 'build/cohost';
const FRAME_MS = Number(env.FRAME_MS ?? 50);
const END = Number(env.SECONDS ?? 20) * 1000;
const PNG_EVERY = Number(env.PNG_EVERY_MS ?? 1000);
mkdirSync(OUT, { recursive: true });

const clock = new ManualClock();
const bus = new Bus();

// Traffic log: one line per delivery, payload as hex.
// traffic.txt: the same as text, without the periodic state json and setVset.
const traffic = [], readable = [];
const hex = d => (d ? [...d].map(b => b.toString(16).padStart(2, '0')).join('') : '');
bus.observe(({ channel, kind, from, to, data, route }) => {
  if (channel !== 'evc_dmi' && !env.LOG_ALL) return;
  const peer = p => (p ? `${tagName(p.tag)}#${p.index}` : '-');
  const line = `${clock.now()}\t${channel}\t${route}\t${peer(from)}->${peer(to)}`;
  traffic.push(`${line}\t${data?.length ?? 0}\t${hex(data)}`);
  const text = data ? new TextDecoder().decode(data) : '';
  if (!/^(json\(\{"ActiveWindow"|setVset\()/.test(text)) readable.push(`${line}\t${text.slice(0, 300)}`);
});
const saveTraffic = () => {
  writeFileSync(join(OUT, 'traffic.tsv'), traffic.join('\n') + '\n');
  writeFileSync(join(OUT, 'traffic.txt'), readable.join('\n') + '\n');
};

const log = name => text => env.VERBOSE && console.log(`[${name} ${clock.now()}] ${text.trimEnd()}`);
// EVC_WASM / DMI_WASM override the module files (e.g. instrumented builds).
const wasmPath = name => env[`${name.toUpperCase()}_WASM`] ?? join(screensDir(), `${name}.wasm`);
const load = async (name, ui) => loadScreen(await readFile(wasmPath(name)), {
  name, clock, bus, ui, log: log(name),
  files: new DirFiles(rootsFor(name), { writeDir: join(OUT, 'files', name) }),
  onMissing: (ns, fn) => console.log(`${name}: unimplemented ${ns}.${fn}`),
  onQuit: () => console.log(`${name}: quit() at ${clock.now()} ms`),
});

const evc = await load('evc');
const textures = new TextureStore();
const frames = new LastFrame();
const dmi = await load('dmi', { textures, presenter: frames });

evc.start();
dmi.start();

// Optional scripted sim peer on evc_sim: SIM="ms:statement|ms:statement",
// sent to every SIM_TO peer (default SRV_) from a SIM_TAG client (default SRC_).
const simScript = (env.SIM ?? '').split('|').filter(Boolean).map(s => {
  const i = s.indexOf(':');
  return { at: Number(s.slice(0, i)), text: s.slice(i + 1) };
});
// CLOCK=h:m:s also sends wall_clock_time=h:m:s (the EVC's format), once a second from then on.
if (env.CLOCK) {
  const [h, m, s] = env.CLOCK.split(':').map(Number);
  const pad = n => String(n).padStart(2, '0');
  for (let t = 0; t < END; t += 1000) {
    const d = h * 3600 + m * 60 + s + t / 1000;
    simScript.push({ at: t, text: `wall_clock_time=${pad(Math.floor(d / 3600) % 24)}:${pad(Math.floor(d / 60) % 60)}:${pad(d % 60)}` });
  }
}
const sim = simScript.length || env.SIM_TAG || env.DRIVE
  ? bus.join('evc_sim', tagValue(env.SIM_TAG ?? 'SRC_'), () => {})
  : undefined;
const simSend = text => sim.broadcastTag(tagValue(env.SIM_TO ?? 'SRV_'), new TextEncoder().encode(text));
// DRIVE=ms:kmh moves the train: speed and odometer distance (m) every 500 ms.
const [driveAt, driveKmh] = (env.DRIVE ?? '').split(':').map(Number);
let distance = 0, nextDrive = driveAt;
const balises = env.BALISE ? [{ at: Number(env.BALISE), telegrams: levelTwoEntry({ phone: env.RBC ?? '1234' }) }] : [];
const runSim = () => {
  for (const m of simScript.filter(m => !m.done && m.at <= clock.now()).sort((a, b) => a.at - b.at)) {
    m.done = true;
    simSend(m.text);
  }
  if (env.DRIVE && clock.now() >= nextDrive) {
    if (nextDrive > driveAt) distance += (driveKmh / 3.6) * 0.5;
    nextDrive += 500;
    simSend(`speed=${driveKmh}`);
    simSend(`distance=${distance.toFixed(2)}`);
    for (const b of balises.filter(b => !b.done && distance >= b.at)) {
      b.done = true;
      console.log(`balise group at ${distance.toFixed(1)} m, ${clock.now()} ms`);
      for (const t of b.telegrams) simSend(`etcs::telegram=${t}`);
    }
  }
};
const rbc = env.RBC ? new ScriptedRbc({ bus, clock, log: text => console.log(`[rbc ${clock.now()}] ${text}`) }) : undefined;

// INPUT="ms:x:y;..." taps in DMI pixels (640x480, y down). The ABI takes
// normalized coordinates with y up: type 0 = press (2 = move), 1 = release.
const W = 640, H = 480, TAP_MS = 100;
const inputs = (env.INPUT ?? '').split(';').filter(Boolean).flatMap(s => {
  const [at, x, y, hold = TAP_MS] = s.split(':').map(Number);
  return [[at, 0, x / W, 1 - y / H], [at + hold, 1, x / W, 1 - y / H]];
});
const screens = [evc, dmi];
// Sim statements and DMI input go in between the timer/traffic phase and the frame.
const beforeFrame = () => {
  if (sim) runSim();
  if (rbc) { pumpAll(screens); rbc.poll(); }
  for (const i of inputs.filter(i => i[0] <= clock.now() && !i.done)) {
    i.done = true;
    const [, type, x, y] = i;
    console.log(`input ${type} (${x}, ${y}) at ${clock.now()} ms: ${dmi.ui.input(type, x, y) ? 'delivered' : 'no listener'}`);
    pumpAll(screens);
  }
};

let nextPng = 0;
while (clock.now() < END) {
  try {
    step(clock, screens, FRAME_MS, { beforeFrame });
  } catch (e) {
    saveTraffic();
    console.log(`crashed at ${clock.now()} ms; traffic so far in ${OUT}/traffic.tsv`);
    throw e;
  }
  if (clock.now() >= nextPng && frames.draw) {
    const file = join(OUT, `dmi-${String(clock.now()).padStart(6, '0')}.png`);
    writeFramePng(file, frames.draw, textures, Number(env.PNG_SCALE ?? 1));
    nextPng += PNG_EVERY;
  }
}

saveTraffic();
// RING=1: save the capture rings of instrumented modules, like tools/memtap.ps1 does in-game.
if (env.RING) {
  for (const [name, s] of [['evc', evc], ['dmi', dmi]]) {
    for (const r of readRings(s.guest.buffer)) {
      const dir = join(OUT, 'ring', name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `prologue_${r.address}.bin`), r.prologue);
      writeFileSync(join(dir, `ring_${r.address}.bin`), r.ring);
      console.log(`${name}: ring with ${r.records} records -> ${dir}`);
    }
  }
}
const sockets = s => [...s.base.sockets.values()].map(x => `${x.name}/${tagName(x.tag)}`).join(', ');
console.log(`ran ${clock.now()} ms; ${frames.count} DMI frames; ${traffic.length} bus deliveries logged to ${OUT}/traffic.tsv`);
console.log(`evc sockets: ${sockets(evc)}; dmi sockets: ${sockets(dmi)}`);

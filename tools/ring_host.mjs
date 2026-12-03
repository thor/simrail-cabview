// Offline stand-in for the game when testing tools/memtap.ps1: hosts
// instrumented dmi + evc in real time, starting evc LATE_MS after the dmi
// (so its ring appears after memtap found the first one), with a scripted sim
// peer sending serie and a changing speed. Exits after SECONDS.
//
// usage: node tools/ring_host.mjs <dmi.instrumented.wasm> <evc.instrumented.wasm>
//        then, in another shell: .\tools\memtap.ps1 -ProcessId <pid printed> -Seconds 20 -RescanSeconds 3
// env:  SECONDS (25), LATE_MS (8000)
import { readFile } from 'node:fs/promises';
import { loadScreen } from '../src/host/screen.mjs';
import { ManualClock } from '../src/host/timers.mjs';
import { Bus, tagValue } from '../src/host/bus.mjs';
import { TextureStore, LastFrame } from '../src/host/ui_abi.mjs';
import { DirFiles, rootsFor } from '../src/node/files.mjs';
import { step } from '../src/host/loop.mjs';

const [dmiPath, evcPath] = process.argv.slice(2);
if (!evcPath) {
  console.error('usage: node tools/ring_host.mjs <dmi.wasm> <evc.wasm>');
  process.exit(1);
}
const SECONDS = Number(process.env.SECONDS ?? 25), LATE_MS = Number(process.env.LATE_MS ?? 8000);
const clock = new ManualClock(), bus = new Bus();
const load = async (name, path, ui) => {
  const s = await loadScreen(await readFile(path), { name, clock, bus, ui, files: new DirFiles(rootsFor(name)) });
  s.guest.start();
  return s;
};
const screens = [await load('dmi', dmiPath, { textures: new TextureStore(), presenter: new LastFrame() })];
console.log(`pid ${process.pid}: dmi started; evc starts in ${LATE_MS} ms`);

const sim = bus.join('evc_sim', tagValue('SRC_'), () => {});
const say = text => sim.broadcastTag(tagValue('SRV_'), new TextEncoder().encode(text));
const t0 = Date.now();
let evcStarting = false, last = t0;
const timer = setInterval(async () => {
  const now = Date.now();
  if (!evcStarting && now - t0 >= LATE_MS) {
    evcStarting = true;
    screens.push(await load('evc', evcPath));
    console.log('evc started');
    say('serie=SimRail/E186');
  }
  if (evcStarting) say(`speed=${(now - t0) % 100}`);
  step(clock, screens, now - last);
  last = now;
  if (now - t0 >= SECONDS * 1000) {
    clearInterval(timer);
    console.log('done');
  }
}, 50);

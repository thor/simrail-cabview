// Offline repro of a browser tap mirrored into the game (docs/input.md "Into
// the game"): a "game" DMI on the bus with the EVC, and a "page" DMI on its own
// bus that gets only the EVC's messages to the game DMI, LATENCY ms later (the
// live relay); its own sends go nowhere. Both get the same taps (the page's
// localTap(), the DLL's tap), held GAME / PAGE frames. Prints which Train data
// field each DMI has selected, frame by frame, around a tap on the Length
// field's data area.
//
// usage: node tools/dmi_mirror_tap.mjs
// env:   GAME (2), PAGE (6)   hold in frames of each DMI
//        LATENCY (30)         relay delay in ms
//        FRAME_MS (16)        host step for both
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadScreen } from '../src/host/screen.mjs';
import { ManualClock } from '../src/host/timers.mjs';
import { Bus, tagValue } from '../src/host/bus.mjs';
import { TextureStore, LastFrame } from '../src/host/ui_abi.mjs';
import { DirFiles, rootsFor, screensDir } from '../src/node/files.mjs';
import { step } from '../src/host/loop.mjs';
import { render } from '../src/raster.mjs';

const env = process.env;
const GAME = Number(env.GAME ?? 2), PAGE = Number(env.PAGE ?? 6);
const LATENCY = Number(env.LATENCY ?? 30), FRAME_MS = Number(env.FRAME_MS ?? 16);

const clock = new ManualClock();
const gameBus = new Bus(), pageBus = new Bus();
const load = async (name, bus, ui) => loadScreen(await readFile(join(screensDir(), `${name}.wasm`)), {
  name, clock, bus, ui, log: () => {},
  files: new DirFiles(rootsFor(name), { writeDir: join('build', 'dmi_mirror_tap', name) }),
});
const screen = async bus => {
  const textures = new TextureStore(), frames = new LastFrame();
  const s = await load('dmi', bus, { textures, presenter: frames });
  return Object.assign(s, { textures, frames });
};

const evc = await load('evc', gameBus);
evc.start();
// The relay's view of the EVC on the page's bus: forward what the EVC sends
// the game DMI, LATENCY ms later.
const relay = pageBus.join('evc_dmi', tagValue('EVC_'), () => {});
const game = await screen(gameBus);
const page = await screen(pageBus);
const pending = [];
gameBus.observe(({ channel, kind, from, to, data }) => {
  if (channel === 'evc_dmi' && kind === 3 && from.tag === tagValue('EVC_') && to.tag === tagValue('DMI_')) pending.push({ at: clock.now() + LATENCY, data });
  if (channel === 'evc_dmi' && kind === 3 && from.tag === tagValue('DMI_')) console.log(`${clock.now()} game DMI sends ${new TextDecoder().decode(data).slice(0, 120)}`);
});
game.start();
page.start();
const sim = gameBus.join('evc_sim', tagValue('SRC_'), () => {});
const simSend = text => sim.broadcastTag(tagValue('SRV_'), new TextEncoder().encode(text));

// Taps: [frame, x, y] in DMI pixels (640x480, y down); tools/dmi_taps.mjs --touch.
const PX = { 1: [384, 240], 2: [486, 240], 5: [486, 290], 9: [588, 340], E: [486, 90], T: [410, 120], len: [592, 38] };
const queue = { game: [], page: [] };
const tap = ([x, y], hold) => {
  const p = [x / 640, 1 - y / 480];
  return [[0, ...p], ...Array(hold - 1).fill(null), [1, ...p]];
};
const at = (ms, key, gameHold = GAME, pageHold = PAGE) => ({ ms, key, gameHold, pageHold });
// Driver ID 12, Level 1, Train data, 59 into Length, then the Length data area.
const script = [at(2000, 1), at(2400, 2), at(2800, 'E'), at(4000, 1), at(4400, 'E'), at(6000, 'T'), at(8000, 5), at(8400, 9), at(10000, 'len')];
const TAP_AT = 10000;

const FIELDS = { len: [620, 30], brake: [620, 80], speed: [620, 130] };
const selected = s => {
  if (!s.frames.draw) return '-';
  const img = render(s.frames.draw, s.textures);
  const lum = ([x, y]) => img.pixels[(y * img.width + x) * 4];
  const lit = Object.entries(FIELDS).filter(([, p]) => lum(p) > 128).map(([k]) => k);
  return lit.join('+') || 'none';
};

const deliver = (q, s) => {
  if (!q.length) return;
  const e = q.shift();
  if (e) s.ui.input(...e);
};
let lastLine = '';
while (clock.now() < TAP_AT + 1500) {
  step(clock, [evc, game, page], FRAME_MS, {
    beforeFrame: () => {
      if (clock.now() % 1000 < FRAME_MS) simSend('serie=SimRail/36WEd');
      for (const t of script.filter(t => !t.done && t.ms <= clock.now())) {
        t.done = true;
        queue.game.push(...tap(PX[t.key], t.gameHold));
        queue.page.push(...tap(PX[t.key], t.pageHold));
      }
      deliver(queue.game, game);
      deliver(queue.page, page);
      while (pending.length && pending[0].at <= clock.now()) relay.broadcastTag(tagValue('DMI_'), pending.shift().data);
    },
  });
  if (clock.now() >= TAP_AT - 100) {
    const line = `game ${selected(game)}, page ${selected(page)}`;
    if (line !== lastLine) console.log(`${clock.now()} ms (frame ${Math.round((clock.now() - TAP_AT) / FRAME_MS)} after the tap): ${line}`);
    lastLine = line;
  }
}

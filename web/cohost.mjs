// ETCS in the browser: evc.wasm and dmi.wasm on one bus and clock (like
// src/cohost.mjs), a scripted sim peer on evc_sim, the DMI drawn with WebGL
// and driven by touch (web/input.mjs). No capture or game needed.
//
// URL parameters:
//   serie   etcs/config.json key (default 36WEd, a touch DMI; E186 has soft keys)
//   sim     extra sim statements "ms:statement|...", e.g. 30000:speed=25
//   scale   canvas pixels per DMI pixel (default: fit the window, web/fit.mjs)
//   input   direct (default) | tap (see web/input.mjs)
import { loadScreen } from '../src/host/screen.mjs';
import { ManualClock } from '../src/host/timers.mjs';
import { Bus, tagValue } from '../src/host/bus.mjs';
import { step } from '../src/host/loop.mjs';
import { HttpFileSource } from './files.mjs';
import { WebGLRenderer } from './renderer.mjs';
import { attachInput } from './input.mjs';
import { fixedScale, deviceSize, frameFor } from './fit.mjs';
import { clientToRegion } from './swipe.mjs';
import { attachChrome, attachFullscreen, attachWakeLock, feedState, setNotice } from './chrome.mjs';

const q = new URLSearchParams(location.search);
const scale = fixedScale(q);
const status = document.getElementById('status');
const show = text => { status.textContent = text; };
const notice = document.getElementById('notice');
// Controls hide once the DMI draws; a tap outside it or a vertical swipe
// brings them back (web/chrome.mjs).
const chrome = attachChrome({
  inside: (cx, cy) => {
    const d = window.cabview?.lastDraw;
    return !!(d && clientToRegion(document.getElementById('screen'), [...d.displayPos, ...d.displaySize], cx, cy));
  },
});
attachFullscreen(document.getElementById('fs'));
attachWakeLock(document.getElementById('wake'));

async function load(name, opts) {
  const files = new HttpFileSource(name);
  const [wasm, manifest] = await Promise.all([
    WebAssembly.compileStreaming(fetch(`/game/module/${name}.wasm`)),
    fetch(`/game/manifest/${name}`).then(r => r.json()),
  ]);
  await files.preload(manifest);
  return loadScreen(wasm, { name, files, ...opts, log: text => console.debug(`[${name}] ${text}`) });
}

async function main() {
  const canvas = document.getElementById('screen');
  const renderer = new WebGLRenderer(canvas);
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  let lastDraw = null, frames = 0;
  const render = () => {
    if (!lastDraw) return;
    if (scale) return renderer.draw(lastDraw, null, scale);
    const v = { x: lastDraw.displayPos[0], y: lastDraw.displayPos[1], w: lastDraw.displaySize[0], h: lastDraw.displaySize[1] };
    const f = frameFor(v, size(), renderer.maxCanvas);
    renderer.draw(lastDraw, v, f.scale, f);
  };
  const size = deviceSize(canvas, render);

  show('loading evc + dmi...');
  setNotice(notice, feedState({ name: 'evc + dmi' }));
  const clock = new ManualClock(), bus = new Bus();
  const evc = await load('evc', { clock, bus });
  const dmi = await load('dmi', {
    clock, bus,
    ui: { textures: renderer, presenter: { present: d => { lastDraw = d; frames++; render(); } } },
  });
  evc.start();
  dmi.start();

  // Sim peer (SRC_) talking to the EVC's parameter server (SRV_): the serie,
  // then the local wall clock every second, plus `sim` statements.
  const sim = bus.join('evc_sim', tagValue('SRC_'), () => {});
  const say = text => sim.broadcastTag(tagValue('SRV_'), new TextEncoder().encode(text));
  const script = [{ at: 200, text: `serie=SimRail/${q.get('serie') ?? '36WEd'}` },
    ...(q.get('sim') ?? '').split('|').filter(Boolean).map(s => ({ at: Number(s.slice(0, s.indexOf(':'))), text: s.slice(s.indexOf(':') + 1) }))];
  let nextClock = 0;
  const runSim = () => {
    while (script.length && script[0].at <= clock.now()) say(script.shift().text);
    if (clock.now() >= nextClock) {
      const d = new Date(), p = n => String(n).padStart(2, '0');
      say(`wall_clock_time=${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`);
      nextClock += 1000;
    }
  };
  script.sort((a, b) => a.at - b.at);

  const input = attachInput(canvas, dmi, { scale: () => renderer.scale, origin: () => renderer.origin, draw: () => lastDraw, mode: q.get('input') === 'tap' ? 'tap' : 'direct' });
  window.cabview = { evc, dmi, bus, clock, renderer, input, get lastDraw() { return lastDraw; } };

  // Sim statements and touches go in at the host loop's safe point, as in src/cohost.mjs.
  const screens = [evc, dmi];
  let last = performance.now();
  const tick = now => {
    step(clock, screens, Math.min(Math.max(0, now - last), 250), { beforeFrame: () => { runSim(); input.flush(); } });
    last = now;
    if (frames && !notice.hidden) { setNotice(notice, { state: 'replay' }); chrome.pin(false); }
    show(`evc + dmi | ${(clock.now() / 1000).toFixed(0)} s | frames ${frames} | touches ${input.delivered}` + (renderer.error ? ` | ${renderer.error}` : ''));
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

main().catch(e => { console.error(e); show(`error: ${e.message}`); setNotice(notice, feedState({ loadError: e, name: 'ETCS sandbox' })); });

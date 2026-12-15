// Browser cab view: runs a screen module on the shared host core, feeds it
// tap records and draws its frames with WebGL once per animation frame.
//
// URL parameters:
//   module  screen module name (default traxx_renderer)
//   region  full, a screen id of the module (web/screens.mjs), or x,y,w,h
//   feed    live (/feed/live), capture (/feed/capture) or a record stream URL;
//           default: the server's (live unless it runs with --capture only)
//   block, from, to, speed, loop   passed to the capture stream
//   scale   canvas pixels per display unit (default: fit the window in
//           device pixels, web/fit.mjs)
//   maxtex  pretend MAX_TEXTURE_SIZE is lower (tests atlas downsampling)
//   input=1 forward touches to the module (web/input.mjs); input=tap ignores swipes
import { loadScreen } from '../src/host/screen.mjs';
import { ManualClock } from '../src/host/timers.mjs';
import { Bus } from '../src/host/bus.mjs';
import { step } from '../src/host/loop.mjs';
import { Feed } from '../src/host/feed.mjs';
import { HttpFileSource } from './files.mjs';
import { WebGLRenderer } from './renderer.mjs';
import { readFeed, JoinGate, isLiveFeed, reloadWhenLive, defaultFeed } from './feed.mjs';
import { attachInput } from './input.mjs';
import { DEFAULT_MODULE, SCREENS, regionOf, feedUrlFor } from './screens.mjs';
import { fixedScale, deviceSize, frameFor } from './fit.mjs';
import { clientToRegion } from './swipe.mjs';
import { attachChrome, attachFullscreen, attachWakeLock, feedState, isOk, setPill, setNotice } from './chrome.mjs';

const q = new URLSearchParams(location.search);
const moduleName = q.get('module') ?? DEFAULT_MODULE;
const scale = fixedScale(q);
const regionArg = q.get('region') ?? 'full';
const region = regionOf(moduleName, regionArg);
const view = region && { x: region[0], y: region[1], w: region[2], h: region[3] };

// Controls (web/chrome.mjs): hide while the screen is shown; a tap outside
// the picture or a vertical swipe brings them back.
const canvas = document.getElementById('screen');
const chrome = attachChrome({
  inside: (cx, cy) => {
    const d = window.cabview?.lastDraw;
    const r = region ?? (d && [...d.displayPos, ...d.displaySize]);
    return !!(r && clientToRegion(canvas, r, cx, cy));
  },
});
attachFullscreen(document.getElementById('fs'));
attachWakeLock(document.getElementById('wake'));
{
  const back = new URLSearchParams(q);
  for (const k of ['module', 'region', 'input']) back.delete(k);
  if (SCREENS[moduleName]?.some(s => s.id === regionArg)) back.set('selected', `${moduleName}:${regionArg}`);
  document.getElementById('back').href = `picker.html?${back}`;
}
const feedUrl = feedUrlFor(moduleName, q, await defaultFeed());
// Live feed: the history is delivered but not shown (web/feed.mjs).
const gate = new JoinGate(isLiveFeed(feedUrl));

const status = document.getElementById('status');
const stats = { frames: 0, records: 0, error: null, ended: false };
const show = text => { status.textContent = text; };
const showState = st => {
  setPill(document.getElementById('conn'), st);
  setNotice(document.getElementById('notice'), st);
  chrome.pin(!isOk(st));
};

async function main() {
  const renderer = new WebGLRenderer(canvas, { maxTexture: Number(q.get('maxtex') ?? Infinity) });
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  let lastDraw = null;
  // Default: the canvas is its box in device pixels with the region
  // letterboxed in it (web/fit.mjs); a numeric scale: region * scale.
  const render = () => {
    if (!lastDraw) return;
    if (scale) return renderer.draw(lastDraw, view, scale);
    const v = view ?? { x: lastDraw.displayPos[0], y: lastDraw.displayPos[1], w: lastDraw.displaySize[0], h: lastDraw.displaySize[1] };
    const f = frameFor(v, size(), renderer.maxCanvas);
    renderer.draw(lastDraw, v, f.scale, f);
  };
  const size = deviceSize(canvas, render);

  show(`loading ${moduleName}...`);
  showState(feedState({ name: moduleName }));
  const files = new HttpFileSource(moduleName);
  const [wasm, manifest] = await Promise.all([
    WebAssembly.compileStreaming(fetch(`/game/module/${moduleName}.wasm`)),
    fetch(`/game/manifest/${moduleName}`).then(r => r.json()),
  ]);
  await files.preload(manifest);

  // The guest's clock follows animation-frame time; delay() timers fire and
  // bus traffic is delivered only inside step(), like in the Node hosts.
  const clock = new ManualClock();
  const screen = await loadScreen(wasm, {
    name: moduleName, files, clock, bus: new Bus(),
    ui: {
      textures: renderer,
      presenter: {
        present: draw => {
          lastDraw = draw;
          stats.frames++;
          if (gate.shown) render();
        },
      },
    },
    log: text => console.debug(`[${moduleName}] ${text}`),
    onMissing: (ns, name) => console.debug(`no host import ${ns}.${name}, returning 0`),
  });
  if (!screen.ui) throw new Error(`${moduleName} has no UI (simrail_ui_v1)`);
  screen.start();
  const input = q.has('input') && q.get('input') !== '0'
    ? attachInput(canvas, screen, { view, scale: () => renderer.scale, origin: () => renderer.origin, draw: () => lastDraw, mode: q.get('input') === 'tap' ? 'tap' : 'direct' }) : null;
  window.cabview = { screen, renderer, files, stats, clock, input, gate, get lastDraw() { return lastDraw; } };

  // Records arrive asynchronously; push() only queues them (the next step()
  // delivers), so the guest is never entered from the stream reader. The
  // reader waits for step() to drain the queues before they reach
  // QUEUE_LIMIT (the head of a capture, the live history).
  const feed = new Feed(screen.base);
  readFeed(feedUrl, { feed, stats, gate })
    .then(() => console.info('feed ended'))
    .catch(e => { stats.error = e; console.error(e); })
    .then(() => { stats.ended = true; })
    .then(() => isLiveFeed(feedUrl) && reloadWhenLive(feedUrl));

  let last = performance.now();
  const tick = now => {
    // Clamped: after a hidden tab, don't replay every periodic timer tick.
    step(clock, [screen], Math.min(Math.max(0, now - last), 250), { beforeFrame: () => input?.flush() });
    if (gate.stepped()) render();
    last = now;
    showState(feedState({ live: isLiveFeed(feedUrl), started: true, error: stats.error, ended: stats.ended, shown: gate.shown, name: moduleName }));
    show(`${moduleName} ${regionArg} | ${gate.shown ? '' : 'catching up | '}frames ${stats.frames} | records ${stats.records}` +
      (files.misses.length ? ` | sync reads ${files.misses.length}` : '') + (stats.error ? ` | feed: ${stats.error.message}` : '') +
      (screen.base.dropped || feed.dropped ? ` | dropped ${screen.base.dropped}/${feed.dropped}` : '') +
      (renderer.error ? ` | ${renderer.error}` : '') + (renderer.downsampled ? ' | atlas downsampled' : ''));
    document.title = `cab view (${stats.frames} frames)`;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

main().catch(e => {
  console.error(e);
  show(`error: ${e.message}`);
  showState(feedState({ loadError: e, name: moduleName }));
  if (isLiveFeed(feedUrl)) reloadWhenLive(feedUrl);
});

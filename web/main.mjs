// Browser cab view: runs a screen module on the shared host core, feeds it
// tap records and draws its frames with WebGL once per animation frame.
//
// URL parameters:
//   module  screen module name (default traxx_renderer)
//   region  full | main | speedo | radio (traxx_renderer sheet regions), or x,y,w,h
//   feed    record stream URL (default /feed/capture; live = /feed/live)
//   block, from, to, speed, loop   passed to the capture stream
//   scale   canvas pixels per display unit (default 1)
//   maxtex  pretend MAX_TEXTURE_SIZE is lower (tests atlas downsampling)
//   input=1 forward touches to the module (web/input.mjs); input=tap ignores swipes
import { loadScreen } from '../src/host/screen.mjs';
import { ManualClock } from '../src/host/timers.mjs';
import { Bus } from '../src/host/bus.mjs';
import { step } from '../src/host/loop.mjs';
import { Feed } from '../src/host/feed.mjs';
import { QUEUE_LIMIT } from '../src/host/base_abi.mjs';
import { HttpFileSource } from './files.mjs';
import { WebGLRenderer } from './renderer.mjs';
import { httpTapStream, isLiveFeed, reloadWhenLive } from './feed.mjs';
import { attachInput } from './input.mjs';

// Screen regions on the 2048x2048 E186 sheet (x, y, w, h).
const REGIONS = {
  main: [120, 40, 1160, 880],
  speedo: [120, 1030, 1160, 870],
  radio: [1280, 12, 480, 292],
};

const q = new URLSearchParams(location.search);
const moduleName = q.get('module') ?? 'traxx_renderer';
const scale = Number(q.get('scale') ?? 1);
const regionArg = q.get('region') ?? 'full';
const region = REGIONS[regionArg] ?? (/^\d+(,\d+){3}$/.test(regionArg) ? regionArg.split(',').map(Number) : null);
const view = region && { x: region[0], y: region[1], w: region[2], h: region[3] };
const feedArg = q.get('feed') ?? '/feed/capture';
const feedUrl = new URL(feedArg === 'live' ? '/feed/live' : feedArg, location.href);
for (const k of ['block', 'from', 'to', 'speed', 'loop']) if (q.has(k)) feedUrl.searchParams.set(k, q.get(k));
feedUrl.searchParams.set('module', moduleName); // the live relay picks the module's block

const status = document.getElementById('status');
const stats = { frames: 0, records: 0, error: null };
const show = text => { status.textContent = text; };

async function main() {
  const canvas = document.getElementById('screen');
  const renderer = new WebGLRenderer(canvas, { maxTexture: Number(q.get('maxtex') ?? Infinity) });
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  let lastDraw = null;

  show(`loading ${moduleName}...`);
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
          renderer.draw(draw, view, scale);
        },
      },
    },
    log: text => console.debug(`[${moduleName}] ${text}`),
    onMissing: (ns, name) => console.debug(`no host import ${ns}.${name}, returning 0`),
  });
  if (!screen.ui) throw new Error(`${moduleName} has no UI (simrail_ui_v1)`);
  screen.start();
  const input = q.has('input') && q.get('input') !== '0'
    ? attachInput(canvas, screen, { view, scale, draw: () => lastDraw, mode: q.get('input') === 'tap' ? 'tap' : 'direct' }) : null;
  window.cabview = { screen, renderer, files, stats, clock, input, get lastDraw() { return lastDraw; } };

  // Records arrive asynchronously; push() only queues them (the next step()
  // delivers), so the guest is never entered from the stream reader.
  const feed = new Feed(screen.base);
  (async () => {
    for await (const r of httpTapStream(feedUrl)) {
      feed.push(r);
      stats.records++;
      // Backpressure: the head of a capture (records before `from`) arrives
      // at once; let step() drain the queues before they reach QUEUE_LIMIT.
      while (screen.base.queued() >= QUEUE_LIMIT / 2) await new Promise(requestAnimationFrame);
    }
    console.info('feed ended');
  })().catch(e => { stats.error = e; console.error(e); })
    .then(() => isLiveFeed(feedUrl) && reloadWhenLive(feedUrl));

  let last = performance.now();
  const tick = now => {
    // Clamped: after a hidden tab, don't replay every periodic timer tick.
    step(clock, [screen], Math.min(Math.max(0, now - last), 250), { beforeFrame: () => input?.flush() });
    last = now;
    show(`${moduleName} ${regionArg} | frames ${stats.frames} | records ${stats.records}` +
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
  if (isLiveFeed(feedUrl)) reloadWhenLive(feedUrl);
});

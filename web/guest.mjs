// One screen module in the page, for views that run several (picker,
// multi-screen view): load, start, and feed it from a tap-record stream. The
// caller owns the clock and the rAF loop (step(clock, screens, dt)), so all
// guests of a page advance together. Same start-up as web/main.mjs.
import { loadScreen } from '../src/host/screen.mjs';
import { Bus } from '../src/host/bus.mjs';
import { Feed } from '../src/host/feed.mjs';
import { QUEUE_LIMIT } from '../src/host/base_abi.mjs';
import { HttpFileSource } from './files.mjs';
import { httpTapStream, isLiveFeed, reloadWhenLive } from './feed.mjs';

// textures: TextureStore (the module's WebGLRenderer); present(draw) gets
// every frame. feedUrl: tap-record stream (null = not fed).
export async function startGuest(name, { clock, textures, present, feedUrl, signal }) {
  const stats = { frames: 0, records: 0, error: null };
  const files = new HttpFileSource(name);
  const [wasm, manifest] = await Promise.all([
    WebAssembly.compileStreaming(fetch(`/game/module/${name}.wasm`)),
    fetch(`/game/manifest/${name}`).then(r => r.json()),
  ]);
  await files.preload(manifest);

  const screen = await loadScreen(wasm, {
    name, files, clock, bus: new Bus(),
    ui: { textures, presenter: { present: draw => { stats.frames++; present(draw); } } },
    log: text => console.debug(`[${name}] ${text}`),
    onMissing: (ns, imp) => console.debug(`no host import ${ns}.${imp}, returning 0`),
  });
  if (!screen.ui) throw new Error(`${name} has no UI (simrail_ui_v1)`);
  screen.start();

  // push() only queues; the next step() delivers (see web/main.mjs).
  const feed = new Feed(screen.base);
  if (feedUrl) (async () => {
    for await (const r of httpTapStream(feedUrl, { signal })) {
      feed.push(r);
      stats.records++;
      while (screen.base.queued() >= QUEUE_LIMIT / 2) await new Promise(requestAnimationFrame);
    }
    console.info(`${name}: feed ended`);
  })().catch(e => { stats.error = e; console.error(e); })
    .then(() => isLiveFeed(feedUrl) && !signal?.aborted && reloadWhenLive(feedUrl));

  return { name, screen, files, feed, stats };
}

// Short status of a guest, as in web/main.mjs's status line.
export const guestStatus = (g, renderer) =>
  `${g.name} | frames ${g.stats.frames} | records ${g.stats.records}` +
  (g.files.misses.length ? ` | sync reads ${g.files.misses.length}` : '') +
  (g.stats.error ? ` | feed: ${g.stats.error.message}` : '') +
  (g.screen.base.dropped || g.feed.dropped ? ` | dropped ${g.screen.base.dropped}/${g.feed.dropped}` : '') +
  (renderer?.error ? ` | ${renderer.error}` : '');

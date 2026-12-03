// Feed sources: async iterables of tap records (src/tap.mjs). The page only
// depends on that shape, so a live relay can replace the capture stream.
import { TapStreamParser } from '../src/tap.mjs';

export const isLiveFeed = url => url.pathname === '/feed/live';

// The feed pages use without a `feed` parameter: `live` unless the server
// runs with --capture only (GET /feed/default). If the server can't be asked,
// `live`, whose page waits for the relay and reloads.
export async function defaultFeed() {
  try { return (await (await fetch('/feed/default', { cache: 'no-store' })).json()).feed; } catch { return 'live'; }
}

// A live feed ends when another ring block takes over (cab reloaded, new
// memtap session) or the server goes away; the guest's state belongs to the
// old block, so wait until the relay has a block again and reload the page.
export async function reloadWhenLive(feedUrl, { interval = 2000 } = {}) {
  const url = new URL(feedUrl);
  url.pathname += '/blocks';
  for (;;) {
    await new Promise(r => setTimeout(r, interval));
    try {
      if ((await (await fetch(url, { cache: 'no-store' })).json()).pick) return location.reload();
    } catch {}
  }
}

// Records from a chunked HTTP response in tap format (server/capture-stream.mjs,
// server/live-stream.mjs).
export async function* httpTapStream(url, { signal } = {}) {
  const res = await fetch(url, { signal, cache: 'no-store' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status} ${await res.text()}`);
  const reader = res.body.getReader();
  const parser = new TapStreamParser();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    yield* parser.push(value);
  }
}

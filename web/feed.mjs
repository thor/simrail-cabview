// Feed sources: async iterables of tap records (src/tap.mjs). The page only
// depends on that shape, so a live relay can replace the capture stream.
import { TapStreamParser, LIVE_EDGE } from '../src/tap.mjs';
import { QUEUE_LIMIT } from '../src/host/base_abi.mjs';

export const isLiveFeed = url => url.pathname === '/feed/live';

// The feed pages use without a `feed` parameter: `live` unless the server
// runs with --capture only (GET /feed/default). If the server can't be asked,
// `live`, whose page waits for the relay and reloads.
export async function defaultFeed() {
  return (await serverFeeds()).feed;
}
// GET /feed/default: { feed, live, capture, inject }.
export async function serverFeeds() {
  try { return await (await fetch('/feed/default', { cache: 'no-store' })).json(); } catch { return { feed: 'live' }; }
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

// Late join on the live feed: the relay first sends the block's history
// (up to 32 MiB of the session, server/live-stream.mjs), then a
// live-edge record. The guest receives the history like any records, but the
// page doesn't show its frames: it shows the frame of the first step() after
// the edge, when the whole history is delivered, and every frame from then on.
// A capture feed (no history) is shown from the start.
export class JoinGate {
  constructor(live) { this.state = live ? 'history' : 'shown'; }
  get shown() { return this.state === 'shown'; }
  // The live edge was read (or the stream ended without one).
  edge() { if (this.state === 'history') this.state = 'edge'; }
  // Call after each step(); true once, when the page should start showing.
  stepped() {
    if (this.state !== 'edge') return false;
    this.state = 'shown';
    return true;
  }
}

// Read a tap-record stream into a guest's Feed. push() only queues (the next
// step() delivers); the reader waits for the next animation frame whenever a
// socket queue holds half of QUEUE_LIMIT, so a burst (history, records before
// `from`) isn't dropped. The live-edge record goes to `gate`.
export async function readFeed(url, { feed, stats, gate, signal }) {
  try {
    for await (const r of httpTapStream(url, { signal })) {
      if (r.kind === LIVE_EDGE) { gate?.edge(); continue; }
      feed.push(r);
      stats.records++;
      while (feed.base.queued() >= QUEUE_LIMIT / 2) await new Promise(requestAnimationFrame);
    }
  } finally {
    gate?.edge();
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

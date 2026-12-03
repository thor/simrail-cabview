// HTTP server for the browser cab view: the page (web/), the shared host
// code (src/), the game's modules and files (read-only), and a capture
// replay or a live memtap session as a tap record stream.
//
// usage: node server/main.mjs [--capture <captures/session>] [--live <captures or session>]
//        [--port 8080] [--lan] [--screens <...\StreamingAssets\screens>]
//
// Binds to 127.0.0.1. --lan binds to all interfaces so a tablet on the same
// network can open http://<pc-ip>:<port>/ — there is no authentication, so
// only use it on a trusted network.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, extname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { inside, screensDir } from '../src/node/files.mjs';
import { pickBlock } from '../src/node/capture.mjs';
import { GameAssets } from './assets.mjs';
import { captureReplayStream, writeTapStream } from './capture-stream.mjs';
import { liveSession, liveBlocks, pickLiveBlock, liveTapStream } from './live-stream.mjs';

const { values: args } = parseArgs({
  options: {
    port: { type: 'string', default: '8080' },
    lan: { type: 'boolean', default: false },
    capture: { type: 'string' },
    live: { type: 'string' },
    screens: { type: 'string', default: screensDir() },
  },
});

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STATIC = ['web', 'src']; // served from the repo, nothing else
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm',
  '.png': 'image/png', '.ttf': 'font/ttf', '.otf': 'font/otf',
};
const assets = new GameAssets(args.screens);
// Feed of pages without a `feed` parameter: live, unless only --capture is
// given (with both, feed=capture plays the capture; with neither, pages
// wait for a relay that isn't there and say so).
const DEFAULT_FEED = args.capture && !args.live ? 'capture' : 'live';

const send = (res, status, body, type = 'text/plain; charset=utf-8') => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
};
const typeOf = path => TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const path = decodeURIComponent(url.pathname);
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed');

  let m;
  if ((m = path.match(/^\/game\/module\/([^/]+)\.wasm$/))) {
    const bytes = await assets.module(m[1]);
    return bytes ? send(res, 200, bytes, 'application/wasm') : send(res, 404, 'no such module');
  }
  if ((m = path.match(/^\/game\/manifest\/([^/]+)$/))) {
    const list = await assets.manifest(m[1]);
    return list ? send(res, 200, JSON.stringify(list), 'application/json') : send(res, 404, 'no such module');
  }
  if ((m = path.match(/^\/game\/file\/([^/]+)\/(.+)$/))) {
    const bytes = await assets.file(m[1], m[2]);
    return bytes ? send(res, 200, bytes, typeOf(m[2])) : send(res, 404, 'no such file');
  }
  if (path === '/feed/default') {
    return send(res, 200, JSON.stringify({ feed: DEFAULT_FEED, live: !!args.live, capture: !!args.capture }), 'application/json');
  }
  if (path === '/feed/capture') {
    if (!args.capture) return send(res, 404, 'server started without --capture');
    const q = url.searchParams;
    let block;
    try { block = pickBlock(args.capture, q.get('block') ?? undefined); } catch (e) { return send(res, 404, e.message); }
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    return writeTapStream(req, res, captureReplayStream(args.capture, {
      block, from: Number(q.get('from') ?? 0), to: Number(q.get('to') ?? Infinity), speed: Number(q.get('speed') ?? 1),
      loop: q.get('loop') !== '0', signal: ac.signal,
    }));
  }
  if (path === '/feed/live' || path === '/feed/live/blocks') {
    if (!args.live) return send(res, 404, 'server started without --live');
    const opts = { block: url.searchParams.get('block') ?? undefined, module: url.searchParams.get('module') ?? undefined };
    const session = liveSession(args.live);
    const block = session && pickLiveBlock(session, opts);
    if (path.endsWith('/blocks')) {
      return send(res, 200, JSON.stringify({ session, pick: block, blocks: session ? liveBlocks(session) : [] }), 'application/json');
    }
    if (!block) return send(res, 404, `no live block yet in ${session ?? args.live}; is memtap running?`);
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    return writeTapStream(req, res, liveTapStream(session, block, {
      signal: ac.signal,
      superseded: () => { const s = liveSession(args.live); return s !== session || pickLiveBlock(s, opts) !== block; },
    }));
  }

  const [, top, ...rest] = path.split('/');
  if (STATIC.includes(top)) {
    const full = inside(resolve(ROOT, top), rest.join('/'));
    if (!full) return send(res, 404, 'not found');
    try { return send(res, 200, await readFile(full), typeOf(full)); } catch { return send(res, 404, 'not found'); }
  }
  send(res, 404, 'not found');
}

const server = createServer((req, res) => {
  const root = req.url.match(/^\/(\?.*)?$/);
  if (root) { res.writeHead(302, { Location: `/web/picker.html${root[1] ?? ''}` }); return res.end(); }
  handle(req, res).catch(e => {
    console.error(req.url, e);
    if (!res.headersSent) send(res, 500, 'internal error'); else res.destroy();
  });
});
const host = args.lan ? '0.0.0.0' : '127.0.0.1';
server.listen(Number(args.port), host, () => {
  console.log(`cab view: http://${args.lan ? '<this-pc-ip>' : '127.0.0.1'}:${args.port}/  (screens: ${args.screens}, capture: ${args.capture ?? 'none'}, live: ${args.live ?? 'none'}, default feed: ${DEFAULT_FEED})`);
});

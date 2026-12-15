// HTTP server for the browser cab view: the page (web/), the shared host
// code (src/), the game's modules and files (read-only), and a capture
// replay or a live memtap session as a tap record stream.
//
// usage: node server/main.mjs [--capture <captures/session>] [--live <captures or session> | --hook [host:port]]
//        [--inject] [--port 8080] [--lan] [--screens <...\StreamingAssets\screens>]
//
// --hook feeds /feed/live from the proxy runtime DLL's stream instead of
// memtap's files: without an address, the live hook it published
// (src/node/hook_discovery.mjs), looked up again on every reconnect;
// --inject also accepts commands for it on POST /hook/cmd.
//
// Binds to 127.0.0.1. --lan binds to all interfaces so a tablet on the same
// network can open http://<pc-ip>:<port>/ — there is no authentication, so
// only use it on a trusted network. A busy --port: the next ones, then any
// free port; `listening` (exported) resolves to the port it got.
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
import { HookRelay, pickChannels, hookTapStream, activity, loadedModules } from './hook-stream.mjs';
import { findHook, preferredHookPort, listenFrom } from '../src/node/hook_discovery.mjs';

// `--hook` without a value: find the hook.
const argv = process.argv.slice(2);
const hookAt = argv.indexOf('--hook');
if (hookAt >= 0 && (!argv[hookAt + 1] || argv[hookAt + 1].startsWith('--'))) argv.splice(hookAt + 1, 0, 'auto');
const { values: args } = parseArgs({
  args: argv,
  options: {
    port: { type: 'string', default: '8080' },
    lan: { type: 'boolean', default: false },
    capture: { type: 'string' },
    live: { type: 'string' },
    hook: { type: 'string' },
    inject: { type: 'boolean', default: false },
    screens: { type: 'string', default: screensDir() },
  },
});
if (args.live && args.hook) throw new Error('--live and --hook both feed /feed/live: give one');
const relay = args.hook && new HookRelay(args.hook === 'auto' ? { resolve: findHook }
  : { host: args.hook.split(':')[0], port: Number(args.hook.split(':')[1] ?? preferredHookPort()) }).start();
const live = args.live || args.hook;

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
const DEFAULT_FEED = args.capture && !live ? 'capture' : 'live';

const send = (res, status, body, type = 'text/plain; charset=utf-8') => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
};
const typeOf = path => TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const path = decodeURIComponent(url.pathname);
  if (path === '/hook/cmd' && req.method === 'POST') return hookCommand(req, res);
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
    // inject: taps on the view go to the game (POST /hook/cmd accepts them).
    return send(res, 200, JSON.stringify({ feed: DEFAULT_FEED, live: !!live, capture: !!args.capture, inject: !!(relay && args.inject) }), 'application/json');
  }
  if (path === '/feed/live/loaded') {
    // Modules the game loaded (hook only); known = the DLL named at least one;
    // late = the DLL attached after the cab loaded and has seen no module made since (HookRelay.late).
    const modules = relay ? loadedModules(relay) : [];
    return send(res, 200, JSON.stringify({ hook: !!relay, connected: !!relay?.connected, known: modules.length > 0, late: !!relay?.late && !modules.length, modules }), 'application/json');
  }
  if (relay && (path === '/feed/live' || path === '/feed/live/blocks')) {
    const module = url.searchParams.get('module') ?? undefined, block = url.searchParams.get('block') ?? undefined;
    const pick = relay.connected && pickChannels(relay.channels, module, block, relay.now(), relay.envsOf(module));
    if (path.endsWith('/blocks')) {
      const channels = [...relay.channels.values()].map(c => ({ id: c.id, name: c.name, unnamed: c.unnamed, env: c.env ? `0x${c.env.toString(16)}` : undefined, seq: c.seq, count: c.count, active: activity(c), bytes: relay.kept(c) }));
      return send(res, 200, JSON.stringify({ hook: `${relay.host}:${relay.port}`, connected: relay.connected, pick: pick ? [...pick.socks.keys()].join(',') : null, channels }), 'application/json');
    }
    if (!pick) return send(res, 404, relay.connected ? `waiting for game: no channel for ${module} yet` : `waiting for game: hook ${relay.host}:${relay.port} not reachable`);
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    return writeTapStream(req, res, hookTapStream(relay, pick, { module, block, signal: ac.signal }));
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

// POST /hook/cmd: command lines (join/send/leave/input/tap, docs/bus-hook.md)
// for the DLL, logged. Needs --inject; from other hosts only with --lan. The
// custom header makes a cross-site page's request need a preflight, which fails.
const COMMAND = /^(join|send|leave|input|tap) [\x21-\x7e ]+$/;
async function hookCommand(req, res) {
  if (!relay || !args.inject) return send(res, 403, 'server started without --hook --inject');
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  if (!local && !args.lan) return send(res, 403, 'commands only from this computer (or --lan)');
  if (req.headers['x-cabview'] === undefined) return send(res, 403, 'missing X-Cabview header');
  let body = '';
  for await (const chunk of req) if ((body += chunk).length > 1 << 20) return send(res, 413, 'too long');
  const lines = body.split(/\r?\n/).filter(Boolean);
  const bad = lines.find(l => !COMMAND.test(l));
  if (bad !== undefined || !lines.length) return send(res, 400, `not a command: ${bad ?? '(empty)'}`);
  if (!lines.every(l => relay.command(l))) return send(res, 503, 'waiting for game: hook not connected');
  console.log(`hook cmd: ${lines.join(' | ')}`);
  send(res, 202, `queued ${lines.length}`);
}

const server = createServer((req, res) => {
  const root = req.url.match(/^\/(\?.*)?$/);
  if (root) { res.writeHead(302, { Location: `/web/view.html${root[1] ?? ''}` }); return res.end(); }
  handle(req, res).catch(e => {
    console.error(req.url, e);
    if (!res.headersSent) send(res, 500, 'internal error'); else res.destroy();
  });
});
const host = args.lan ? '0.0.0.0' : '127.0.0.1';
export const listening = listenFrom(server, Number(args.port), host).then(port => {
  console.log(`cab view: http://${args.lan ? '<this-pc-ip>' : '127.0.0.1'}:${port}/  (screens: ${args.screens}, capture: ${args.capture ?? 'none'}, live: ${args.live ?? (args.hook ? `hook ${args.hook}${args.inject ? ' +inject' : ''}` : 'none')}, default feed: ${DEFAULT_FEED})`);
  return port;
});

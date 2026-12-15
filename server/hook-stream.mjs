// Hook relay: feeds the browser from the proxy runtime DLL's stream
// (docs/bus-hook.md) instead of memtap's files. The DLL records every bus
// message once, at its send (kind 5/6/7, sock = channel id, peer = sender,
// data = u32 target + payload); a page wants one module's received events on
// the socket handles its fresh guest will have (kind 1 join, 3 message), as
// memtap delivered them. HookTranslator does that conversion; HookRelay keeps
// the connection to the DLL and a bounded history per channel for late joins.
import { connect } from 'node:net';
import { TapStreamParser, peerParts, LIVE_EDGE } from '../src/tap.mjs';
import { isPyscreenSnapshot } from '../src/host/feed.mjs';

const tagOf = s => new DataView(new TextEncoder().encode(s).buffer).getUint32(0);
const PY = ['pyscreen', tagOf('DIS_')], IO = ['io', tagOf('PNL_')];
// [channel, own tag] per socket, in the order the module opens them: the
// fresh guest's handles are 1, 2, ... in that order (BaseAbi.open), as in the
// game (capture open records: 36wed pyscreen = 1, io = 2; dmi evc_dmi = 1).
// Modules not listed are pyscreen-only screens (docs/architecture.md).
export const MODULE_SOCKETS = { dmi: [['evc_dmi', tagOf('DMI_')]], traxx_renderer: [PY, IO], '36wed': [PY, IO], dragon2: [PY, IO] };
export const socketsOf = module => MODULE_SOCKETS[module] ?? [PY];
const HISTORY_CHANNELS = new Set(['pyscreen', 'io', 'evc_dmi']);
const SENDS = new Set([5, 6, 7]);
const JOINED = 10, LEFT = 11;
const INSTANCES = 255;
// A channel named before the hook attached (`?0x<core>`) gets its name from
// the first message whose sender tag, or broadcast_tid target, is one of these
// (protocol-etcs.md, architecture.md; Unity's own tags are SRC_ on pyscreen,
// SIM_ on io and evc_sim, so SIM_ alone says nothing).
const GUESS = [['evc_dmi', ['DMI_']], ['evc_sim', ['SRV_']], ['pyscreen', ['DIS_', 'SRC_']], ['io', ['PNL_']]]
  .map(([name, tags]) => [name, tags.map(tagOf)]);
const WINDOW = 5000;
// 36wed's cab messages: Unity raises an id (negative: removed) in this io field
// for a few messages only (docs/protocol-pyscreen.md, io), so the relay keeps
// the io messages that carry one apart from the tail, for late pages.
const ERROR_CODE = 'Physics_Output_General@error_code';
const MAX_CODES = 256;
// The float index of `name` in an io schema body (after the type: u32 16, 0, 0, 0,
// then name offsets from the body, ended by 0), or undefined.
export function ioIndex(body, name) {
  const dv = new DataView(body.buffer, body.byteOffset, body.length), want = new TextEncoder().encode(name + '\0');
  for (let i = 0, at = 16; at + 4 <= body.length; i++, at += 4) {
    const o = dv.getUint32(at, true);
    if (!o) return undefined;
    if (o + want.length <= body.length && want.every((b, k) => body[o + k] === b)) return i;
  }
}
// Messages on a channel in the current and previous WINDOW ms.
export const activity = (c, now = Date.now()) => now - c.t0 >= 2 * WINDOW ? 0 : now - c.t0 >= WINDOW ? c.n : c.n + c.prev;

// One module's view of the hook stream. socks: Map channel id -> { sock, tag }
// (the module's own tag on it). index: the module's peer index on the first
// socket's channel, if known; otherwise learned from the first message sent
// with the own tag there. Per hook record, push() returns the received
// records the module would get: the DLL's joins and leaves (kind 10/11) as
// join/leave of the other peers (one with the own tag only once the own index
// is known: until then it may be the module itself; Unity's DMI_ on evc_dmi
// never sends), a synthesized join for a sender not seen joining (older DLLs
// send no joins; the DMI only accepts an EVC_ peer that joined), then the
// message if it reaches the module: a broadcast from another peer, a
// broadcast_tid to its tag, a send_to its index. While the index is unknown,
// a send_to any index that hasn't sent or joined with another tag counts as
// ours (with two DMIs on one channel, both get the EVC's join burst).
export class HookTranslator {
  constructor(socks, { index } = {}) {
    this.socks = socks;
    this.index = new Map([...socks.keys()].map(id => [id, undefined]));
    if (index !== undefined) this.index.set([...socks.keys()][0], index);
    this.joined = new Map([...socks.keys()].map(id => [id, new Set()]));
    this.others = new Map([...socks.keys()].map(id => [id, new Set()])); // indices with another tag
    this.byTag = new Map([...socks.keys()].map(id => [id, new Map()])); // foreign tag -> its current peer
  }

  push(r) {
    const s = this.socks.get(r.sock);
    if (!s) return [];
    const { tag, index } = peerParts(r.peer);
    let mine = this.index.get(r.sock);
    const joined = this.joined.get(r.sock), key = String(r.peer);
    const event = (kind, peer = r.peer) => [{ sock: s.sock, kind, timer: r.timer, peer, data: new Uint8Array() }];
    // One peer per foreign tag: a new one (the EVC opens a new socket when the
    // other cab end is activated) replaces the last, which leaves first, as in
    // the game. Covers DLLs without leave records and history that lost them.
    const join = () => {
      joined.add(key);
      const out = [];
      if (tag !== s.tag) {
        const last = this.byTag.get(r.sock), prev = last.get(tag);
        if (prev !== undefined && prev !== key && joined.delete(prev)) out.push(...event(2, BigInt(prev)));
        last.set(tag, key);
      }
      return [...out, ...event(1)];
    };
    if (r.kind === JOINED || r.kind === LEFT) {
      if (tag === s.tag && (mine === undefined || index === mine)) return [];
      if (tag !== s.tag) this.others.get(r.sock).add(index);
      if (r.kind === JOINED) return joined.has(key) ? [] : join();
      return joined.delete(key) ? event(2) : [];
    }
    if (!SENDS.has(r.kind) || r.data.length < 4) return [];
    const target = new DataView(r.data.buffer, r.data.byteOffset, 4).getUint32(0, true);
    if (tag === s.tag && mine === undefined) this.index.set(r.sock, mine = index);
    if (tag === s.tag && index === mine) return [];
    if (tag !== s.tag) this.others.get(r.sock).add(index);
    const out = joined.has(key) ? [] : join();
    const reaches = r.kind === 6 || (r.kind === 7 && target === s.tag) ||
      (r.kind === 5 && (mine === undefined ? !this.others.get(r.sock).has(target) : target === mine));
    if (reaches) out.push({ sock: s.sock, kind: 3, timer: r.timer, peer: r.peer, data: r.data.subarray(4) });
    return out;
  }
}

// Channels for a module: Map id -> { sock, tag }, or null if its first
// channel isn't there. `block` (the page's parameter) pins it: `<id>` or
// `<id>:<index>`. Otherwise the busiest channel of that name in the last
// 5-10 s, then the one with the latest message, then the newest (each cab end
// and radio has its own pyscreen; only the active one has traffic), among
// those in `envs` (the module's instances' environments) if any is there.
// Further channels (io) take the one of their name in the same environment
// (open record peer, 0 = unknown), else the first opened after the first one,
// else the newest.
export function pickChannels(channels, module, block, now = Date.now(), envs) {
  const [pin, index] = (block ?? '').split(':');
  const named = name => [...channels.values()].filter(c => c.name === name).sort((a, b) => a.seq - b.seq);
  const [[first, firstTag], ...rest] = socketsOf(module);
  const firsts = named(first), own = firsts.filter(c => c.env && envs?.has(c.env));
  const main = pin ? channels.get(Number(pin))
    : (own.length ? own : firsts).sort((a, b) => activity(a, now) - activity(b, now) || a.last - b.last || a.seq - b.seq).at(-1);
  if (!main || main.name !== first) return null;
  const socks = new Map([[main.id, { sock: 1, tag: firstTag }]]);
  rest.forEach(([name, tag], i) => {
    const all = named(name);
    const c = main.env ? all.find(c => c.env === main.env) : all.find(c => c.seq > main.seq) ?? all.at(-1);
    if (c) socks.set(c.id, { sock: i + 2, tag });
  });
  return { socks, index: index ? Number(index) : undefined, main };
}

// What the game has loaded (/feed/live/loaded): one entry per instance whose
// module the DLL named, with its channels (those of its environment, else the
// ones pickChannels would give it) and whether any had traffic in the last
// 5-10 s; active ones first (the other cab end's screens are idle).
export function loadedModules(relay, now = relay.now()) {
  const all = [...relay.channels.values()];
  return [...relay.instances.values()].filter(i => i.module).map(i => {
    const pick = pickChannels(relay.channels, i.module, undefined, now, new Set([i.env]));
    const own = i.env ? all.filter(c => c.env === i.env) : [];
    const channels = own.length ? own : pick ? [...pick.socks.keys()].map(id => relay.channels.get(id)) : [];
    return {
      instance: i.id, module: i.module, env: `0x${i.env.toString(16)}`, active: channels.some(c => activity(c, now) > 0),
      channels: channels.map(c => ({ id: c.id, name: c.name, active: activity(c, now) })),
    };
  }).sort((a, b) => b.active - a.active);
}

// The connection to the DLL, kept up (retries every `retry` ms while the game
// isn't running), and per channel: name, seq (open order), env, activity, raw
// records: `heads` (per sending socket, its join and the first headBytes of
// its sends: schema, start-up commands; dropped at its leave, or, from a DLL
// without join/leave records, when a new socket with the same tag shows up:
// the EVC's new socket per cab activation) and `tail` (the rest, the last
// tailBytes), and on io `codes` (the last message per cab message id: see
// ERROR_CODE); kept for unnamed channels too until their traffic names them.
// The DLL's history for a new client (the same per socket, see
// docs/bus-hook.md) lands in these too, without counting as activity.
// Channel ids belong to one connection: a
// reconnect starts from the DLL's snapshot again. `resolve()`, if given,
// picks { host, port } anew for every attempt (the game may restart on
// another port). Connected means the peer's first bytes were SRTP records
// (the DLL greets with one); anything else is dropped after `verify` ms.
// `now`: the clock (tests).
export class HookRelay {
  channels = new Map();
  instances = new Map(); // id -> { id, module (undefined: older DLL or unknown), env }
  connected = false;
  replaying = false; // between the DLL's `history` and `live` records
  members = false; // the DLL sends joins and leaves
  // The DLL attached after the game loaded its runtime (hello `hook late`) and
  // has seen no module made since: the cab's start-up is lost until a reload.
  late = false;
  #seq = 0;
  #subs = new Set();
  #socket;
  #rejected;

  constructor({ host = '127.0.0.1', port = 8765, resolve, retry = 2000, verify = 5000, headBytes = 128 << 10, tailBytes = 32 << 20, log = console.log, now = Date.now } = {}) {
    Object.assign(this, { host, port, resolve, retry, verify, headBytes, tailBytes, log, now });
  }

  start() {
    if (this.resolve) Object.assign(this, this.resolve());
    const parser = new TapStreamParser();
    const at = `${this.host}:${this.port}`;
    const s = this.#socket = connect(this.port, this.host);
    const reject = why => {
      if (this.#rejected !== at) this.log(`hook: ${at} is not the hook (${why}); retrying`);
      this.#rejected = at;
      s.destroy();
    };
    s.on('connect', () => s.setTimeout(this.verify, () => reject('no records')));
    s.on('data', chunk => {
      const recs = parser.push(chunk);
      if (!this.connected) {
        if (parser.skipped) return reject('not SRTP');
        if (!recs.length) return;
        this.connected = true;
        this.#rejected = undefined;
        s.setTimeout(0);
        this.log(`hook: connected to ${at}`);
      }
      for (const r of recs) this.add(r);
    });
    s.on('error', () => {});
    s.on('close', () => {
      if (this.connected) this.log('hook: connection closed; waiting for the game');
      this.connected = this.replaying = this.members = this.late = false;
      this.channels.clear();
      this.instances.clear();
      for (const f of this.#subs) f(null);
      if (!this.stopped) setTimeout(() => this.start(), this.retry).unref();
    });
    return this;
  }

  stop() { this.stopped = true; this.#socket?.destroy(); }

  // One command line to the DLL (join/send/leave/input); false if not connected.
  command(line) {
    if (!this.connected) return false;
    this.#socket.write(line + '\n');
    return true;
  }

  // A record from the DLL (exported for tests and the fake).
  add(r) {
    if (r.sock === INSTANCES) {
      // kind 8 `instance <module> 0x<env>` (older DLLs: `instance`; `hook` is the hello;
      // `history` ... `live` enclose the DLL's history for a new client), kind 2 destroyed.
      const [what, module, env] = new TextDecoder().decode(r.data).split(' ');
      if (r.kind === 8 && (what === 'history' || what === 'live')) this.replaying = what === 'history';
      else if (r.kind === 8 && what === 'hook') this.late = module === 'late';
      else if (r.kind === 2) this.instances.delete(r.peer);
      else if (r.kind === 8 && what === 'instance') {
        const named = module && module !== '?' ? module : undefined;
        if (named) this.late = false; // the hook saw a module made: the game (re)loaded a cab since
        this.instances.set(r.peer, { id: Number(r.peer), module: named, env: /^0x[0-9a-f]+$/i.test(env ?? '') ? BigInt(env) : 0n });
      }
      return;
    }
    if (r.kind === 8) {
      // A new channel, or a new router at a reused id: its history starts over.
      const name = new TextDecoder().decode(r.data);
      this.channels.set(r.sock, { id: r.sock, name, env: r.peer, seq: ++this.#seq, heads: new Map(), tail: [], tailBytes: 0, codes: [], count: 0, last: 0, t0: 0, n: 0, prev: 0 });
    } else {
      const c = this.channels.get(r.sock);
      if (!c) return;
      // Activity: live messages only (history from the DLL is old, joins aren't traffic).
      if (SENDS.has(r.kind) && !this.replaying) {
        const now = this.now();
        c.count++;
        c.last = now;
        if (now - c.t0 >= WINDOW) { c.prev = now - c.t0 < 2 * WINDOW ? c.n : 0; c.n = 0; c.t0 = now; }
        c.n++;
      }
      if (c.name.startsWith('?') && SENDS.has(r.kind) && r.data.length >= 4) {
        const tags = [peerParts(r.peer).tag, ...(r.kind === 7 ? [new DataView(r.data.buffer, r.data.byteOffset, 4).getUint32(0, true)] : [])];
        const guess = GUESS.find(([, ts]) => ts.some(t => tags.includes(t)));
        if (guess) {
          this.log(`hook: channel ${c.id} ${c.name} is ${guess[0]} (by its tags)`);
          [c.unnamed, c.name] = [c.name, guess[0]];
          if (!HISTORY_CHANNELS.has(c.name)) Object.assign(c, { heads: new Map(), tail: [], tailBytes: 0, codes: [] });
        }
      }
      if (HISTORY_CHANNELS.has(c.name) || c.name.startsWith('?')) this.#keep(c, r);
    }
    for (const f of this.#subs) f(r);
  }

  #keep(c, r) {
    // A socket that left (or was replaced) takes its records with it: a late page starts with the current ones.
    const gone = p => {
      c.heads.delete(p);
      c.tail = c.tail.filter(x => x.peer !== p);
      c.tailBytes = c.tail.reduce((n, x) => n + x.data.length, 0);
      c.codes = c.codes.filter(x => x.r.peer !== p);
    };
    if (r.kind === JOINED || r.kind === LEFT) this.members = true;
    if (r.kind === LEFT) return gone(r.peer);
    if ((c.name === 'io' || c.name.startsWith('?')) && SENDS.has(r.kind) && r.data.length >= 8) {
      const dv = new DataView(r.data.buffer, r.data.byteOffset, r.data.length), type = dv.getUint32(4, true);
      if (type === 1) c.codeAt = ioIndex(r.data.subarray(8), ERROR_CODE);
      else if (type === 2 && c.codeAt !== undefined && r.data.length >= 12 + 4 * c.codeAt) {
        const code = dv.getFloat32(8 + 4 * c.codeAt, true);
        // Only the latest event per message id matters (raise, then maybe remove); the cap guards against junk ids.
        if (code) c.codes = [...c.codes.filter(x => Math.abs(x.code) !== Math.abs(code)), { code, r }].slice(-MAX_CODES);
      }
    }
    let h = c.heads.get(r.peer);
    if (!h && (r.kind === JOINED || SENDS.has(r.kind))) {
      if (!this.members) {
        const { tag } = peerParts(r.peer);
        for (const p of c.heads.keys()) if (peerParts(p).tag === tag) gone(p);
      }
      c.heads.set(r.peer, h = { recs: [], bytes: 0 });
    }
    if (h && h.bytes + r.data.length <= this.headBytes) { h.recs.push(r); h.bytes += r.data.length; return; }
    c.tail.push(r);
    c.tailBytes += r.data.length;
    let drop = 0;
    while (c.tailBytes > this.tailBytes) c.tailBytes -= c.tail[drop++].data.length;
    if (drop) c.tail.splice(0, drop);
  }

  // A channel's kept records: the heads, then the tail (sort by timer).
  history(id) {
    const c = this.channels.get(id);
    return [...[...c.heads.values()].flatMap(h => h.recs), ...c.tail];
  }

  // A channel's kept io messages that raised or removed a cab message, in time order.
  codes(id) { return this.channels.get(id).codes.map(x => x.r); }

  // Bytes kept for a channel.
  kept(c) { return [...c.heads.values()].reduce((n, h) => n + h.bytes, c.tailBytes); }

  // Environments of the module's instances (for pickChannels).
  envsOf(module) { return new Set([...this.instances.values()].filter(i => i.module === module && i.env).map(i => i.env)); }

  // f(record) for every record from now on, f(null) on disconnect; returns unsubscribe.
  subscribe(f) { this.#subs.add(f); return () => this.#subs.delete(f); }
}

// One module's received records from the relay, like liveTapStream(): the
// translated history (head and tail of its channels in time order, only the
// last pyscreen snapshot per socket, plus io's cab message events), the live edge, then live records. Ends
// when the connection drops, one of its channels is reopened, or its own has
// been quiet for `idle` ms and another would be picked (cab reloaded, cab end
// changed; a channel with traffic is never left, so two busy ones don't flap).
export async function* hookTapStream(relay, pick, { module, block, signal, idle = 3000, batch = 2000 } = {}) {
  const { socks, index, main } = pick;
  const t = new HookTranslator(socks, { index });
  const queue = [];
  let wake = () => {}, ended = false;
  const unsub = relay.subscribe(r => {
    if (r === null || (r.kind === 8 && socks.has(r.sock))) ended = true;
    else if (socks.has(r.sock)) queue.push(r);
    wake();
  });
  const onAbort = () => { ended = true; wake(); };
  signal?.addEventListener('abort', onAbort);
  try {
    // io messages with a cab message code are kept besides the last state, so the
    // page's module builds the same message list (one guest frame each).
    const codes = new Set([...socks.keys()].flatMap(id => relay.codes(id)));
    const raw = [...new Set([...socks.keys()].flatMap(id => relay.history(id)).concat([...codes]))]
      .sort((a, b) => (a.timer < b.timer ? -1 : a.timer > b.timer ? 1 : 0));
    const raised = new Set();
    const past = raw.flatMap(r => {
      const out = t.push(r);
      if (codes.has(r)) out.forEach(x => raised.add(x));
      return out;
    });
    const lastSnapshot = new Map();
    past.forEach((r, i) => isPyscreenSnapshot(r) && lastSnapshot.set(r.sock, i));
    // The last snapshots come last, by socket (pyscreen first: 36wed ignores io
    // codes until it has a pyscreen state), each after its socket's io events.
    const last = [...lastSnapshot.values()].map(i => past[i]).sort((a, b) => a.sock - b.sock);
    const events = past.filter(r => raised.has(r) && isPyscreenSnapshot(r) && !last.includes(r));
    const catchUp = [...past.filter(r => !isPyscreenSnapshot(r)), ...last.flatMap(s => [...events.filter(e => e.sock === s.sock), s])];
    for (let i = 0; i < catchUp.length; i += batch) yield catchUp.slice(i, i + batch);
    yield [{ sock: 0, kind: LIVE_EDGE, timer: catchUp.at(-1)?.timer ?? 0n, peer: 0n, data: new Uint8Array() }];

    let asked = 0;
    while (!ended) {
      const recs = queue.splice(0).flatMap(r => t.push(r));
      if (recs.length) yield recs;
      const now = relay.now();
      if (now - main.last > idle && now - asked > 1000) {
        asked = now;
        if (pickChannels(relay.channels, module, block, now, relay.envsOf(module))?.main !== main) return;
      }
      // Woken by a record, or after a second to check for a newer channel.
      if (!queue.length && !ended) await new Promise(r => { wake = r; setTimeout(r, 1000); });
    }
  } finally {
    unsub();
    signal?.removeEventListener('abort', onAbort);
  }
}

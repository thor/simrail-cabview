// Offline stand-in for the proxy runtime DLL's stream (docs/bus-hook.md) when
// testing the app's relay (`simrail-cabview serve --hook`): replays capture blocks as hook records
// on 127.0.0.1. Per block, its sends (kinds 5/6/7) are sent by the block's
// module (own tag from its open record, a made-up index), and what it
// received (kind 3) is sent by the recorded sender as a broadcast_tid to the
// block's own tag. So give one end of each channel only: the evc block for
// the DMI (its evc_dmi sends), a pyscreen block (its received records, from
// the Unity peer). Each sender joins (kind 10) at its first record; leaves
// and the block's own open records are not sent.
//
// Each block's records before its `@from` go out at once, the rest paced in
// real time, all blocks aligned at their `from` (each module has its own
// timer). The replay starts with the first client and goes to every client;
// a client first gets the open records, like the DLL's snapshot, then, like
// the DLL, the joins and the first 128 KiB of sends per sender sent so far
// between `history` and `live` records. Command
// lines from clients are printed. Open records carry an environment per
// block (peer = block number + 1), as the DLL does.
//
// Like the game: `--silent <name>` adds a channel of that name, opened last,
// without traffic (another cab end's screen); `--unnamed <name>` announces
// that channel as `?0x<id>`, as a hook injected after it was named does;
// `--instance <module>:<env>` announces an instance of that module in that
// environment (block i: i + 1, i from 0; silent channel j: 256 + j);
// `--switch <s>=<module>:<env>,...` after s seconds destroys the instances
// and announces these instead (another train loaded; empty: no cab);
// `--late` greets with `hook late` (injected after the cab loaded).
//
// usage: node tools/fake_hook.mjs <captures/session> --block <b>[@from] [--block ...] [--silent <name> ...] [--unnamed <name> ...] [--instance <module>:<env> ...] [--switch <s>=<module>:<env>,... ...] [--late] [--port 8765] [--speed 1]
//   then: simrail-cabview serve --hook 127.0.0.1:8765 --no-attach (cargo run -- serve ... in native/cabview-app)
import { createServer } from 'node:net';
import { parseArgs } from 'node:util';
import { encodeRecord, blockRecords, peerParts, peerOf } from '../src/tap.mjs';
import { pickBlock, blockStreams } from '../src/node/capture.mjs';

const { values: o, positionals: [dir] } = parseArgs({
  allowPositionals: true,
  options: { block: { type: 'string', multiple: true }, silent: { type: 'string', multiple: true, default: [] }, unnamed: { type: 'string', multiple: true, default: [] }, instance: { type: 'string', multiple: true, default: [] }, switch: { type: 'string', multiple: true, default: [] }, late: { type: 'boolean', default: false }, port: { type: 'string', default: '8765' }, speed: { type: 'string', default: '1' } },
});
if (!dir || !o.block) { console.error('usage: node tools/fake_hook.mjs <captures/session> --block <b>[@from] [--block ...] [--silent <name> ...] [--unnamed <name> ...] [--instance <module>:<env> ...] [--switch <s>=<module>:<env>,... ...] [--late] [--port 8765] [--speed 1]'); process.exit(1); }

const channels = [], envs = []; // channel id = index of its name
const channelId = (name, env) => { if (!channels.includes(name)) { channels.push(name); envs.push(env); } return channels.indexOf(name); };
const u32 = v => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, true); return b; };
const cat = (a, b) => { const out = new Uint8Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; };

// Hook records of one block, timer relative to `from`.
function hookRecords(recs, { from = 0n, index = 100, env = 0n } = {}) {
  const socks = new Map(); // sock -> { id, tag }
  const out = [], joined = new Set();
  const join = (id, peer, timer) => { if (!joined.has(`${id}:${peer}`)) { joined.add(`${id}:${peer}`); out.push({ sock: id, kind: 10, timer, peer, data: new Uint8Array() }); } };
  for (const r of recs) {
    if (r.kind === 8) { socks.set(r.sock, { id: channelId(new TextDecoder().decode(r.data), env), tag: peerParts(r.peer).tag }); continue; }
    const s = socks.get(r.sock);
    if (!s) continue;
    const timer = r.timer - from;
    if (r.kind === 3) { join(s.id, r.peer, timer); out.push({ sock: s.id, kind: 7, timer, peer: r.peer, data: cat(u32(s.tag), r.data) }); }
    else if (r.kind >= 5 && r.kind <= 7) {
      const target = r.kind === 6 ? 0 : peerParts(r.peer).tag; // capture send records: peer = target index / tag
      join(s.id, peerOf(s.tag, index), timer);
      out.push({ sock: s.id, kind: r.kind, timer, peer: peerOf(s.tag, index), data: cat(u32(target), r.data) });
    }
  }
  return out;
}

const all = o.block.flatMap((spec, i) => {
  const [b, from = '0'] = spec.split('@');
  const block = pickBlock(dir, b);
  const recs = hookRecords(blockRecords(blockStreams(dir, block)), { from: BigInt(from), index: 100 + i, env: BigInt(i + 1) });
  console.log(`${block}: ${recs.length} sends from ${from}`);
  return recs;
}).sort((a, b) => (a.timer < b.timer ? -1 : a.timer > b.timer ? 1 : 0));
o.silent.forEach((name, i) => { channels.push(name); envs.push(BigInt(0x100 + i)); });
const announced = channels.map((n, i) => (o.unnamed.includes(n) ? `?0x${i.toString(16)}` : n));
console.log(`channels: ${announced.map((n, i) => `${i}=${n}@${envs[i]}`).join(' ')}`);
// Instance records of the current train; --switch replaces them (destroyed, then new ids), like loading another train.
let nextId = 0, live = [];
const instanceRecords = specs => (live = specs.map(spec => {
  const [module, env] = spec.split(':');
  return { id: nextId++, rec: encodeRecord({ sock: 255, kind: 8, timer: 0n, peer: BigInt(nextId - 1), data: new TextEncoder().encode(`instance ${module} 0x${Number(env).toString(16)}`) }) };
})).map(i => i.rec);
instanceRecords(o.instance);
const switchTrain = specs => {
  const gone = live.map(i => encodeRecord({ sock: 255, kind: 2, timer: 0n, peer: BigInt(i.id), data: new Uint8Array() }));
  const buf = Buffer.concat([...gone, ...instanceRecords(specs)]);
  for (const c of clients) c.write(buf);
  console.log(`switched to ${specs.join(' ') || '(no cab)'}`);
};
for (const spec of o.switch) {
  const [s, list = ''] = spec.split('=');
  setTimeout(() => switchTrain(list.split(',').filter(Boolean)), Number(s) * 1000);
}

const clients = new Set();
const speed = Number(o.speed);
let started = false;
const history = [], headBytes = new Map(); // what a later client gets first
const write = recs => {
  if (!recs.length) return;
  for (const r of recs) {
    const key = `${r.sock}:${r.peer}`, n = headBytes.get(key) ?? 0;
    if (r.kind === 10 || n + r.data.length <= 128 << 10) { history.push(r); headBytes.set(key, n + (r.kind === 10 ? 0 : r.data.length)); }
  }
  const buf = Buffer.concat(recs.map(encodeRecord));
  for (const c of clients) c.write(buf);
};
const marker = text => encodeRecord({ sock: 255, kind: 8, timer: 0n, peer: 0n, data: new TextEncoder().encode(text) });
const start = () => {
  started = true;
  let i = all.findIndex(r => r.timer >= 0n);
  if (i < 0) i = all.length;
  write(all.slice(0, i));
  console.log(`${i} records at once, ${all.length - i} to follow`);
  const t0 = performance.now();
  const timer = setInterval(() => {
    const now = BigInt(Math.floor((performance.now() - t0) * speed));
    const batch = [];
    while (i < all.length && all[i].timer <= now) batch.push(all[i++]);
    write(batch);
    if (i >= all.length) { clearInterval(timer); console.log('done'); }
  }, 20);
};

createServer(c => {
  c.write(Buffer.concat([marker(o.late ? 'hook late' : 'hook'), ...announced.map((name, id) => encodeRecord({ sock: id, kind: 8, timer: 0n, peer: envs[id], data: new TextEncoder().encode(name) })), ...live.map(i => i.rec),
    marker('history'), ...history.map(encodeRecord), marker('live')]));
  clients.add(c);
  c.on('data', d => process.stdout.write(`command: ${d}`));
  c.on('error', () => {});
  c.on('close', () => clients.delete(c));
  if (!started) start();
}).listen(Number(o.port), '127.0.0.1', () => console.log(`fake hook on 127.0.0.1:${o.port}`));

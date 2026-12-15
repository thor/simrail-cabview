// Client for the proxy runtime DLL's stream (docs/bus-hook.md): prints every
// bus message of the running game, and can send commands.
//
// usage: node tools/hook_client.mjs [regex] [--port <port>] [--raw out.bin] [--cmd "<command>"]... [--once]
//   --port  default: the port the live hook published, else SIMRAIL_HOOK_PORT (8765)
//   regex   only lines matching it (channel, kind, peers, payload)
//   --raw   also append the raw record stream to a file (tap.mjs format)
//   --cmd   send a command after connecting (repeatable); `text:` payloads
//           are converted to hex: --cmd "send evc_dmi all text:hello"
//   --once  exit after the commands are sent and the snapshot is printed
// Commands: join <channel> <tag> | leave <channel> |
//   send <channel> <index|tag|all> <hex|text:...> | input <instance> <type> <x> <y>
import { connect } from 'node:net';
import { appendFileSync } from 'node:fs';
import { TapStreamParser, peerParts } from '../src/tap.mjs';
import { tagName } from '../src/host/bus.mjs';
import { findHook } from '../src/node/hook_discovery.mjs';

const argv = process.argv.slice(2);
const option = f => { const i = argv.indexOf(f); return i < 0 ? undefined : argv.splice(i, 2)[1]; };
const cmds = [];
for (let c; (c = option('--cmd')) !== undefined;) cmds.push(c);
const port = Number(option('--port') ?? findHook().port); // no --port: the live hook it published
const raw = option('--raw');
const once = argv.includes('--once') && argv.splice(argv.indexOf('--once'), 1);
const re = argv[0] ? new RegExp(argv[0]) : undefined;

// `text:` payload -> hex, so the DLL's line protocol stays hex only.
const toWire = cmd => cmd.replace(/^(send \S+ \S+ )text:(.*)$/, (_, head, text) => head + Buffer.from(text).toString('hex'));

const INSTANCES = 255;
const channels = new Map();
const KINDS = { 1: 'join', 2: 'leave', 5: 'send_to', 6: 'broadcast', 7: 'broadcast_tid', 8: 'open' };
const printable = b => b.every(c => c === 9 || c === 10 || c === 13 || (c >= 32 && c < 127));

function describe(r) {
  if (r.sock === INSTANCES && r.kind === 8 && /^hook( late)?$/.test(Buffer.from(r.data).toString())) return `${r.timer} ${Buffer.from(r.data)} in pid ${r.peer}`;
  // kind 8: `hook` / `hook late` (peer = pid) or `instance <module> 0x<env>` (peer = instance id)
  if (r.sock === INSTANCES) return `${r.timer} ${r.kind === 8 ? `${new TextDecoder().decode(r.data)} #${r.peer}` : `instance #${r.peer} destroyed`}`;
  if (r.kind === 8) {
    channels.set(r.sock, Buffer.from(r.data).toString());
    return `${r.timer} channel ${r.sock} = ${channels.get(r.sock)}`;
  }
  const { tag, index } = peerParts(r.peer);
  const dv = new DataView(r.data.buffer, r.data.byteOffset, r.data.byteLength);
  const target = r.data.length >= 4 ? dv.getUint32(0, true) : 0;
  const to = r.kind === 5 ? `#${target}` : r.kind === 7 ? tagName(target) : 'all';
  const payload = r.data.subarray(4);
  const shown = printable(payload) ? JSON.stringify(Buffer.from(payload).toString()) : Buffer.from(payload).toString('hex');
  return `${r.timer} ${channels.get(r.sock) ?? `#${r.sock}`} ${KINDS[r.kind] ?? r.kind} ${tagName(tag)}:${index} -> ${to} (${payload.length}) ${shown}`;
}

const parser = new TapStreamParser();
const socket = connect(port, '127.0.0.1', () => {
  for (const c of cmds) socket.write(toWire(c) + '\n');
  if (once) setTimeout(() => socket.destroy(), 300);
});
socket.on('data', chunk => {
  if (raw) appendFileSync(raw, chunk);
  for (const r of parser.push(chunk)) {
    const line = describe(r);
    if (!re || re.test(line)) console.log(line);
  }
});
socket.on('error', e => { console.error(`hook_client: ${e.message} (is the proxy DLL loaded? port ${port})`); process.exit(1); });
socket.on('close', () => process.exit(0));

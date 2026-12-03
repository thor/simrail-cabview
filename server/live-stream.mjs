// Live relay: follows a memtap session while memtap writes it and serves one
// block's received records as a tap-record stream, like the capture replay.
// memtap (tools/memtap.ps1) appends each ring block to <session>/ring_<block>.bin
// and saves its prologue to prologue_<block>.bin, so the relay only tails
// files and never touches the game.
//
// A client first gets the block's history at once (the prologue, then the
// ring file without the records it repeats from the prologue, and only the
// last pyscreen snapshot per socket), so a fresh guest catches up (schema,
// ETCS join burst and state), then the records as memtap appends them.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { records, TapStreamParser, peerParts } from '../src/tap.mjs';
import { isPyscreenSnapshot } from '../src/host/feed.mjs';
import { tagName } from '../src/host/bus.mjs';
import { captureBlocks } from '../src/node/capture.mjs';

const RECEIVED = new Set([1, 2, 3]); // join, leave, message
const OPEN = 8;
// Own tag of a module's sockets (docs/host-abi.md); other modules are pyscreen screens.
const MODULE_TAGS = { dmi: 'DMI_', evc: 'EVC_' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// The session to follow: `dir` itself if it holds blocks, else its newest
// subdirectory (memtap names sessions yyyyMMdd-HHmmss), or null.
export function liveSession(dir) {
  if (captureBlocks(dir).length) return dir;
  const sessions = readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
  return sessions.length ? join(dir, sessions.at(-1)) : null;
}

// The prologue, or undefined (not saved yet, or memtap is rewriting it).
const readPrologue = (session, block) => {
  try { return new Uint8Array(readFileSync(join(session, `prologue_${block}.bin`))); } catch { return undefined; }
};

// Blocks of a session: { block, tags (own tags from its open records), bytes, mtime }.
export function liveBlocks(session) {
  return captureBlocks(session).map(block => {
    let bytes = 0, mtime = 0;
    try { ({ size: bytes, mtimeMs: mtime } = statSync(join(session, `ring_${block}.bin`))); } catch {}
    const tags = new Set();
    for (const r of records(readPrologue(session, block) ?? new Uint8Array())) {
      if (r.kind === OPEN) tags.add(tagName(peerParts(r.peer).tag));
    }
    return { block, tags: [...tags], bytes, mtime };
  });
}

// The block to serve, or null: those whose address contains `block`, minus
// those whose open records show another module's tag; blocks known to carry
// the module's tag first, then the most recently written.
export function pickLiveBlock(session, { block, module } = {}) {
  const tag = module && (MODULE_TAGS[module] ?? 'DIS_');
  const hits = liveBlocks(session).filter(b => (!block || b.block.includes(block)) && (!tag || !b.tags.length || b.tags.includes(tag)));
  hits.sort((a, b) => (b.tags.includes(tag) - a.tags.includes(tag)) || b.mtime - a.mtime);
  return hits[0]?.block ?? null;
}

const sameRecord = (a, b) => a.sock === b.sock && a.kind === b.kind && a.peer === b.peer &&
  a.data.length === b.data.length && a.data.every((x, i) => x === b.data[i]);

// Received records of one block: the history in batches, then the live tail.
// The stream ends when `superseded()` says another block took over (cab
// reloaded, new memtap session) and the ring file has stopped growing.
//   history: bytes of the ring file to replay at most (from its end)
//   idle:    ms without growth before superseded() is asked
export async function* liveTapStream(session, block, { signal, superseded = () => false, poll = 30, idle = 3000, history = 32 << 20, batch = 2000 } = {}) {
  let pro = readPrologue(session, block);
  for (let i = 0; !pro && i < 20; i++) { await sleep(50); pro = readPrologue(session, block); }

  // The ring repeats the prologue until it wraps: drop ring records older than
  // the prologue's last one, and those at its last timer it already holds.
  const head = [];
  let last = -1n, seen = [];
  for (const r of pro ? records(pro) : []) {
    if (!RECEIVED.has(r.kind) || r.timer < last) continue;
    if (r.timer > last) { last = r.timer; seen = []; }
    seen.push(r);
    head.push(r);
  }
  const fresh = r => {
    if (r.timer < last) return false;
    if (r.timer === last) {
      const i = seen.findIndex(s => sameRecord(s, r));
      if (i >= 0) { seen.splice(i, 1); return false; }
    } else { last = r.timer; seen = []; }
    return true;
  };

  const fh = await open(join(session, `ring_${block}.bin`), 'r');
  try {
    const parser = new TapStreamParser();
    let pos = Math.max(0, (await fh.stat()).size - history);
    const read = async () => {
      const size = (await fh.stat()).size;
      if (size <= pos) return null;
      const buf = new Uint8Array(size - pos);
      const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
      pos += bytesRead;
      return parser.push(buf.subarray(0, bytesRead)).filter(r => RECEIVED.has(r.kind) && fresh(r));
    };

    // Snapshots are full state: the history only needs the last one per socket.
    const past = [...head, ...(await read() ?? [])];
    const lastSnapshot = new Map();
    past.forEach((r, i) => isPyscreenSnapshot(r) && lastSnapshot.set(r.sock, i));
    const keep = new Set(lastSnapshot.values());
    const catchUp = past.filter((r, i) => !isPyscreenSnapshot(r) || keep.has(i));
    for (let i = 0; i < catchUp.length; i += batch) yield catchUp.slice(i, i + batch);

    let grew = Date.now(), asked = 0;
    while (!signal?.aborted) {
      const recs = await read();
      if (recs) grew = Date.now();
      if (recs?.length) yield recs;
      else if (Date.now() - grew > idle && Date.now() - asked > 1000) {
        asked = Date.now();
        if (superseded()) return;
      }
      await sleep(poll);
    }
  } finally {
    await fh.close();
  }
}

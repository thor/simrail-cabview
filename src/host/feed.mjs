// Feeding tap records (src/tap.mjs) into a running screen. Environment-neutral.
// The records come from a capture file (Node), the capture stream (browser)
// or, later, a live memtap relay; whatever produces them goes through
// Feed.push(), which only queues: the guest receives them when the host loop
// pumps (src/host/loop.mjs), never from inside push().
import { peerParts } from '../tap.mjs';

const RECEIVED = new Set([1, 2, 3]); // join, leave, message

// pyscreen snapshot (type 2): full state, so older ones can be skipped.
export const isPyscreenSnapshot = r =>
  r.kind === 3 && r.data.length >= 4 &&
  (r.data[0] | r.data[1] << 8 | r.data[2] << 16 | r.data[3] << 24) === 2;

// Received events (joins, leaves, messages) of a record sequence, e.g.
// blockRecords() of one capture block, in order. Snapshots recorded before
// `from` (ms) are skipped; everything else (the schema) is kept.
export function* receivedRecords(records, { from = 0 } = {}) {
  from = BigInt(from);
  for (const r of records) {
    if (!RECEIVED.has(r.kind)) continue;
    if (r.timer < from && isPyscreenSnapshot(r)) continue;
    yield r;
  }
}

// Queues records on the socket they were recorded on (the guest opens its
// sockets in the same order as in the game, so handles match).
export class Feed {
  delivered = 0;
  dropped = 0;

  constructor(base) { this.base = base; }

  // Returns false (dropped) for records that aren't received events or whose
  // socket the guest hasn't opened.
  push(r) {
    const ok = RECEIVED.has(r.kind) && this.base.inject(r.sock, { kind: r.kind, ...peerParts(r.peer), data: r.data });
    ok ? this.delivered++ : this.dropped++;
    return ok;
  }
}

// Records on their recorded timeline, drained by the host loop: call
// deliverUntil(t, feed) each tick (e.g. from step()'s beforeFrame) with the
// recorded time t. Used by the mirror; works for any record list.
export class Timeline {
  constructor(records) {
    this.records = [...records];
    this.next = 0;
  }

  get start() { return Number(this.records[0]?.timer ?? 0); }
  get end() { return Number(this.records.at(-1)?.timer ?? 0); }
  get done() { return this.next >= this.records.length; }

  // Push records with timer <= t; returns how many.
  deliverUntil(t, feed) {
    let n = 0;
    for (; this.next < this.records.length && Number(this.records[this.next].timer) <= t; this.next++, n++) {
      feed.push(this.records[this.next]);
    }
    return n;
  }
}

// One record at a time, as fast as possible (probe): the clock follows the
// recorded timer (anchored at the first record, so guest delay timers fire
// in between rather than through the gap), each record is pumped right away,
// and frame() runs after every `every` messages. Leaves are skipped. Stops
// after `limit` messages; returns the count sent.
export function replay(records, { feed, clock, frame = () => {}, limit = 200, every = 10 }) {
  let sent = 0, origin;
  for (const r of records) {
    if (r.kind === 2) continue;
    origin ??= clock.now() - Number(r.timer);
    clock.set(origin + Number(r.timer));
    feed.push(r);
    feed.base.pump();
    if (r.kind === 3 && ++sent % every === 0) frame();
    if (sent >= limit) return sent;
  }
  return sent;
}

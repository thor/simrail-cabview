// Replay recorded bus traffic (tap capture streams) into a loaded screen.
// Environment-neutral: the caller supplies the stream bytes.
import { records } from './tapfile.mjs';

const SNAPSHOT = 2; // pyscreen type 2; snapshots before `from` are skipped

// Received events (joins, leaves, messages) of one capture block in recorded
// order; the ring repeats the prologue, so records that go back in time are dropped.
export function* receivedRecords(streams) {
  let last = -1n;
  for (const stream of streams) {
    for (const r of records(stream)) {
      if (r.timer < last || r.kind < 1 || r.kind > 3) continue;
      last = r.timer;
      yield r;
    }
  }
}

const inject = (base, r) => base.inject(r.sock, { kind: r.kind, tag: Number(r.peer & 0xffffffffn), index: Number(r.peer >> 32n), data: r.data });

// streams: Uint8Array[] in order (prologue/ring files of one session).
// Delivers joins and messages to the socket handle they were recorded on (the
// guest must open its sockets in the same order as in the game), with the
// clock following the recorded timer, and calls frame() after every
// `every` messages. Stops after `limit` messages. Returns the count sent.
// For screens that need frames on their own timeline (dmi), use TimedReplay.
export function replay(streams, { base, clock, frame = () => {}, limit = 200, every = 10, from = 0 }) {
  let sent = 0, origin;
  for (const r of receivedRecords(streams)) {
    if (r.kind === 2) continue;
    const type = r.data.length >= 4 ? new DataView(r.data.buffer, r.data.byteOffset, 4).getUint32(0, true) : -1;
    if (r.timer < BigInt(from) && r.kind === 3 && type === SNAPSHOT) continue;
    // Recorded timers are game uptime; anchor the first delivered record at
    // the current time so guest timers don't fire through the gap first.
    origin ??= clock.now() - Number(r.timer);
    clock.set(origin + Number(r.timer));
    inject(base, r);
    base.pump();
    if (r.kind === 3 && ++sent % every === 0) frame();
    if (sent >= limit) return sent;
  }
  return sent;
}

// Replays a capture on its recorded timeline while the host runs its own
// frame loop: call deliverUntil(t) each tick with the recorded time t to
// queue every record up to t (the host's pump() hands them to the guest).
// The same works for live traffic relayed from the game.
export class TimedReplay {
  constructor(streams) {
    this.records = [...receivedRecords(streams)];
    this.next = 0;
  }

  get start() { return Number(this.records[0]?.timer ?? 0); }
  get end() { return Number(this.records.at(-1)?.timer ?? 0); }
  get done() { return this.next >= this.records.length; }

  // Queue records with timer <= t into base; returns how many.
  deliverUntil(t, base) {
    let n = 0;
    for (; this.next < this.records.length && Number(this.records[this.next].timer) <= t; this.next++, n++) {
      inject(base, this.records[this.next]);
    }
    return n;
  }
}

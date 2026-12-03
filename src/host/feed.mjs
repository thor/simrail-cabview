// Feeding tap records (src/tap.mjs) into a running screen. The same records
// come from a capture file (Node), the capture stream (server) or, later, a
// live memtap relay; whatever produces them, a FeedPlayer applies them.
import { SOCKET_EVENT } from './base.mjs';

const DELIVERED = new Set([SOCKET_EVENT.JOIN, SOCKET_EVENT.LEAVE, SOCKET_EVENT.MESSAGE]);

export class FeedPlayer {
  delivered = 0;
  dropped = 0;

  // sockets: base.sockets; onTimer(timer): optional, e.g. ManualClock.set.
  constructor(sockets, { onTimer } = {}) {
    this.sockets = sockets;
    this.onTimer = onTimer;
  }

  // Record sockets are the guest's socket handles in open order, as in the
  // instrumented module. Returns false if the socket is unknown (dropped),
  // else 'delivered' or 'queued' until the guest asks for the next event.
  push(record) {
    if (!DELIVERED.has(record.kind)) return false;
    this.onTimer?.(record.timer);
    const r = this.sockets.deliver(record.sock, record.kind, record.peer, record.data);
    r ? this.delivered++ : this.dropped++;
    return r;
  }
}

// pyscreen snapshot (type 2): full state, so older ones can be skipped.
export const isPyscreenSnapshot = r =>
  r.kind === SOCKET_EVENT.MESSAGE && r.data.length >= 4 &&
  (r.data[0] | r.data[1] << 8 | r.data[2] << 16 | r.data[3] << 24) === 2;

// Capture records in replay order: drops records whose timer goes back
// (prologue/ring overlap) and skippable records (snapshots) before `from`.
export function* replayable(records, { from = 0n, skippable = isPyscreenSnapshot } = {}) {
  from = BigInt(from);
  let last = -1n;
  for (const r of records) {
    if (r.timer < last) continue;
    last = r.timer;
    if (r.timer < from && skippable(r)) continue;
    yield r;
  }
}

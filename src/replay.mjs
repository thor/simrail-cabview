// Replay recorded bus traffic (tap capture streams) into a loaded screen.
// Environment-neutral: the caller supplies the stream bytes.
import { records } from './tapfile.mjs';

const SNAPSHOT = 2; // pyscreen type 2; snapshots before `from` are skipped

// streams: Uint8Array[] in order (prologue/ring files of one session).
// Delivers joins and messages to the socket handle they were recorded on (the
// guest must open its sockets in the same order as in the game), with the
// clock following the recorded timer, and calls frame() after every
// `every` messages. Stops after `limit` messages. Returns the count sent.
export function replay(streams, { base, clock, frame = () => {}, limit = 200, every = 10, from = 0 }) {
  let sent = 0, last = -1n, origin;
  for (const stream of streams) {
    for (const r of records(stream)) {
      if (r.timer < last || (r.kind !== 1 && r.kind !== 3)) continue;
      last = r.timer;
      const type = r.data.length >= 4 ? new DataView(r.data.buffer, r.data.byteOffset, 4).getUint32(0, true) : -1;
      if (r.timer < BigInt(from) && r.kind === 3 && type === SNAPSHOT) continue;
      // Recorded timers are game uptime; anchor the first delivered record at
      // the current time so guest timers don't fire through the gap first.
      origin ??= clock.now() - Number(r.timer);
      clock.set(origin + Number(r.timer));
      base.inject(r.sock, { kind: r.kind, tag: Number(r.peer & 0xffffffffn), index: Number(r.peer >> 32n), data: r.data });
      base.pump();
      if (r.kind === 3 && ++sent % every === 0) frame();
      if (sent >= limit) return sent;
    }
  }
  return sent;
}

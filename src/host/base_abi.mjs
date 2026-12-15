// simrail_base_v1: files, timers, bus sockets and quit. Environment-neutral;
// everything outside the guest is injected:
//   files: { read(path) -> Uint8Array | undefined, write?(path, bytes) }
//   clock: { now() -> ms, schedule(ms, callback) -> { cancel() } }  (timers.mjs)
//   bus:   { join(channel, tag, onEvent) -> Endpoint }               (bus.mjs)
//   log(text), onQuit()
//
// Bus events are queued per socket and handed to the guest by pump(), never
// from inside another guest's call, so guests are not re-entered.
import { KIND } from './bus.mjs';

// Per-socket queue limit; beyond it the oldest events are dropped (a guest
// that stopped receiving must not grow a live feed's queue forever).
export const QUEUE_LIMIT = 4096;

// Sockets whose messages the guest reads once per frame: a second message
// before the next frame would hide the first. 36wed's `io` (cab inputs; a
// button press lasts one or two messages) is sent once per game frame, so
// pump() runs a frame between two of them (docs/protocol-pyscreen.md).
const ONE_PER_FRAME = new Set(['io']);

export class BaseAbi {
  constructor(guest, { files, clock, bus, log = () => {}, onQuit = () => {} }) {
    Object.assign(this, { guest, files, clock, bus, log, onQuit });
    this.sockets = new Map(); // handle -> { name, tag, endpoint, queue, pending }
    this.nextSocket = 1;
    this.quitRequest = undefined; // Futures the game would resolve on shutdown
    this.quitFuture = undefined;
    this.quitCalled = false;
    this.toCancel = [];
    this.dropped = 0; // events dropped at QUEUE_LIMIT
  }

  // Host-initiated shutdown (call from the host loop, not from an import):
  // resolve the quit future, cancel pending receives, leave the bus.
  // What the game does here exactly is unverified.
  shutdown() {
    this.quitFuture?.resolve();
    for (const s of this.sockets.values()) {
      s.endpoint.leave();
      s.pending?.cancel();
    }
    this.sockets.clear();
  }

  get imports() {
    const g = this.guest;
    return {
      debug_print: (ptr, len) => this.log(g.str(ptr, len)),
      get_timer: () => BigInt(Math.round(this.clock.now())),

      // Returns a guest-allocated copy of the file (the guest frees it) and
      // writes its length at out, or returns 0 if there is no such file.
      read_file: (ptr, len, out) => {
        const data = this.files.read(g.str(ptr, len));
        if (!data) return 0;
        const buf = g.copyIn(data);
        g.view().setUint32(out, data.length, true);
        return buf;
      },
      write_file: (ptr, len, data, size) => {
        this.files.write?.(g.str(ptr, len), g.copyOut(data, size));
        return 0;
      },

      delay: (ms, fn, cancel, ful) => {
        const future = g.future(fn, cancel, ful);
        this.clock.schedule(ms, () => future.resolve());
      },
      on_quit_request: (fn, cancel, ful) => { this.quitRequest = g.future(fn, cancel, ful); },
      on_quit: (fn, cancel, ful) => { this.quitFuture = g.future(fn, cancel, ful); },
      quit: () => { this.quitCalled = true; this.onQuit(); },

      open_socket: (ptr, len, tag) => this.open(g.str(ptr, len), tag),
      // A pending receive is cancelled in the next pump(), not inside this import.
      socket_close: h => {
        const s = this.sockets.get(h);
        if (!s) return;
        s.endpoint.leave();
        if (s.pending) this.toCancel.push(s.pending);
        s.pending = undefined;
        this.sockets.delete(h);
      },
      socket_receive: (h, fn, cancel, ful) => {
        const s = this.sockets.get(h);
        if (s) s.pending = g.future(fn, cancel, ful);
      },
      socket_broadcast: (h, data, len) => this.sockets.get(h)?.endpoint.broadcast(g.copyOut(data, len)),
      socket_broadcast_tid: (h, tag, data, len) => this.sockets.get(h)?.endpoint.broadcastTag(tag, g.copyOut(data, len)),
      socket_send_to: (h, index, data, len) => this.sockets.get(h)?.endpoint.sendTo(index, g.copyOut(data, len)),
    };
  }

  open(name, tag) {
    const handle = this.nextSocket++;
    const s = { name, tag, queue: [], pending: undefined };
    this.sockets.set(handle, s);
    s.endpoint = this.bus.join(name, tag, event => this.queue(s, event));
    return handle;
  }

  queue(s, event) {
    if (s.queue.length >= QUEUE_LIMIT) { s.queue.shift(); this.dropped++; }
    s.queue.push(event);
  }

  // Queue an event { kind, tag, index, data } on a socket directly (feeds).
  // Never calls the guest; pump() delivers it. Returns false if there is no
  // such socket.
  inject(handle, event) {
    const s = this.sockets.get(handle);
    if (s) this.queue(s, event);
    return !!s;
  }

  // Deliver queued bus events while the guest has a receive pending.
  // fn(fulfiller, kind, peer_lo = tag, peer_hi = index, data, len). A message's
  // data is an alloc_mem block the guest takes over and free()s itself
  // (callback_fulfill_socket_receive ends with free(data)); freeing it here too
  // corrupts the guest heap. Joins and leaves carry no data (0, 0).
  // `ui` (UiAbi, set by loadScreen) runs the frames of ONE_PER_FRAME sockets.
  pump() {
    let delivered = 0;
    for (const f of this.toCancel.splice(0)) { f.cancel(); delivered++; }
    for (const s of this.sockets.values()) {
      const perFrame = this.ui && ONE_PER_FRAME.has(s.name);
      while (s.pending && s.queue.length) {
        const message = s.queue[0].kind === KIND.MESSAGE;
        if (message && perFrame) {
          if (s.frame === this.ui.frames) this.ui.frame();
          s.frame = this.ui.frames;
          if (!s.pending) break;
        }
        const { kind, tag, index, data } = s.queue.shift();
        const future = s.pending;
        s.pending = undefined;
        const bytes = data ?? new Uint8Array();
        const ptr = message ? this.guest.copyIn(bytes) : 0;
        future.resolve(kind, tag >>> 0, index >>> 0, ptr, message ? bytes.length : 0);
        delivered++;
      }
    }
    return delivered;
  }

  // Largest per-socket queue, for feeds that must wait for the loop to drain.
  queued() {
    let n = 0;
    for (const s of this.sockets.values()) n = Math.max(n, s.queue.length);
    return n;
  }

  socketByName(name) {
    for (const [handle, s] of this.sockets) if (s.name === name) return handle;
  }
}

export { KIND };

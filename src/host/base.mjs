// simrail_base_v1: files, clock, timers and bus sockets. Environment-neutral;
// the environment is injected:
//   files: FileSource { read(path) -> Uint8Array | null, write?(path, bytes) }
//          read is synchronous, as the guest expects.
//   clock: Clock { now() -> bigint milliseconds }
//   bus:   { onOpen?(handle, name, tag), onSend?(handle, { kind: 'to' | 'broadcast_tid' | 'broadcast', tid }, bytes) }
//          (bytes is a copy). Inbound traffic goes through sockets.deliver().
//   log:   (text) -> void, for debug_print.
import { Callback } from './module.mjs';

export const SOCKET_EVENT = { JOIN: 1, LEAVE: 2, MESSAGE: 3 };
const INBOX_LIMIT = 4096; // per socket; oldest events are dropped beyond this

// The tag argument of open_socket is a big-endian 4-char client id (DIS_, EVC_...).
const tagName = tag => String.fromCharCode((tag >>> 24) & 255, (tag >>> 16) & 255, (tag >>> 8) & 255, tag & 255);

export function baseImports({ files, clock, bus = {}, log = () => {} }) {
  let guest;
  const sockets = new Map(); // handle -> { handle, name, tag, receive: Callback }
  const timers = [];         // { due: bigint, callback: Callback }
  const quitRequest = new Callback(), quit = new Callback();
  let nextSocket = 1, pumping = false;

  // Deliver queued events. Not re-entrant: an event delivered while the
  // guest is already handling one waits for the outer pump loop.
  function pump() {
    if (pumping) return;
    pumping = true;
    try {
      for (let busy = true; busy;) {
        busy = false;
        for (const s of sockets.values()) {
          while (s.receive.pending && s.inbox.length) {
            const { kind, peer, data } = s.inbox.shift();
            const buf = guest.copyIn(data);
            try {
              s.receive.fire(guest, kind, Number(BigInt.asUintN(32, peer)), Number(BigInt.asUintN(64, peer) >> 32n), buf, data.length);
            } finally {
              guest.free(buf);
            }
            busy = true;
          }
        }
      }
    } finally {
      pumping = false;
    }
  }

  const imports = {
    debug_print: (ptr, len) => log(guest.string(ptr, len), ptr, len),
    get_timer: () => clock.now(),

    // Host-allocated (alloc_mem) copy of the file, or 0 if missing; the
    // length goes to out. The guest copies the data and frees it.
    read_file: (ptr, len, out) => {
      const data = files.read(guest.string(ptr, len));
      if (!data) return 0;
      const buf = guest.copyIn(data);
      guest.setU32(out, data.length);
      return buf;
    },
    write_file: (ptr, len, data, size) => {
      files.write?.(guest.string(ptr, len), guest.view(data, size).slice());
      return 0;
    },

    delay: (ms, fn, cancel, fulfiller) => {
      const callback = new Callback();
      callback.set(fn, cancel, fulfiller);
      timers.push({ due: clock.now() + BigInt(ms), callback });
    },
    on_quit_request: (fn, cancel, fulfiller) => quitRequest.set(fn, cancel, fulfiller),
    on_quit: (fn, cancel, fulfiller) => quit.set(fn, cancel, fulfiller),

    open_socket: (ptr, len, tag) => {
      const handle = nextSocket++;
      const s = { handle, name: guest.string(ptr, len), tag: tagName(tag), receive: new Callback(), inbox: [] };
      sockets.set(handle, s);
      bus.onOpen?.(handle, s.name, s.tag);
      return handle;
    },
    socket_receive: (sock, fn, cancel, fulfiller) => sockets.get(sock)?.receive.set(fn, cancel, fulfiller),
    socket_send_to: (sock, tid, data, len) => { bus.onSend?.(sock, { kind: 'to', tid }, guest.view(data, len).slice()); return 0; },
    socket_broadcast_tid: (sock, tid, data, len) => { bus.onSend?.(sock, { kind: 'broadcast_tid', tid }, guest.view(data, len).slice()); return 0; },
    socket_broadcast: (sock, data, len) => { bus.onSend?.(sock, { kind: 'broadcast', tid: null }, guest.view(data, len).slice()); return 0; },
  };

  return {
    namespace: 'simrail_base_v1',
    bind(g) { guest = g; return imports; },

    sockets: {
      list: () => [...sockets.values()],
      byName: name => [...sockets.values()].find(s => s.name === name),
      // Queue one bus event for a socket and hand queued events to the guest
      // while it has a receive pending (it re-registers from inside the
      // callback). kind: SOCKET_EVENT; peer: client id. Returns false if the
      // socket is unknown, 'delivered' or 'queued' otherwise.
      deliver(handle, kind, peer, data = new Uint8Array()) {
        const s = sockets.get(handle);
        if (!s) return false;
        if (s.inbox.length >= INBOX_LIMIT) s.inbox.shift();
        s.inbox.push({ kind, peer: BigInt(peer), data });
        pump();
        return s.inbox.length ? 'queued' : 'delivered';
      },
      pump,
    },

    timers: {
      get pending() { return timers.length; },
      // Fire delay() callbacks due at `now` in due order (now = null: all).
      fireDue(now = clock.now()) {
        const due = timers.filter(t => now === null || t.due <= now).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
        for (const t of due) timers.splice(timers.indexOf(t), 1);
        for (const t of due) t.callback.fire(guest);
        return due.length;
      },
    },

    quit: { request: () => quitRequest.fire(guest), quit: () => quit.fire(guest) },

    // Cancel every pending callback (cancel_fn), e.g. before dropping the module.
    dispose() {
      for (const s of sockets.values()) { s.receive.cancel(guest); s.inbox.length = 0; }
      for (const t of timers.splice(0)) t.callback.cancel(guest);
      quitRequest.cancel(guest);
      quit.cancel(guest);
    },
  };
}

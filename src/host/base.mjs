// simrail_base_v1: files, clock, timers and bus sockets. Environment-neutral;
// the environment is injected:
//   files: FileSource { read(path) -> Uint8Array | null, write?(path, bytes) }
//          read is synchronous, as the guest expects.
//   clock: Clock { now() -> bigint milliseconds }
//   bus:   { onOpen?(handle, name, tag), onSend?(handle, tid | null, bytes) }
//          (bytes is a copy). Inbound traffic goes through sockets.deliver().
//   log:   (text) -> void, for debug_print.
import { Callback } from './module.mjs';

export const SOCKET_EVENT = { JOIN: 1, LEAVE: 2, MESSAGE: 3 };

// The tag argument of open_socket is a big-endian 4-char client id (DIS_, EVC_...).
const tagName = tag => String.fromCharCode((tag >>> 24) & 255, (tag >>> 16) & 255, (tag >>> 8) & 255, tag & 255);

export function baseImports({ files, clock, bus = {}, log = () => {} }) {
  let guest;
  const sockets = new Map(); // handle -> { handle, name, tag, receive: Callback }
  const timers = [];         // { due: bigint, callback: Callback }
  const quitRequest = new Callback(), quit = new Callback();
  let nextSocket = 1;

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
      const s = { handle, name: guest.string(ptr, len), tag: tagName(tag), receive: new Callback() };
      sockets.set(handle, s);
      bus.onOpen?.(handle, s.name, s.tag);
      return handle;
    },
    socket_receive: (sock, fn, cancel, fulfiller) => sockets.get(sock)?.receive.set(fn, cancel, fulfiller),
    socket_send_to: (sock, tid, data, len) => { bus.onSend?.(sock, tid, guest.view(data, len).slice()); return 0; },
    socket_broadcast_tid: (sock, tid, data, len) => { bus.onSend?.(sock, tid, guest.view(data, len).slice()); return 0; },
    socket_broadcast: (sock, data, len) => { bus.onSend?.(sock, null, guest.view(data, len).slice()); return 0; },
  };

  return {
    namespace: 'simrail_base_v1',
    bind(g) { guest = g; return imports; },

    sockets: {
      list: () => [...sockets.values()],
      byName: name => [...sockets.values()].find(s => s.name === name),
      // Hand one bus event to the guest's pending receive on a socket.
      // kind: SOCKET_EVENT; peer: bigint client id. Returns false if the
      // socket is unknown or nothing is waiting.
      deliver(handle, kind, peer, data = new Uint8Array()) {
        const s = sockets.get(handle);
        if (!s?.receive.pending) return false;
        const buf = guest.copyIn(data);
        try {
          s.receive.fire(guest, kind, Number(BigInt.asUintN(32, peer)), Number(BigInt.asUintN(64, peer) >> 32n), buf, data.length);
        } finally {
          guest.free(buf);
        }
        return true;
      },
    },

    timers: {
      get pending() { return timers.length; },
      // Fire delay() callbacks that are due at `now` (all of them with now = Infinity-like null).
      fireDue(now = clock.now()) {
        const due = timers.filter(t => now === null || t.due <= now);
        for (const t of due) timers.splice(timers.indexOf(t), 1);
        for (const t of due) t.callback.fire(guest);
        return due.length;
      },
    },

    quit: { request: () => quitRequest.fire(guest), quit: () => quit.fire(guest) },
  };
}

# Host ABI (`simrail_base_v1`, `simrail_ui_v1`)

What a SimRail screen module imports from its host and how this project
implements it (`src/host/base_abi.mjs`, `src/host/ui_abi.mjs`). Facts marked
as verified were confirmed against module code (WAT of the `callback_*` glue)
and by running the modules.

## Exports and start-up

Modules export `memory`, `_initialize()`, `init()`, `alloc_mem(n)`,
`free_mem(p)` and `__indirect_function_table`. Call `_initialize()` then
`init()` (`Guest.start()`).

## Callbacks

Callbacks are one-shot futures registered as `(fn, cancel_fn, fulfiller)`:
`fn` and `cancel_fn` are function-table indices, and `fulfiller` is passed back
as the first argument. The module registers a new one after each call (often
from inside the callback, so clear the slot before calling). `cancel_fn` tells
the guest the future will never complete; skip it when the index is 0.

## Imports

| Import | Signature | Meaning |
|---|---|---|
| `debug_print` | `(ptr, len)` | log string |
| `get_timer` | `() -> i64` | milliseconds (the host's clock) |
| `read_file` | `(path_ptr, path_len, out_len) -> ptr` | synchronous. Host `alloc_mem`s a copy of the file, writes its length at `out_len` and returns the pointer, or 0 if missing. **The guest frees it** |
| `write_file` | `(path_ptr, path_len, data_ptr, data_len) -> i32` | accepted in-game, but nothing reaches disk |
| `delay` | `(ms, fn, cancel, fulfiller)` | one-shot timer; must fire. `dmi` re-arms a 250 ms timer, `evc` 100/500 ms ticks; `traxx_renderer` doesn't use it |
| `on_quit_request` / `on_quit` | `(fn, cancel, fulfiller)` | futures the host holds; `on_quit` is registered on the first frame |
| `quit` | `()` | guest asks to stop |
| `open_socket` | `(name_ptr, name_len, tag) -> handle` | join a bus channel. `tag` is a big-endian 4-char client id: `DIS_` (pyscreen), `PNL_` (io), `DMI_`, `EVC_`, `SRV_` (evc's ORserver) |
| `socket_close` | `(sock)` | leave; a pending receive is cancelled |
| `socket_receive` | `(sock, fn, cancel, fulfiller)` | `fn(fulfiller, kind, peer_lo, peer_hi, data, len)`: kind 1 = join, 2 = leave, 3 = message. **peer_lo = peer tag, peer_hi = peer index** (`JoinNotification {u32 tag; u32 index}`; a capture's peer `0x1_5352435F` is `SRC_` #1). For messages the host `alloc_mem`s `data` and **the guest frees it** (`callback_fulfill_socket_receive` ends with `free(data)`). Joins/leaves pass `(0, 0)` |
| `socket_send_to` | `(sock, index, data, len)` | to the peer with that index (from its join) |
| `socket_broadcast_tid` | `(sock, tag, data, len)` | to every peer that joined with that tag |
| `socket_broadcast` | `(sock, data, len)` | to every other peer on the channel |
| `texture_create` | `(w, h, rgba_ptr) -> id` | RGBA8 upload; copy the pixels during the call, the guest frees them |
| `texture_destroy` | `(id)` | |
| `present` | `(ImDrawData*)` | wasm32 ImGui layout, see `src/imgui_draw.mjs` |
| `on_present_request` | `(fn, cancel, fulfiller)` | per-frame callback; resolving it makes the guest draw and call `present` |
| `on_input_event` | `(fn, cancel, fulfiller)` | `fn(fulfiller, u32 type, f32 x, f32 y)`: **type 0 = press, 2 = move, 1 = release**; x, y **normalized 0..1, y up** (the DMI maps to 640x480 with `y = (1 - y) * 480`) |
| `set_volume` / `set_brightness` | `(f32)` | brightness follows `screen_brightness` |
| `sound_create` / `source_create` | `(i32, i32) -> i32` | accepted, not played (return non-zero ids); `dmi` creates four sounds |
| `sound_destroy` / `source_destroy` | `(i32)` / `(i32, i32)` | |

## Verified pitfalls

- **Double free**: freeing a received message after the callback corrupts the
  guest heap (the DMI crashed in `dlmalloc` during `parseData` after ~50
  messages; `traxx_renderer` replays were silently affected).
- **Re-entrancy**: deliver bus events only from the host loop
  (`BaseAbi.pump()`), never from inside another guest's import call.
- **Peer split**: lo = tag, hi = index. The DMI only accepts a peer whose tag
  is `EVC_`, so the tag must arrive in `peer_lo`.

## Draw data

- One texture (the atlas) for everything; its id changes on every rebuild, and
  `present` is not called on the frame where a rebuilt atlas is swapped in.
- Bitmap quads from `draw_image` carry **negated UVs** (`uv = -atlas_uv`);
  fonts and solid fills use normal UVs. Sample at `abs(uv)` with straight (not
  premultiplied) alpha. (Clamping the negative UVs to texel (0,0) is why bitmaps
  were once missing; the atlas flags were fine.)
- The E186 atlas is 1141x7336, so GPUs need `MAX_TEXTURE_SIZE >= 8192`, and
  WebGL needs `highp` UVs to hit the right texel rows.

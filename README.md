# simrail-cabview

Goal: show SimRail's in-cab displays (HMI, ETCS DMI, radios) on a tablet by
running the game's own screen modules in a browser, fed with live data from
the game.

Nothing from SimRail is copied into this repo. Tools load the `.wasm` modules
and assets from your local install at runtime.

## Layout

| Path | What |
|---|---|
| `src/probe.mjs` | Boots one screen module in Node with an experimental host and logs every host call |
| `tools/wasm_iface.py` | Lists a module's imports (with signatures) and exports |
| `tools/wasm_names.py` | Greps a module's debug function names (`name` section) |
| `tools/pe_exports.py` | Lists a native DLL's exports |

```powershell
node src/probe.mjs "<SimRail>\SimRail_Data\StreamingAssets\screens\traxx_renderer.wasm"
# env: SIMRAIL_SCREENS=<screens dir>  FRAMES=<n>  SEND_EMPTY=1  TIMER_SCALE=<units/s>
python -I tools/wasm_iface.py <module.wasm>
python -I tools/wasm_names.py <module.wasm> "<regex>"
```

## What we know so far

### Architecture

- Each display is a C/C++ WebAssembly module in `StreamingAssets/screens/`,
  run by wasmtime inside `Plugins/x86_64/libsimrailwasmruntime.dll`.
- Modules draw with **Dear ImGui** behind a portable `UiPlatform` layer
  (`draw_line`, `draw_image`, `draw_text`, ...). The host has DX11/DX12/Unity
  renderers, so `present()` most likely hands over ImGui-style draw data
  (triangles + texture IDs), not a pixel buffer.
- Modules talk over a **message bus** of named sockets. Unity is just another
  participant (`BusRouter_createSocket`, `BusSocket_broadcast/sendTo/receive`).

| Module | Sockets | Notes |
|---|---|---|
| `traxx_renderer` (E186), `36wed`, `dragon2` | `pyscreen`, `io` | |
| `en76_renderer`, `en96_renderer`, `pendolino`, `cd_163` | `pyscreen` | |
| `koliber`, `radio_vo67` | `pyscreen` | radios |
| `dmi` | `evc_dmi` | ETCS display; files from `screens/etcs/` |
| `evc` | `evc_sim`, `evc_logging` | ETCS logic, no UI; Open Rails ETCS interface (`orts_start`) |

`pyscreen` is the same data source SimRailConnect exposes as "Pyscreen" telemetry.

### Host ABI (`simrail_base_v1`, `simrail_ui_v1`)

Exports: `memory`, `_initialize()`, `init()`, `alloc_mem(n)`, `free_mem(p)`,
`__indirect_function_table`. Call `_initialize()` then `init()`.

Callbacks are one-shot futures: `(fn, cancel_fn, fulfiller)` where `fn` and
`cancel_fn` are function-table indices and `fulfiller` is passed back as the
first argument. Modules re-register after each call.

| Import | Signature | Observed meaning |
|---|---|---|
| `debug_print` | `(ptr, len)` | log string |
| `get_timer` | `() -> i64` | clock (unit unconfirmed) |
| `read_file` | `(path_ptr, path_len, out) -> i32` | host `alloc_mem`s the file, writes `{u32 ptr, u32 len}` at `out`, returns **0 = ok**. On failure write `{0,0}` and return non-zero, because the guest frees `out->ptr` |
| `write_file` | `(path_ptr, path_len, data_ptr, data_len) -> i32` | untested |
| `delay` | `(ms, fn, cancel, fulfiller)` | timer callback |
| `on_quit_request` / `on_quit` | `(fn, cancel, fulfiller)` | |
| `open_socket` | `(name_ptr, name_len, tag) -> handle` | `tag` is a 4-char code |
| `socket_receive` | `(sock, fn, cancel, fulfiller)` | `fn` takes 6 params; payload is `variant<Join, Leave, Message>` |
| `socket_send_to` / `socket_broadcast` / `socket_broadcast_tid` / `socket_close` | | untested |
| `texture_create` | `(w, h, rgba_ptr) -> id` | uploads an RGBA8 image; the first one is the 512x65 font atlas |
| `present` | `(ptr)` | not seen yet; likely draw data |
| `on_present_request` | `(fn, cancel, fulfiller)` | per-frame callback |
| `on_input_event` | `(fn, cancel, fulfiller)` | `fn(fulfiller, u32 type, f32 x, f32 y)` |
| `set_volume` / `set_brightness` | `(f32)` | |
| `sound_create` / `source_create` / `*_destroy` | | untested |

### Status

- All cab modules boot to idle and wait for data. No frame is presented until
  the `pyscreen` socket has data (`setup_fields` / `loop(input_data)`).
- `evc` boots fully.
- `dmi` crashes in `make_wrapped_text_image` (font/text path). That's the first thing to debug.

## Next steps

1. Decode the `socket_receive` callback's 6 arguments (join/leave/message, sender id, payload).
2. Get real bus traffic. Write a small MelonLoader mod that opens its own socket
   on the train's bus and logs or relays every message. That avoids hand-writing
   the private message format.
3. Replay the captured traffic into `probe.mjs` until `present()` fires, then
   decode the draw data and render it to a PNG.
4. Port the host to the browser (WebGL renderer for the draw lists, pointer
   events for input, WebSocket for the bus relay).
5. Decide who's authoritative for interactive screens (DMI, radios): the tablet
   instance, or forward input into the game's instance via `Instance_injectInput`.

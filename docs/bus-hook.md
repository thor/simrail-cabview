# Tapping and injecting bus traffic in the running game

How to see everything going to and from every cab screen while SimRail runs,
inject our own messages, and let a user pick any display. Research
(2026-12-15), then built as `native/runtime-proxy` (see "The proxy DLL"
below), which also runs injected by `simrail-hook.exe` with no game file
touched (see "Injected mode", the recommended route); not yet run in the
game, see [backlog.md](backlog.md) item D.
Status of each claim: **verified** = rerun by us (offline harness against the
real runtime); **RE** = read from the disassembly (capstone), not yet tried in
the game.

## Options compared

| | Instrumented modules + inbox | Proxy `libsimrailwasmruntime.dll` + router hooks |
|---|---|---|
| Sees | only instrumented modules' own traffic | every message on every channel, Unity's sim peer included |
| Per-module work | instrument + swap each module | none: one file covers all modules |
| Inject | per module, through an inbox ring written with `WriteProcessMemory` | as a new bus participant via the DLL's own exports, plus `Instance_injectInput` for touch |
| Survives game updates | needs debug names in the wasm (present today) | internal router addresses move; find them from the exports at runtime |
| Language | WAT (in `instrument.mjs`) + C# (MemTap) | Rust, no crates (own 19-byte detour) |
| Effort (estimate) | 3-4 days | 3-5 days, plus ~0.5 day to map sender ids to `{tag, index}` |

**Recommendation: the proxy DLL.** One swapped file taps every display of any
train, needs no per-module builds and no memory scanning, and gives an
official injection path (the same exports Unity uses). It answers "select
all and any displays" directly: the DLL knows every channel by name
(`BusNamespace_add`) and every module instance (`instantiate`). The
instrumented-module route stays as the fallback, and memtap stays the
read-only route that needs no game file swapped.

## The runtime DLL (RE, export list verified)

- Unity (IL2CPP; `GameAssembly.dll`, no `Managed/`, so no Mono/BepInEx
  route) P/Invokes `libSimrailWasmRuntime` by name: export names in
  `global-metadata.dat` (e.g. `SimrailWasmRuntime_BusSocket_sendTo`) and the
  DLL name as UTF-16 in `GameAssembly.dll`. A same-named proxy in
  `SimRail_Data\Plugins` with forwarded exports would load instead. It must
  also forward `UnityPluginLoad`/`UnityPluginUnload` (native plugin).
- No Authenticode signature on it or `wasmtime.dll`; no anti-cheat strings
  (EasyAntiCheat, BattlEye, WinVerifyTrust) in the game code. Steam "verify
  integrity" restores the file.
- Exports (`SimrailWasmRuntime_` prefix): bus (`BusNamespace_add/remove`,
  `BusRouter_createSocket`, `BusSocket_broadcast/broadcastTid/sendTo/receive/dispose`,
  `ExecutionEnvironment_createBus/createBusNamespace`), lifecycle
  (`ExecutionEngine_*`, `ExecutionEnvironment_instantiate/run/setTimeScale`,
  `Instance_*` incl. `injectInput`, `requestFrame`, `getSurface`), renderers
  (DX11/DX12/Unity), audio, `OverlayFilesystem_*`, `InstanceOptions_*`.
- Signatures (x64; **verified** = called by the harness): `ExecutionEnvironment__new() -> env`,
  `createBus(env) -> router`, `createBusNamespace(env) -> ns`,
  `BusNamespace_add(ns, name_ptr, name_len, router)` (one router per
  channel, registered by name), `BusRouter_createSocket(router, u32 tag) -> sock`,
  `BusSocket_broadcast(sock, data, len)`, `broadcastTid(sock, u32 tag, data, len)`,
  `sendTo(sock, u32 index, data, len)`, `BusSocket__destroy(sock)` (others
  see a leave), `ExecutionEnvironment_run(env) -> u64`: all **verified**.
  `BusSocket_receive(sock, on_event, on_other, ctx)` (**verified**):
  `on_event(ctx, u32 kind, u32 tag, u32 index, data, len)`, kind 1 join, 2
  leave, 3 message; it hands over **at most one** queued event per call and
  per `run()` (a second call in the same frame delivers nothing; with nothing
  queued it leaves a waiter that a later event completes). A socket sees a
  join for every peer already on the channel. `on_other(ctx)` was never
  called. `ExecutionEngine_createModule(engine, path, len) -> module`
  (**verified**: a path to `koliber.wasm` gives a module; RE: it loads
  `<path>.dll`, a precompiled image, if that exists, else reads the file at
  `path` with an `ifstream` and compiles it, so the runtime reads the game's
  wasm itself, by path; raw wasm bytes as `path` give null).
  RE only: `instantiate(env, module, exports, options, ns?) -> instance`
  (five handles; the first two share a context, the last two belong to
  `env`; offline it returns null with `createExports(engine, 0)` and
  crashes inside the runtime with 2 or 4, no renderer set),
  `Instance_injectInput(inst, u32 type, f32 x, f32 y)` (0x414c0 -> 0x249c0
  -> 0x296f0: copies `{type, x, y}` unchanged into every pending
  `on_input_event` future at instance object `+0x210` and fulfils them, so
  the module gets what `ui.input()` gives it here: 0 press, 2 move, 1
  release, normalized, y up, host-abi.md; with no future pending, the
  event is dropped), `Instance_requestFrame(inst)` (a `jmp` to 0x24bb0,
  which fulfils the `on_present_request` futures at `+0x1f8`: the game
  calls it for the screens it draws), `Instance__destroy(inst)`,
  `BusRouter__destroy(router)`.
- Handles are `{ctx, refcount, object}`: a router handle's `+0x10` is the
  router core (**verified**: it is the router the send hooks get); a socket
  object's `+0x08` is its router core and `+0x18` its peer, `u64` tag (low)
  and index (high), the same layout as the SRTP `peer` field.
- **Module traffic does not pass the exports.** A module's `socket_send_to`
  import (handler at RVA 0x34940, found from the `"socket_send_to"` string)
  bounds-checks the guest pointer, looks the socket up in a hash map and makes
  a virtual call into the socket object (vtable at file offset 0x4cf98:
  0x19bf0 broadcast, 0x19c40 broadcastTid, 0x19c90 sendTo). Unity's exports
  reach the same objects (`sendTo` 0x416d0 -> 0x23830 (mutex, TLS context)
  -> 0x19c90). Both end in three router-core functions: **0x18460**
  (broadcast), **0x18b20** (broadcastTid), **0x18ea0** (sendTo). Each message
  has exactly one send, so hooking these three taps everything.
  Core signatures: `broadcast(router, u64 sender, span*)`,
  `broadcastTid(router, u64 sender, u32 tag, span*)`,
  `sendTo(router, u64 sender, u32 index, span*)`, `span = {data, len}`,
  sender = the socket's peer (**verified** for Unity-side sockets; module
  sockets take the same wrappers, RE).

## The proxy DLL (`native/runtime-proxy`)

Rust, no crates. Build: `cargo build --release` in `native/runtime-proxy`
(MSVC toolchain; `link.exe` must be reachable, e.g. from the VS Build Tools
dev shell). Output `target/release/libsimrailwasmruntime.dll`. The offline
harness is a separate target: `cargo build --release --examples` (that alone
does not build the DLL).

- **Pass-through.** The original is renamed `libsimrailwasmruntime_orig.dll`
  (an underscore: `link.exe` 14.4x rejects `name=dll.name` forwarders, and a
  dotted name would break forwarder parsing anyway). Every export in
  `exports.txt` (`python -I tools/pe_exports.py`, refresh after a game update)
  is a `jmp [slot]` thunk; `DllMain` loads the original from the proxy's own
  directory (`LOAD_WITH_ALTERED_SEARCH_PATH`, so its `wasmtime.dll` resolves
  there too) and fills the slots with `GetProcAddress`. If the original is
  missing, the proxy fails to load (the game then fails as without the DLL).
- **Implemented exports** (call the original, then observe; every body is
  behind `catch_unwind`): `ExecutionEnvironment_createBus` (first call: open
  the log, install the hooks, start the server), `BusNamespace_add` (channel
  name -> router core), `BusRouter__destroy` (forget the handle),
  `BusRouter_createSocket` (log Unity's tag and index),
  `ExecutionEngine_createModule` (module handle -> name: the path's file name
  without `.wasm`), `ExecutionEnvironment_instantiate` / `Instance__destroy`
  (instance ids for `input`, announced with module and environment),
  `Instance_requestFrame` (notes which instance got the latest frame, for
  `input <module>`), `ExecutionEnvironment_run` (runs queued commands on the game
  thread before the original, and empties our sockets' queues).
- **Router hooks.** From each send export: its first call (the locked
  dispatch), in that the call into the socket wrapper (`sub rsp,0x38`,
  `mov rax,[rcx+8]`, `mov rdx,[rcx+0x18]`), in that the call whose target
  starts with the core prologue (eight pushes + `sub rsp, imm32`). If any
  step fails or the three cores aren't distinct, the log says so and the
  proxy stays pass-through. The detour patches a 5-byte `jmp rel32` to a stub
  (`jmp [rip]; dq hook`) in a page allocated within 2 GB of the runtime; the
  trampoline holds the stolen instructions (whole ones, found by a small
  decoder that knows only the prologue forms the runtime uses: push, `sub
  rsp`, `mov` reg-reg and `mov reg,[rip+d32]`, rip-relative ones relocated)
  and jumps back. An unknown form is not hooked (logged). The hooks are
  installed on the first `createBus`, before any bus traffic exists.
- **Join and leave hooks** (verified for Unity-style sockets with the harness; module sockets RE): every
  socket, Unity's and the modules', joins through the router core's
  **0x19370** `join(core, *socket out, u32 tag)` (index = ++`core+0x10`;
  called by `BusRouter_createSocket`'s locked dispatch 0x23bc0 and by the
  modules' socket import 0x17630) and leaves through **0x19940**
  `leave(core, u64 peer)` (called by both socket destructors, 0x19b70 and
  the virtual 0x19d50). Found from the exports: `createSocket` -> first call
  -> the call with the core prologue; `BusSocket__destroy` -> first call ->
  the callee with `mov rcx,[rcx+8]; mov rdx,[rsi+0x18]; call leave`. If not
  found, the send hooks stay and there are no join/leave records (logged).
- **Log:** `SIMRAIL_HOOK_LOG` or `%TEMP%\simrail-hook.log` (hook RVAs,
  channels, Unity sockets, instances, clients, command errors).

## Getting in without replacing a file (research 2026-12-15)

| Route | Evidence | Verdict |
|---|---|---|
| Injector exe: `CreateRemoteThread(LoadLibraryW)` our DLL, which detours the loaded runtime's exports | built and verified offline (below); no anti-cheat strings, no signatures; `OpenProcess` needs only the same user at the same integrity (verified non-elevated) | **recommended**: no game file touched, nothing to restore (quit the game), a bundle can run it |
| DLL planted next to `SimRail.exe` (UnityDoorstop style) | `UnityPlayer.dll` imports `VERSION.dll`, `WINHTTP.dll`, `dxgi.dll`, `WINMM.dll`, `HID.DLL`, `dwmapi.dll`, `bcrypt.dll`, `CRYPT32.dll`, `OPENGL32.dll`, none in KnownDLLs, so a same-named file in the game folder would load first (`dumpbin /dependents`; not tried) | works, but adds a file to the game folder that must forward a system DLL's exports and be removed to restore; Steam's verify leaves it |
| Unity / SimRail mechanisms | no mod or plugin folder or loader in `global-metadata.dat` (`Mods`, `ModLoader`, `mods/` absent; `Workshop` is Steam content); IL2CPP binds plugins by P/Invoke name only, so an extra file in `Plugins` is never loaded; `boot.config` has `xrsdk-pre-init-library=OculusXRPlugin` (a preload, but editing it changes a game file) | none usable |

When the runtime loads: IL2CPP resolves a P/Invoke on its first call, so
the runtime is most likely mapped when the first cab's bus is made, not at
start (not verified in the game). The injected DLL covers both cases: it
waits for `libsimrailwasmruntime.dll` to appear, then hooks.

## Injected mode (`simrail-hook.exe`)

The same DLL, loaded under any name but `libsimrailwasmruntime.dll`, runs
injected. `DllMain` only notes that. The injector then starts
`simrail_hook_start` (an extra export) in a thread of its own, outside the
loader lock. If the runtime is loaded, it hooks it at once; otherwise it
registers a loader notification (`LdrRegisterDllNotification`) and hooks
the runtime from it, on the game thread inside the `LoadLibrary` that loads
it, so before the game's first export call (Mono calls a DllImport right
after binding it; the earlier 20 ms poll lost that race and the first
channels came out as `?0x...`). Hooking takes its exports with
`GetProcAddress`, installs the three router hooks as above and detours the 9
implemented exports the same way (their trampolines replace the slots our
bodies call, so the bodies are unchanged; `ExecutionEnvironment_run` starts
with a `jmp`, whose target is the original). Then the server starts as in
proxy mode.

- `simrail-hook inject [--wait] [--pid N] [--dll path]`: finds `SimRail.exe`
  (`--wait`: waits for it to start and load `UnityPlayer.dll`), copies the
  build's `libsimrailwasmruntime.dll` to `simrail_hook.dll` next to itself
  (when they differ) and injects that. Says so and does nothing if already
  injected. No admin needed.
- **Inject early** (`--wait` before starting the game, or any time before
  the first cab loads): every channel name, Unity socket and instance is seen.
- **Late** (the runtime already loaded, e.g. a cab is or was loaded):
  traffic is still tapped; a channel named before is announced as
  `?0x<router core>` (renamed if a later `BusNamespace_add` names that
  router; the relay names it from its traffic); the EVC's one-time start-up
  messages were sent before, so a DMI may stay blank until the cab is
  reloaded; `join` on it fails (no router
  handle), and instances made before are unknown to `input`. The hello says
  `hook late`; the relay's `/feed/live/loaded` then reports `late: true`
  until the hook sees a named instance (a cab reload), and the browser
  asks the driver to reload the cab. The 5-byte
  patch is also not atomic against a thread running those bytes; early
  injection rules that out.
- No eject: the hooks point into the DLL, so it stays until the game quits.
  Nothing to restore.

## Stream and commands

TCP on `127.0.0.1` only, any number of clients. Port: `SIMRAIL_HOOK_PORT`
(default 8765) or, if that is taken, the next free of the 9 after it, else
any free port. The DLL logs the one it got and publishes it in
`%TEMP%\simrail-hook-<pid>.json` (`{"pid":..,"port":..}`; left behind when
the process ends). Clients (the app's relay without `--hook <address>`:
`find_hook()` in `native/cabview-app/src/discovery.rs`; `hook_client.mjs`
without `--port`: `findHook()` in `src/node/hook_discovery.mjs`; the
harness) take the file of a running `SimRail.exe` (else `harness.exe`),
newest first, delete files of pids that are gone, and fall back to the
preferred port. Records are SRTP records (`src/tap.mjs`, `TapStreamParser`
reads them unchanged), timer = ms since the proxy started:

| kind | sock | peer | data |
|---|---|---|---|
| 8 open | channel id | the router's `ExecutionEnvironment` (from `createBus`; 0 if unknown: older DLL, or named before the hook attached) | channel name |
| 5 send_to, 6 broadcast, 7 broadcast_tid | channel id | sender `{tag, index}` | u32 target (index for 5, tag for 7, 0 for 6), then the payload |
| 8 / 2 on sock 255 | 255 | instance id | `instance <module> 0x<env>` / empty: instance created / destroyed. `<module>` is the wasm file name without `.wasm` (`36wed`, `dmi`), `?` if its module was made before the hook attached; `<env>` the `instantiate` environment, the same value as the open records' peer. Older DLLs send just `instance` (the relay accepts both) |
| 8 on sock 255 | 255 | the process id | `hook`: hello, the first record of every connection; `hook late` if injected after the game had loaded the runtime (see "Late" above; older DLLs: always `hook`) |
| 10 joined, 11 left | channel id | the socket's `{tag, index}` | empty: a socket (Unity's or a module's) joined / left the channel |
| 8 on sock 255 | 255 | 0 | `history` / `live`: the history for a new client starts / ends (older DLLs send neither) |

A new client first gets the hello, the open records of all channels and the
live instances (the relay drops a listener whose first bytes aren't SRTP,
or that sends nothing for 5 s), then its history between `history` and
`live`: per channel, in arrival order, the joined records of the sockets on
it now and the first 128 KiB of each sending socket's send records (whole
records; also of a socket whose join came before the hook attached; 32 MiB
for all sockets together), dropped when the socket leaves (sends start over
when a channel id is reopened), all with their original timers, so the
pyscreen schema (36wed's `io` schema alone is 64 KiB) and the start-up
commands of the current EVC socket (a new one per cab activation) reach a
client that connects after the cab loaded.
Then live records; one writer thread keeps the history and serves clients,
so a record is neither missed nor sent twice around a connect. Every
message is recorded once, at its send; who receives it follows from the
target. The game thread never waits for a client: records go through a
64k-record queue and are dropped while it is full.

Commands: one per line, queued, run on the game thread in the next `run()`:

| Command | Does |
|---|---|
| `join <channel> <tag>` | our socket on that channel (tag: 4 chars or `0x` hex); others see a join |
| `send <channel> <index\|tag\|all> <hex>` | `sendTo` / `broadcastTid` / `broadcast` from our socket |
| `leave <channel>` | drop our socket (others see a leave) |
| `input <instance\|module> <type> <x> <y>` | `Instance_injectInput`: type 0 press, 2 move, 1 release; x, y normalized over the module's display, y up (the DMI: `x = px / 640`, `y = 1 - py / 480`). A module name (`dmi`) picks its instance with the latest `requestFrame` (below) and logs the pick |
| `tap <instance\|module> <x> <y> [ms]` | a tap: picks the instance like `input` (logs `tap dmi x y -> instance N ...`), queues it; in `run()`s of that instance's environment the press goes in at once, the release 6 runs later (~100 ms at 60 fps), or with `ms` (a long press, 0 to 5000) at the first run at least 6 runs and `ms` after the press; the next queued tap 3 runs after that. One tap at a time, at most 32 queued; dropped if its instance is destroyed (logged) |

Errors go to the log.

**Which instance is the active cab's.** The Impuls has two `dmi` instances
(one per cab end) on one `evc_dmi` and one environment, so neither the
environment nor the channel tells them apart. The game draws only the
occupied cab's screens: the passive DMI never sends, not even the
`ackButtonLight` its frame loop sends (protocol-etcs.md, capture
`20261203-135454`), and frames are what `Instance_requestFrame` hands out.
So the DLL counts `requestFrame` calls (one counter for all instances) and
stores, per instance, the count at its latest one; `input dmi ...` takes
the `dmi` instance with the highest, and logs `input dmi 0 0.3 0.3 ->
instance 3 (frames ago: 2: none, 3: 0)` (per instance of that module:
`requestFrame` calls of any instance since its latest; `none` = never
drawn). After a cab change the other DMI gets the frames, so the next tap
follows it. Not verified in the game: if the game drew both DMIs every
frame, both would show small ages and the pick would be arbitrary; the log
line shows it. Rejected: the DMI_ socket that sent last (the active DMI
sends only on input, 24 times in 346 s of `135454`, so nothing to go on
until the driver touches it, and an instance's socket isn't known to the
DLL); creation order (both DMIs are made at cab load).

Every `input` is one event, and an event with no listener pending is
dropped; the module registers its next listener only when it runs again,
so a press and a release in the same `run()` can lose the release (RE, not
seen). `tap` puts them runs apart. It exists because the page's own timing
failed in the game: a press and a release as two POSTs 150 ms apart arrived
interleaved when tapping fast, with 300 to 400 ms holds that made the DMI
keypad auto-repeat, or (first run) not until much later (input.md "Into the
game"). Our sockets' queues are emptied one event per `run()`;
on a channel that broadcasts faster than that, `leave` when done.
`tools/hook_client.mjs` prints the stream and sends commands
([tools.md](tools.md)).

## Relay to the browser

The app (`simrail-cabview.exe`, `native/cabview-app`: the window or
`simrail-cabview serve [--hook host:port] [--inject]`) feeds the browser view
from this stream (details: [browser-view.md](browser-view.md#from-the-proxy-dll-the-apps-relay)).
Per page it picks the module's channels by name: the busiest of that name
(every cab end and radio has its own `pyscreen`, only the active one has
traffic), among the environments of the module's instances if one has such
a channel, `io` from the same environment (open record peer), `block=<id>`
pins one; it names a `?0x...` channel from its traffic (`DMI_` = `evc_dmi`,
`SRV_` = `evc_sim`, `DIS_`/`SRC_` = `pyscreen`, `PNL_` = `io`). It turns each send the module would receive into a received record
on the socket handle the fresh guest has, passes on the DLL's joins and
leaves of the other peers (synthesizes a join at a sender's first message
when none came: older DLLs), and keeps per `pyscreen` / `io` / `evc_dmi`
channel each sending socket's first 128 KiB and the channel's last 32 MiB,
the DLL's history included, for late joins; a socket that leaves (DLLs
without leaves: a new one with the same tag shows up) takes its records
with it. `/feed/live/loaded` lists the named
instances with their environment's channels, active ones first (the
picker shows only those). `--inject` forwards `POST /hook/cmd` lines
as commands (one `hook cmd: ...` log line per POST), and the view then
sends its DMI taps there as `tap dmi x y` ([browser-view.md](browser-view.md#from-the-proxy-dll-the-apps-relay)). Checked offline: against `tools/fake_hook.mjs` (capture
replayed as hook records; DMI and `36wed:main` render; Node relay
2026-12-15, Rust relay 2026-12-16), and against this DLL in the harness
(both relays; the Rust one 2026-12-16 with `HARNESS_WAIT_MS=12000`: found
the published port, connects, lists channel `test`, counts a message sent
through `/hook/cmd` `join`/`send`, sees the disconnect at exit).

What the relay would need from the DLL (not built):

- **Instance to socket.** Instance records name the module and environment,
  so an instance's channels are those of its environment, but not which
  socket on a shared channel is its own: two DMIs on one `evc_dmi` are told
  apart only by index. (For input the DLL needs no socket: it picks the
  drawn instance, "Stream and commands".) RE lead: during a guest call the
  runtime's TLS block (index at RVA 0x672e0, `gs:[0x58]`) holds at `+0x10`
  the running instance's context, whose first field's `+0x150` is its
  socket map; the join hook could read it to map a socket to its instance.

## Install and restore

`tools/swap-runtime.ps1` renames the original to
`libsimrailwasmruntime_orig.dll` and copies the proxy in;
`tools/swap-runtime.ps1 -Restore` puts the original back. It refuses while
SimRail runs (the game holds the DLL). After a game update the file in place
is a new original, and installing again replaces the old backup with it.

## What is verified (offline, 2026-12-15)

With the real runtime and `wasmtime.dll` copied out of the game
(`target\release\examples\harness.exe <dir>`):

- The proxy loads from a directory not on the search path; all 89 exports
  resolve, 81 jump to the original's export, 8 are implemented (rerun with
  `createModule` added, 2026-12-15); export list
  the original's plus `simrail_hook_start`.
- The hook locator finds 0x18460 / 0x18b20 / 0x18ea0 from the exports.
- A bus driven through the exports: Unity-style sockets `AAAA`, `BBBB` join,
  broadcast, broadcastTid and sendTo arrive at the receivers as before, and
  each send shows up once in the stream with the right channel name, sender,
  target and payload.
- Joins and leaves (rerun 2026-12-15, proxy and injected `--early`): the
  join/leave cores found at 0x19370 / 0x19940; `AAAA`, `BBBB` and the
  command socket `CCCC` come as joined records, `CCCC`'s `leave` as left. A
  client connecting after the sends (the harness's `late`) gets the hello,
  the open record, then between `history` and `live` the joins of `AAAA`
  and `BBBB` and the three sends with their original timers, then live
  records like the first client. The joins made before the server bound its
  port are kept (the queue exists before the hooks). A client after `CCCC`
  joined, sent and left (`later`, rerun 2026-12-15) gets none of `CCCC`'s
  records but `AAAA`'s later burst: history is per socket.
- Commands from a client (`harness` itself and `hook_client.mjs`): `join`,
  `send` to an index, a tag and `all`, `leave` are seen by the other sockets
  and in the stream; bad commands are logged, nothing breaks.
- `swap-runtime.ps1`: install, reinstall, restore (byte-identical original),
  restore again, on a copy of the Plugins files outside the game.
- Injected mode (`harness.exe <dir> --inject target\release\simrail-hook.exe
  [--early]`, `<dir>` holding the original as `libsimrailwasmruntime.dll` and
  `wasmtime.dll`; the harness runs the injector on its own pid, not
  elevated): all 7 exports and 3 cores detoured (8 with `createModule`,
  whose `mov [rsp+0x28], rdx` the decoder now copies; rerun `--early`,
  2026-12-15) (the rip-relative `mov` in
  `BusNamespace_add` relocated, `run`'s `jmp` followed); the same stream and
  commands as proxy mode. Late (a bus named `early` made before injecting):
  its traffic arrives as channel `?0x...`. `--early` (injected before the
  runtime loads, which the harness then loads and makes `early` on at once,
  as Unity does): `early` is named, with its environment in the open record.
  The old 20 ms poll gave `?0x...` there (rerun 2026-12-15).
- `input` (2026-12-15, proxy and injected `--early`): `Instance_requestFrame`
  is implemented (9 of 89 exports) and detoured (its `jmp`); with no
  instance offline, `input 0 ...` logs "no such instance", `input dmi 0 0.5
  0.5` "no instance of that module got a frame", `input dmi x ...` "type".
  The pick and `Instance_injectInput` itself need a live instance: game only.
- Browser to DLL: `tools/fake_hook.mjs` (`150934` DMI block, `--instance
  dmi:2`) and the Node relay (`server/main.mjs --hook --inject`, until
  0.2.0; the Rust relay's tap: browser-view.md); a headless-Edge tap at DMI
  pixel (194, 325) on `view.html?screens=dmi:dmi` reached the hook as
  `input dmi 0 0.3031 0.3229`, then `input dmi 1 0.3031 0.3229`; since
  `tap` (2026-12-15, same setup): a tap on the planning area's `-` reached
  the hook as the one line `tap dmi 0.5516 0.9437`, the server logged `hook
  cmd: tap dmi 0.5516 0.9437`, and the page's own DMI zoomed its planning
  scale from 4000 to 8000 (the mirrored tap). Harness (proxy mode): `tap 0
  ...` "no such instance", `tap dmi 0.5 0.5` "no instance of that module got
  a frame", `tap dmi x 0.5` "x", `tap dmi 0.5` "unknown command". The
  deferred release and the one-at-a-time order are covered by `cargo test`
  (`tap_step`); the injection itself needs a live instance: game only.

### Input in the game: test plan

Runs so far: 2026-12-15 with the two-request `input` tap (input.md "Into the
game"): the pick worked (`instance 13`, the drawn DMI), releases were late
or interleaved. `tap` not yet run in the game.

1. Start `simrail-cabview.exe` with Inject ticked (or from source `cargo
   run -- serve --inject` in `native/cabview-app`) before SimRail;
   load the Impuls 2 (36WEd) and activate a cab. Open `/` and swipe to the
   DMI.
2. Tap a DMI button that the EVC answers, e.g. *Settings* (F-area) or, in
   the Driver ID window, a key then *Yes*.
3. Success: the in-game DMI reacts like a finger tap; `%TEMP%\simrail-hook.log`
   has `tap dmi ... -> instance N (frames ago: N: 0, M: none)` once per tap
   (the server window `hook cmd: tap dmi ...`); one digit per tap on the
   keypad, also when tapping fast; on the stream (`node tools/hook_client.mjs`) a `DMI_:<i>`
   send on `evc_dmi` follows (e.g. `navButton(settings)`), and the browser's
   DMI changes too (the same tap, and the EVC's answer). Digits typed in
   the game and in the browser should match.
4. Switch cab ends and tap again: the log should name the other `dmi`
   instance with age 0, and the first with a growing age.
5. Failure modes and what they mean: "no instance of that module got a
   frame" (attached after the cab loaded, or the game doesn't call
   `requestFrame` for DMIs; reload the cab); both DMIs with age 0 (the game
   draws both: the pick is arbitrary, needs the socket map, "Relay to the
   browser"); a log line but no reaction (coordinates or event codes differ
   from the ABI; try `input <id> 0 0.5 0.5` by hand).
6. Back out: close the server window (no more taps; nothing persists), or
   restart it without `--inject` (then `/hook/cmd` answers 403 and the page
   sends nothing). The DLL stays loaded until SimRail quits; it only acts on
   commands.

## In the game

Injected mode, Impuls 2 (36WEd), 2026-12-15, `simrail-cabview.exe` from
`5e1b528` started before SimRail (`%TEMP%\simrail-hook.log`):

- The runtime loads about 50 s after SimRail starts, before any cab: the hook
  attached at load (all 7 exports and the 3 cores at the same RVAs as
  offline) and listened on 8765.
- `evc_dmi`, `evc_sim` and `rbc_<phone>` are created at runtime load, in the
  same millisecond (the old 20 ms poll left them `?0x...` in the run before;
  the load notification names them).
- Loading the cab creates four environments, each with a `pyscreen` (two also
  with `io`); only one carries traffic (about 40k messages / 34 MB each on
  `pyscreen` and `io` within minutes), one a little (228), the rest none.
- The relay picked that live `pyscreen` + `io` for `36wed` and `evc_dmi`
  (7.6k messages, both modules' traffic) for `dmi`, with no `block=`.
- The first run failed only because a stray test process held 8765: the hook
  gave up its port and dropped everything, and the relay connected to the
  stray. Fixed by dynamic ports and the hello record.

Second run, Impuls 2, 2026-12-15, the exe from `4bd2154` started before
SimRail; driving, cab end switched, cab deactivated and reactivated:

- Instance records confirmed: `createModule` paths end in the wasm file
  (`SimRail_Data/StreamingAssets/screens/36wed.wasm`), and `instantiate`'s
  environment is `createBus`'s. Instances: `36wed` per cab end, each in its
  `pyscreen` + `io` environment (the second at 675 s, when that cab end was
  activated); `koliber` (radio) per cab end, in a `pyscreen`-only
  environment; one `evc` and two `dmi` (one per cab end) together in the
  environment of `evc_dmi`, `evc_sim` and `rbc_<phone>`.
- The EVC opens a new `evc_dmi` socket each time a cab is activated
  (`EVC_:4` in the first cab, `EVC_:5` after the switch, `EVC_:6` after a
  reactivation), and the new one repeats its start-up (`imperial`,
  `language`, `setSerie`), so both DMIs see a new EVC. The hook (no leave
  records in that build) never said the old one left, so the page's DMI kept
  the first EVC and its last state. The relay now lets a new peer with the
  same foreign tag replace the last (`HookTranslator`); checked live on a
  second server: after a reactivation its DMI followed, with train data.
- `ackButton(1)`/`(0)` from the EVC follow the driver's acks on the in-game
  DMI.
- The active cab's `pyscreen` and `io` carry about 100 messages/s each,
  steadily for minutes (a 4-minute recording, no gaps). A stale status page
  seen in the first cab (power wrong for minutes) is therefore not the game
  going quiet; a page-side `io` loss was fixed, and it hasn't been seen
  since 0.2.0 ([worklog.md](worklog.md)).
- A server started after the cab gets no status screen (the `pyscreen`
  schema was sent once, at cab load, and not again on reactivation) and no
  DMI until the next cab activation. The DLL's history was per channel (the
  first 64 KiB): after a cab change that is the old EVC's start-up. Now per
  sending socket (offline: harness, and this run's recording through the
  relay; not rerun in the game yet).

Not verified yet: proxy (file) mode in the game, `input` and the injection
commands in the game (test plan above), other trains, and long sessions under the game's
threads.

## Fallback if the router hooks prove brittle

A proxy `wasmtime.dll` wrapping `wasmtime_linker_define_func_unchecked` for
the socket imports (all modules, but misses Unity's own sends and injection
is awkward).
## Fallback: inbox in instrumented modules (RE of our own builds)

`node tools/instrument.mjs` runs unchanged on all 11 modules (verified by the
research run; import indices are the same everywhere). An inbound ring after
the outbound one (header bytes +40..63, unused today: inbox size, nonce,
`wpos` written by memtap, `rpos` by the module), polled at the head of
`callback_fulfill_void` (every module has it: `delay`, frames). Sends go out
through the real imports. Faked receives and touch need **proxy fulfillers**:
the module frees its fulfiller after a callback, so firing it ourselves while
the host still holds it would be a use-after-free; instead the wrapper
registers its own callback with the host and forwards. memtap would need
`PROCESS_VM_WRITE|VM_OPERATION` behind an explicit `-Inject`.

## Displays (all 11 modules)

From `src/probe.mjs` runs (pyscreen modules fed the 36wed capture, so some
sheets draw only partly) and the game's `res/`, Lua and `etcs/` data.
Regions are estimates from PNGs.

| Module | Train(s) | Sockets | Sheet | Screens | Confidence |
|---|---|---|---|---|---|
| `36wed` | Impuls 2 (36WEd) | `pyscreen`, `io` | 1024x768 | main | high |
| `traxx_renderer` | E186, EU43, likely BR285 (F160) | `pyscreen`, `io` | 2048x2048 | main, speedo, radio | high (E186), medium |
| `dragon2` | Dragon2 (E6ACTa, E6ACTadb, ET25) | `pyscreen`, `io` | 1024x2304 | main 0,0,1024,768; TDD 0,768,1024,768; 0,1536 never drawn (measured, worklog) | high |
| `pendolino` | ED250 | `pyscreen` | 2048x2048 | upper 0,0,1024,786; lower 0,797,1024,776; radio 1287,15,469,289 (measured, worklog) | high |
| `en76_renderer`, `en96_renderer` | Elf EN76 / EN96 | `pyscreen` | 2048x1024 | status 0,0,640,480; speedo 664,0,800,600 (EN76 confirmed live 2026-12-16; EN96 same, not yet seen) | high |
| `cd_163` | ČD 163 | `pyscreen` | 256x256 | one LCD | medium-high |
| `radio_vo67` | ČD 163 radio | `pyscreen` | 256x256 | radio LCD | medium |
| `koliber` | Koliber radio (4E, Elf, maybe others) | `pyscreen` | 512x128 | radio strip | medium |
| `dmi` | ETCS cabs | `evc_dmi` | 640x480 | DMI | high |
| `evc` | ETCS cabs | `evc_sim`, `evc_logging`, `evc_dmi`, `rbc_<phone>` | none | none | high |

ETCS serie keys in `screens/etcs/config.json`: `SimRail/36WEd`, `E186`,
`F160`, `ED250`, `E6ACTad` (plus `37WEa`, `EN57AL` not in the vehicle list).
No vehicle asset names the modules directly (bundles are LZ4-compressed), so
the train mapping above is circumstantial except where a `res/` folder or
Lua name matches. The proxy DLL sees every instance a cab creates, its
module (from the `createModule` path) and every channel name, so a live
cab tells which of these modules a train runs (`/feed/live/loaded`).
`web/screens.mjs` has all screen modules; the regions of all but `36wed`,
`traxx_renderer`, `dmi`, `dragon2`, `pendolino` and `en76_renderer` are these
estimates (`estimate: true`).

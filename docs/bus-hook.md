# Tapping and injecting bus traffic in the running game

Research (2026-12-15) on how to see everything going to and from every cab
screen while SimRail runs, inject our own messages, and let a user pick any
display. Nothing here is built yet; see [backlog.md](backlog.md) item E.
Status of each claim: **verified** = rerun by us; **RE** = read from the
disassembly (capstone), not yet tried in the game.

## Options compared

| | Instrumented modules + inbox | Proxy `libsimrailwasmruntime.dll` + router hooks |
|---|---|---|
| Sees | only instrumented modules' own traffic | every message on every channel, Unity's sim peer included |
| Per-module work | instrument + swap each module | none: one file covers all modules |
| Inject | per module, through an inbox ring written with `WriteProcessMemory` | as a new bus participant via the DLL's own exports, plus `Instance_injectInput` for touch |
| Survives game updates | needs debug names in the wasm (present today) | internal router addresses move; find them from the exports at runtime |
| Language | WAT (in `instrument.mjs`) + C# (MemTap) | C++ (MinHook) |
| Effort (estimate) | 3-4 days | 3-5 days, plus ~0.5 day to map sender ids to `{tag, index}` |

**Recommendation: the proxy DLL.** One swapped file taps every display of any
train, needs no per-module builds and no memory scanning, and gives an
official injection path (the same exports Unity uses). It answers "select
all and any displays" directly: the DLL knows every channel by name
(`BusNamespace_add`) and every module instance (`instantiate`). The
instrumented-module route stays as the fallback, and memtap stays the
read-only route for multiplayer sessions.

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
- Signatures (x64): `BusSocket_broadcast(sock, data, len)`,
  `broadcastTid(sock, u32 tag, data, len)`, `sendTo(sock, u32 index, data, len)`,
  `BusRouter_createSocket(router, u32 tag) -> sock`,
  `BusNamespace_add(ns, name_ptr, name_len, router)` (one router per channel,
  registered by name), `BusSocket_receive(sock, fn, ?, ctx)`.
- **Module traffic does not pass the exports.** A module's `socket_send_to`
  import (handler at RVA 0x34940, found from the `"socket_send_to"` string)
  bounds-checks the guest pointer, looks the socket up in a hash map and makes
  a virtual call into the socket object (vtable at file offset 0x4cf98:
  0x19bf0 broadcast, 0x19c40 broadcastTid, 0x19c90 sendTo). Unity's exports
  reach the same objects (`sendTo` 0x416d0 -> 0x23830 (mutex, TLS context)
  -> 0x19c90). Both end in three router-core functions: **0x18460**
  (broadcast), **0x18b20** (broadcastTid), **0x18ea0** (sendTo). Each message
  has exactly one send, so hooking these three taps everything.
  RVAs are for the current build; locate them at runtime by following the
  call chain from the exports.

## Design sketch (proxy DLL)

- Rename the original to `libsimrailwasmruntime.orig.dll`, forward all
  exports; install and restore like `swap-module.ps1` (single player while
  injecting; always restore).
- Intercept `createBus`/`BusNamespace_add` (channel name -> router),
  `createSocket` (Unity's tags), `instantiate` (instance handles, for
  `Instance_injectInput`).
- MinHook the three router-core functions; log
  `{t_ms, channel, sender, op, tag|index, bytes}`. Mapping the sender to
  `{tag, index}` needs a little more RE of the router, or watching joins.
- Inject: `BusRouter_createSocket(router, ourTag)` then the exported
  `sendTo`/`broadcast`/`broadcastTid`; touch via `Instance_injectInput`.
  Queue commands and drain them in a hooked `ExecutionEnvironment_run`, so
  they run on the game thread (the send path takes a mutex and a TLS
  context).
- IPC: localhost TCP or a named pipe from the DLL, streaming SRTP-shaped
  records (`src/tap.mjs`, plus the channel name) and taking
  `join(channel, tag)`, `send(channel, index|tag|all, bytes)`,
  `input(instance, type, x, y)`. The relay (`server/live-stream.mjs`) reads
  this instead of memtap files; the browser view is unchanged.
- Fallback if the router hooks prove brittle: a proxy `wasmtime.dll`
  wrapping `wasmtime_linker_define_func_unchecked` for the socket imports
  (all modules, but misses Unity's own sends and injection is awkward).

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
| `dragon2` | Dragon2 (E6ACTa, E6ACTadb, ET25) | `pyscreen`, `io` | 1024x2304 | ~0,0,1024,768 seen; rest blank with Impuls data | high |
| `pendolino` | ED250 | `pyscreen` | 2048x2048 | main ~0,0,1024,1570; radio ~1285,15,470,290 | high |
| `en76_renderer`, `en96_renderer` | Elf EN76 / EN96 | `pyscreen` | 2048x1024 | status ~0,0,640,480; speedo ~664,0,800,600 | high |
| `cd_163` | ČD 163 | `pyscreen` | 256x256 | one LCD | medium-high |
| `radio_vo67` | ČD 163 radio | `pyscreen` | 256x256 | radio LCD | medium |
| `koliber` | Koliber radio (4E, Elf, maybe others) | `pyscreen` | 512x128 | radio strip | medium |
| `dmi` | ETCS cabs | `evc_dmi` | 640x480 | DMI | high |
| `evc` | ETCS cabs | `evc_sim`, `evc_logging`, `evc_dmi`, `rbc_<phone>` | none | none | high |

ETCS serie keys in `screens/etcs/config.json`: `SimRail/36WEd`, `E186`,
`F160`, `ED250`, `E6ACTad` (plus `37WEa`, `EN57AL` not in the vehicle list).
No vehicle asset names the modules directly (bundles are LZ4-compressed), so
the train mapping above is circumstantial except where a `res/` folder or
Lua name matches. With the proxy DLL the live mapping comes for free: the
DLL sees which modules a cab instantiates.

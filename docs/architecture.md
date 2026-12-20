# Architecture

How SimRail runs its screen modules, and how this project hosts the same
modules outside the game. For the import-by-import ABI see
[host-abi.md](host-abi.md); for the bus protocols see
[protocol-pyscreen.md](protocol-pyscreen.md) and [protocol-etcs.md](protocol-etcs.md).

## Overview

The diagrams follow C4: one container diagram, then one component diagram
for each container this project builds. Blue: this project. Grey: SimRail.

### Containers

```mermaid
---
title: "simrail-cabview: containers (C4 level 2)"
config:
  flowchart:
    wrappingWidth: 260
---
flowchart TB
    driver["<b>Driver</b><br/><i>[Person]</i><br/><br/>Drives in SimRail; watches and taps the cab screens on a tablet"]:::person

    subgraph CV["simrail-cabview  [System: release zip]"]
        direction TB
        page["<b>Browser view</b><br/><i>[Container: JavaScript, WebGL]</i><br/><br/>Picker, view, cohost. Runs the game's own module wasm on the shared host core"]:::container
        app["<b>simrail-cabview.exe</b><br/><i>[Container: Rust, egui]</i><br/><br/>Window and CLI. Finds the game, runs the inject loop, relays the hook stream, serves HTTP"]:::container
        injector["<b>simrail-hook.exe</b><br/><i>[Container: Rust]</i><br/><br/>Waits for SimRail.exe and injects the hook DLL"]:::container
    end

    subgraph GAME["SimRail.exe process  [System: Windows, Steam]"]
        direction TB
        hook["<b>Hook DLL</b><br/><i>[Container: Rust, no crates]</i><br/><br/>Detours runtime exports and router cores; records sends, joins, leaves, instances; runs commands on the game thread"]:::container
        unity["<b>Unity game</b><br/><i>[Container: C#, IL2CPP]</i><br/><br/>Train simulation and cab; sends pyscreen, io, evc_sim"]:::existing
        runtime["<b>Wasm runtime</b><br/><i>[Container: libsimrailwasmruntime.dll]</i><br/><br/>wasmtime; message bus of named channels"]:::existing
        modules["<b>Screen modules</b><br/><i>[Container: WebAssembly, Dear ImGui]</i><br/><br/>traxx_renderer, 36wed, dragon2, pendolino, en76/en96, cd_163, koliber, radio_vo67, dmi, evc"]:::existing
    end

    subgraph DEV["Developer side  [System: repo checkout]"]
        direction TB
        node["<b>Node tools</b><br/><i>[Container: Node.js]</i><br/><br/>Capture/live server, probe, mirror, cohost, evc_replay, decoders"]:::container
        memtap["<b>memtap</b><br/><i>[Container: PowerShell + instrumented wasm]</i><br/><br/>Older capture path: reads the module's ring buffer from memory"]:::container
        captures[("<b>captures/&lt;session&gt;</b><br/><i>[Files: prologue, ring]</i><br/><br/>Recorded bus traffic, one block per instance")]:::db
    end

    driver -->|"Views, swipes, taps<br/><i>[HTTP, LAN]</i>"| page
    page -->|"Modules, files, live feed, taps<br/><i>[HTTP, chunked]</i>"| app
    page -.->|"Capture or memtap feed<br/><i>[HTTP, dev]</i>"| node
    app -->|"Runs inject --wait<br/><i>[child process]</i>"| injector
    injector -->|"Loads into SimRail.exe<br/><i>[CreateRemoteThread]</i>"| hook
    app <-->|"Tap records in, commands out<br/><i>[TCP 127.0.0.1:8765]</i>"| hook
    app -->|"Reads .wasm and module files<br/><i>[read-only]</i>"| modules
    unity -->|"Buses, sockets, instances, input<br/><i>[P/Invoke]</i>"| runtime
    runtime <-->|"Bus messages, frames<br/><i>[wasm imports/exports]</i>"| modules
    hook -->|"Detours exports, router hooks<br/><i>[inline patches]</i>"| runtime
    memtap -->|"Reads ring buffer<br/><i>[ReadProcessMemory]</i>"| modules
    memtap -->|Writes blocks| captures
    node -->|Reads, follows| captures

    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef container fill:#1168bd,stroke:#0b4884,color:#fff
    classDef existing fill:#999999,stroke:#6b6b6b,color:#fff
    classDef db fill:#1168bd,stroke:#0b4884,color:#fff
    style CV fill:none,stroke:#444,stroke-dasharray:5 5
    style GAME fill:none,stroke:#444,stroke-dasharray:5 5
    style DEV fill:none,stroke:#444,stroke-dasharray:5 5
```

- **Hook DLL**: runs in `SimRail.exe`, injected by `simrail-hook.exe` or
  installed in place of the runtime (proxy mode). Records each bus message
  once, at its send, and runs commands on the game thread
  ([bus-hook.md](bus-hook.md)).
- **simrail-cabview.exe**: relays the hook stream per module and serves the
  browser view ([release.md](release.md#the-app)).
- **Browser view**: runs the game's own module on the host core
  ([The host](#the-host), [browser-view.md](browser-view.md)).
- **Developer side**: memtap captures and the Node tools; not part of the
  release ([capture.md](capture.md), [tools.md](tools.md)).

### Hook DLL

```mermaid
---
config:
  flowchart:
    wrappingWidth: 240
---
flowchart LR
    unity["<b>Unity game</b>"]:::ext
    app["<b>simrail-cabview.exe</b>"]:::ext

    subgraph RT["libsimrailwasmruntime.dll"]
        direction TB
        exports["<b>Exported API</b><br/>createBus, createSocket, createModule, instantiate, run, requestFrame, injectInput"]:::existing
        router["<b>Bus router cores</b><br/>send_to, broadcast, broadcast_tid, join, leave"]:::existing
    end
    mods["<b>Screen modules</b>"]:::ext

    subgraph HOOK["Hook DLL (native/runtime-proxy)"]
        direction TB
        detours["<b>Export detours</b><br/>Channel names, Unity sockets, instances, latest requestFrame"]:::comp
        rhooks["<b>Router hooks</b><br/>Every send, join and leave"]:::comp
        queue["<b>Record queue</b><br/>64k records; drops when full, never blocks the game thread"]:::comp
        writer["<b>Writer thread</b><br/>History per sending socket; serves clients"]:::comp
        tcp["<b>TCP server</b><br/>127.0.0.1:8765; port published in %TEMP%"]:::comp
        cmdq["<b>Command queue</b><br/>join, send, leave, input, tap"]:::comp
    end

    unity -->|P/Invoke| exports
    exports --> router
    router <-->|bus messages| mods
    detours -.->|wraps| exports
    rhooks -.->|patches| router
    detours --> queue
    rhooks --> queue
    queue --> writer --> tcp
    tcp <-->|"tap records, commands"| app
    tcp --> cmdq
    cmdq -->|"run(): send, injectInput"| exports

    classDef comp fill:#85bbf0,stroke:#5d82a8,color:#000
    classDef existing fill:#cccccc,stroke:#8a8a8a,color:#000
    classDef ext fill:#999999,stroke:#6b6b6b,color:#fff
    style RT fill:none,stroke:#444,stroke-dasharray:5 5
    style HOOK fill:none,stroke:#444,stroke-dasharray:5 5
```

Export detours and router hooks feed one record queue. A writer thread keeps
the late-join history and serves the TCP clients. Commands run on the game
thread in the next `ExecutionEnvironment_run`.

### simrail-cabview.exe

```mermaid
---
config:
  flowchart:
    wrappingWidth: 240
---
flowchart LR
    page["<b>Browser view</b>"]:::ext

    subgraph APP["simrail-cabview.exe (native/cabview-app)"]
        direction TB
        window["<b>window.rs</b><br/>egui window: Start/Stop, LAN, Inject, log"]:::comp
        appm["<b>app.rs</b><br/>Start: find the game, serve, follow the hook, inject"]:::comp
        gamers["<b>game.rs</b><br/>Steam lookup, install/uninstall, inject loop"]:::comp
        server["<b>server.rs, http.rs</b><br/>HTTP routes; chunked streams"]:::comp
        embed["<b>Embedded web/, src/</b><br/>Pages and host core (build.rs)"]:::comp
        hookrs["<b>hook.rs</b><br/>Hook connection, commands, page streams, takeover"]:::comp
        relay["<b>relay.rs</b><br/>Channels, instances, channel pick, translation, late join; no I/O"]:::comp
        disc["<b>discovery.rs</b><br/>Published hook port"]:::comp
        taprs["<b>tap.rs</b><br/>SRTP records"]:::comp
    end

    injector["<b>simrail-hook.exe</b>"]:::ext
    hookdll["<b>Hook DLL</b>"]:::ext
    install["<b>SimRail install</b><br/>screens/*.wasm, res/, etcs/ (read-only)"]:::ext

    page -->|HTTP| server
    window --> appm
    appm --> gamers
    appm --> server
    appm --> hookrs
    server --> embed
    server --> hookrs
    hookrs --> relay
    hookrs --> disc
    hookrs --> taprs
    gamers -->|"inject --wait"| injector
    hookrs <-->|TCP| hookdll
    server --> install

    classDef comp fill:#85bbf0,stroke:#5d82a8,color:#000
    classDef ext fill:#999999,stroke:#6b6b6b,color:#fff
    style APP fill:none,stroke:#444,stroke-dasharray:5 5
```

`relay.rs` holds the relay logic without sockets or clocks; `hook.rs` owns the
connection to the DLL and the page streams.

### Browser view and host core

```mermaid
---
config:
  flowchart:
    wrappingWidth: 240
---
flowchart LR
    driver["<b>Driver</b>"]:::person
    server["<b>simrail-cabview.exe</b><br/>or server/main.mjs"]:::ext

    subgraph WEB["Browser view (web/)"]
        direction TB
        pages["<b>view, picker, cohost pages</b><br/>Wiring, rAF loop, controls"]:::comp
        scr["<b>screens.mjs</b><br/>Screen regions, followTrain()"]:::comp
        winput["<b>swipe.mjs, input.mjs</b><br/>Navigation, local and game taps"]:::comp
        wfeed["<b>feed.mjs</b><br/>readFeed(), JoinGate"]:::comp
        wfiles["<b>files.mjs</b><br/>HttpFileSource: sync XHR, cache"]:::comp
        gl["<b>renderer.mjs</b><br/>WebGLRenderer: textures, draw"]:::comp
    end

    subgraph CORE["Host core (src/; also used by the Node tools)"]
        direction TB
        ptap["<b>tap.mjs</b><br/>TapStreamParser"]:::comp
        hfeed["<b>host/feed.mjs</b><br/>Feed.push: queue only"]:::comp
        loop["<b>host/loop.mjs</b><br/>step(): timers, pump, frame"]:::comp
        clock["<b>host/timers.mjs</b><br/>ManualClock"]:::comp
        base["<b>host/base_abi.mjs</b><br/>simrail_base_v1: files, timers, sockets"]:::comp
        ui["<b>host/ui_abi.mjs</b><br/>simrail_ui_v1: textures, frames, input"]:::comp
        bus["<b>host/bus.mjs</b><br/>In-process bus"]:::comp
        guest["<b>host/guest.mjs</b><br/>The game's module (wasm)"]:::existing
        imgui["<b>imgui_draw.mjs</b><br/>Reads ImDrawData"]:::comp
    end

    driver --> pages
    server -->|tap record stream| wfeed
    server -->|module files| wfiles
    winput -->|"POST /hook/cmd"| server
    pages --> scr
    pages --> winput
    pages -->|each frame| loop
    wfeed --> ptap --> hfeed --> base
    wfiles --> base
    loop --> clock
    loop -->|pump| base
    loop -->|frame| ui
    winput -->|localTap| ui
    base <--> bus
    base <--> guest
    ui <--> guest
    ui --> imgui --> gl

    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef comp fill:#85bbf0,stroke:#5d82a8,color:#000
    classDef existing fill:#cccccc,stroke:#8a8a8a,color:#000
    classDef ext fill:#999999,stroke:#6b6b6b,color:#fff
    style WEB fill:none,stroke:#444,stroke-dasharray:5 5
    style CORE fill:none,stroke:#444,stroke-dasharray:5 5
```

The Node tools use the same host core with `DirFiles` instead of `files.mjs`
and the software rasterizer instead of `renderer.mjs` ([The host](#the-host)).

## In the game

- Each display is a C/C++ WebAssembly module in
  `SimRail_Data/StreamingAssets/screens/`, run by wasmtime inside
  `Plugins/x86_64/libsimrailwasmruntime.dll`. Modules draw with **Dear ImGui**
  behind a `UiPlatform` layer, and `present()` hands the host an `ImDrawData`.
- **One module can draw a whole cab.** `traxx_renderer` draws every E186 screen
  (main display, speedometer, radio) onto one 2048x2048 sheet that the game maps
  onto the screens. Replacing it blanks them all.
- Bitmaps (dial faces, day/night page backgrounds, icons) and fonts are packed
  into one atlas texture (1141x7336 for the E186).
- Modules talk over a **message bus** of named channels ("sockets"). Unity is
  just another participant (`BusRouter_createSocket`,
  `BusSocket_broadcast/sendTo/receive`).
- Each module has a file root: cab screens read from `screens/res/`, the ETCS
  pair (`dmi`, `evc`) from `screens/etcs/`.
- The game does **not** check module integrity. `write_file` doesn't land on
  disk, and module `debug_print` output doesn't appear in the game log
  (`%USERPROFILE%\AppData\LocalLow\SimKol\SimRail\logs`).
- Cab buttons don't reach the display over the bus. Cab screens only receive
  `pyscreen`; their `io` socket and outgoing traffic were empty in the E186
  captures. Buttons go through the game's input system
  (`physics_input_traxx_e186/display1_F1`, ...).

| Module | Sockets | Notes |
|---|---|---|
| `traxx_renderer` (E186), `36wed`, `dragon2` | `pyscreen`, `io` | |
| `en76_renderer`, `en96_renderer`, `pendolino`, `cd_163` | `pyscreen` | |
| `koliber`, `radio_vo67` | `pyscreen` | radios |
| `dmi` | `evc_dmi` (`DMI_`) | ETCS display; files from `screens/etcs/` |
| `evc` | `evc_sim` (`SRV_` and `EVC_`), `evc_logging`, `evc_dmi` (`EVC_`) | ETCS logic, no UI imports; files from `screens/etcs/` |

`evc` and `dmi` are SimRail builds of the open-source cesarBLG ETCS EVC/DMI
(github.com/cesarBLG/ETCS, MPL-2.0). Nothing of it is copied here.

## The host

One environment-neutral core (`src/host/`, `src/tap.mjs`, `src/imgui_draw.mjs`,
`src/raster.mjs`, `src/ring.mjs`) runs in Node and in the browser. It uses no
`node:*`, DOM or `Buffer` APIs; everything outside the guest is injected:

| Dependency | Interface | Node | Browser |
|---|---|---|---|
| FileSource | `read(path) -> Uint8Array \| undefined` (synchronous), `write?(path, bytes)` | `DirFiles` (`src/node/files.mjs`) | `HttpFileSource` (`web/files.mjs`): sync XHR per file, cached; preloads the paths the module read on earlier loads (`localStorage`) |
| Clock | `ManualClock` (`src/host/timers.mjs`): `now()` ms (number), `schedule`, `advance`, `set` | simulated or `Date.now()` deltas | `requestAnimationFrame` deltas |
| Bus | `Bus` (`src/host/bus.mjs`): channels, peers `{tag, index}`, `send_to`, `broadcast_tid`, `broadcast`, observers | shared by evc + dmi in cohost | private per screen |
| TextureStore | `create(w, h, rgba) -> id`, `destroy(id)`; `rgba` is a view into guest memory, copy or upload it during the call | `TextureStore` (`src/host/ui_abi.mjs`) | `WebGLRenderer` (`web/renderer.mjs`) |
| Presenter | `present(draw)` with draw data copied out of the guest | `LastFrame` + `src/node/png_out.mjs` | `WebGLRenderer.draw` |

The UI part is optional: `loadScreen` only attaches `simrail_ui_v1` if the
module imports it (evc doesn't).

### Rules the core enforces

- **One tick, everywhere**: `step(clock, screens, ms)` (`src/host/loop.mjs`)
  advances the clock (due `delay` timers fire in order), pumps bus traffic
  until quiet, runs `beforeFrame` (sim statements, input, feed records), pumps,
  asks each UI screen for a frame, pumps again. Node CLIs and the browser's rAF
  loop call the same function; only the source of `ms` differs.
- **No re-entrancy**: bus events and feed records are only queued
  (`BaseAbi.inject`, `Feed.push`, bus `onEvent`) and reach a guest in
  `BaseAbi.pump()`, called from the loop, never from inside another guest's
  import or from an async stream callback. Queues are capped at 4096 events per
  socket (oldest dropped).
- **Memory ownership**: the host `alloc_mem`s a copy of each received message
  and of each file read; **the guest frees both**. The host never frees them.

### Module layout

| Path | What |
|---|---|
| `src/host/guest.mjs` | `Guest` (instance, memory helpers, `start()`), `Future` (one-shot guest callback) |
| `src/host/base_abi.mjs` | `simrail_base_v1`: files, timer, `delay`, sockets, quit; `inject()` queues, `pump()` delivers (a guest frame between two `io` messages) |
| `src/host/ui_abi.mjs` | `simrail_ui_v1`: textures, frames (`frame()`), input (`input()`), sound stubs; `TextureStore`, `LastFrame` |
| `src/host/bus.mjs` | In-process bus, `tagName`/`tagValue` |
| `src/host/timers.mjs` | `ManualClock` |
| `src/host/loop.mjs` | `step()`, `pumpAll()` |
| `src/host/screen.mjs` | `loadScreen()`: guest + base ABI + optional UI ABI; `start()`, `shutdown()` |
| `src/host/feed.mjs` | Tap records into a screen: `Feed.push`, `Timeline` (recorded timeline), `replay()` (as fast as possible), `receivedRecords`, `isPyscreenSnapshot` |
| `src/tap.mjs` | Tap record format: `records`, `blockRecords` (prologue + ring via `mergeBlock` / `prologueOverlap`), `findMagic`, `encodeRecord`, `TapStreamParser`, `peerParts`/`peerOf`, `KIND` |
| `src/ring.mjs` | Reads instrumented ring blocks out of a guest's memory |
| `src/imgui_draw.mjs` | Reads `ImDrawData` out of module memory |
| `src/raster.mjs`, `src/png.mjs` | Software rasterizer and PNG encoder |
| `src/pyscreen.mjs` | `pyscreen` schema and snapshot decoder |
| `src/node/files.mjs` | `DirFiles`, `rootsFor(module)`, `inside()` path guard, `screensDir()` (`SIMRAIL_SCREENS`) |
| `src/node/capture.mjs` | Capture sessions: `captureBlocks`, `pickBlock`, `blockStreams` |
| `src/node/png_out.mjs` | Frame and texture PNGs |
| `src/probe.mjs`, `src/cohost.mjs`, `src/mirror.mjs` | Node CLIs, see [tools.md](tools.md) |
| `server/` | HTTP server for the browser view, see [browser-view.md](browser-view.md) |
| `web/` | Browser view: `main.mjs` (wiring, rAF loop), `renderer.mjs` (WebGL), `files.mjs`, `feed.mjs` |
| `tools/` | Capture and inspection tools, see [tools.md](tools.md) |

## Data flow

```
game: screen module (instrumented copy) --ring buffer in its memory--> memtap.ps1 --> captures/<session>/{prologue,ring}_<block>.bin
                                                                                             |
   Node:    blockStreams -> blockRecords -> receivedRecords -> replay() / Timeline -> Feed.push -> BaseAbi queue -> step() -> guest -> present -> raster -> PNG
   Browser: server/capture-stream.mjs (paced, chunked tap stream) -> TapStreamParser -> Feed.push -> ... step() on rAF -> present -> WebGL
   Live:    server/live-stream.mjs (tails the session memtap is writing: history, then new records) -> same as Browser
```

A capture block is one module instance (one ring). Records are delivered to
the socket handle they were recorded on; this works because a fresh module
opens its sockets in the same order as in the game. Peers in records are
`u64 = tag | index << 32` and reach the guest as `peer_lo = tag`,
`peer_hi = index`.

The live relay (`--live`, see [browser-view.md](browser-view.md#live-relay))
follows memtap's files instead of a finished capture; everything after
`Feed.push` is the same.

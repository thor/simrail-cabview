// Wires a guest module to the base ABI and, if the module imports
// simrail_ui_v1, the UI ABI. Environment-neutral.
//
//   const s = await loadScreen(wasmBytesOrModule, { name, files, clock, bus, ui: { textures, presenter } });
//   s.start(); ... step(clock, [s], ms)   (src/host/loop.mjs)
//
// files:  FileSource { read(path) -> Uint8Array | undefined (synchronous), write?(path, bytes) }
// clock:  ManualClock (src/host/timers.mjs)
// bus:    Bus (src/host/bus.mjs); defaults to a private one
// ui:     { textures: TextureStore, presenter: { present(draw) } } (src/host/ui_abi.mjs)
// Modules without simrail_ui_v1 imports (evc) get no UI: s.ui is undefined.
import { Guest } from './guest.mjs';
import { BaseAbi } from './base_abi.mjs';
import { UiAbi } from './ui_abi.mjs';
import { Bus } from './bus.mjs';

const UI = 'simrail_ui_v1';

export async function loadScreen(module, { name, files, clock, bus = new Bus(), ui, log = () => {}, onQuit, trace, onMissing } = {}) {
  if (!(module instanceof WebAssembly.Module)) module = await WebAssembly.compile(module);
  const hasUi = WebAssembly.Module.imports(module).some(i => i.module === UI);
  if (hasUi && !ui?.textures) throw new Error(`${name ?? 'module'} imports ${UI}: pass ui: { textures, presenter }`);
  const guest = new Guest(name);
  const base = new BaseAbi(guest, { files, clock, bus, log, onQuit });
  const uiAbi = base.ui = hasUi ? new UiAbi(guest, { ...ui, log }) : undefined;
  const namespaces = { simrail_base_v1: base.imports };
  if (uiAbi) namespaces[UI] = uiAbi.imports;
  await guest.instantiate(module, namespaces, { trace, onMissing });
  return {
    name, guest, base, ui: uiAbi,
    // _initialize() then init(), as the game does.
    start: () => guest.start(),
    // Host-initiated shutdown: resolve on_quit, cancel pending receives and UI futures.
    shutdown() {
      base.shutdown();
      uiAbi?.presentRequest?.cancel();
      uiAbi?.inputFuture?.cancel();
    },
  };
}

// One running screen module: composes the base and (if imported) UI
// namespaces and starts the module. Environment-neutral.
import { instantiate, start } from './module.mjs';
import { baseImports } from './base.mjs';
import { uiImports } from './ui.mjs';

// source: wasm bytes or WebAssembly.Module. options: see baseImports and
// uiImports, plus onCall/onMissing (instantiate) and log (debug_print).
export async function loadScreen(source, { files, clock, bus, log, textures, onPresent, onBrightness, onVolume, onCall, onMissing, autostart = true } = {}) {
  const base = baseImports({ files, clock, bus, log });
  const ui = uiImports({ textures, onPresent, onBrightness, onVolume });
  const { guest, namespaces } = await instantiate(source, [base, ui], { onCall, onMissing });
  if (namespaces.has(ui.namespace) && !textures) throw new Error('module imports simrail_ui_v1: pass a texture store');
  const screen = {
    guest,
    sockets: base.sockets,
    timers: base.timers,
    quit: base.quit,
    ui: namespaces.has(ui.namespace) ? ui : null,
    start: () => start(guest),
    // Cancel all pending callbacks before dropping the module.
    dispose() {
      base.dispose();
      ui.presentRequest.cancel(guest);
      ui.inputEvent.cancel(guest);
    },
  };
  if (autostart) screen.initResult = screen.start();
  return screen;
}

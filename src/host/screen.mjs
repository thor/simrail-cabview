// Wires a guest module to the base ABI and, if it is given UI dependencies,
// the UI ABI. Environment-neutral.
//
//   const s = await loadScreen(wasmBytesOrModule, { name, files, clock, bus, ui: { textures, presenter } });
//   s.guest.start(); ... s.base.pump(); s.ui.frame();
//
// Modules without simrail_ui_v1 imports (evc) need no ui option.
import { Guest } from './guest.mjs';
import { BaseAbi } from './base_abi.mjs';
import { UiAbi } from './ui_abi.mjs';

export async function loadScreen(module, { name, files, clock, bus, ui, log = () => {}, onQuit, trace, onMissing } = {}) {
  const guest = new Guest(name);
  const base = new BaseAbi(guest, { files, clock, bus, log, onQuit });
  const uiAbi = ui ? new UiAbi(guest, { ...ui, log }) : undefined;
  const namespaces = { simrail_base_v1: base.imports };
  if (uiAbi) namespaces.simrail_ui_v1 = uiAbi.imports;
  await guest.instantiate(module, namespaces, { trace, onMissing });
  return { guest, base, ui: uiAbi };
}

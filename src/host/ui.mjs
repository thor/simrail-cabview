// simrail_ui_v1: textures, frames and input. Environment-neutral; injected:
//   textures: TextureStore { create(w, h, rgba) -> id, destroy(id) }
//             rgba is a view into guest memory, valid only during the call
//             (copy or upload it right away).
//   onPresent(drawData): a frame, as read by src/imgui_draw.mjs (copied).
//   onBrightness(f32), onVolume(f32): optional.
import { Callback } from './module.mjs';
import { readDrawData } from '../imgui_draw.mjs';

export function uiImports({ textures, onPresent = () => {}, onBrightness, onVolume }) {
  let guest;
  const presentRequest = new Callback(), inputEvent = new Callback();

  const imports = {
    texture_create: (w, h, ptr) => textures.create(w, h, guest.view(ptr, w * h * 4)),
    texture_destroy: id => { textures.destroy(id); },
    present: ptr => onPresent(readDrawData(guest.memory.buffer, ptr)),
    on_present_request: (fn, cancel, fulfiller) => presentRequest.set(fn, cancel, fulfiller),
    on_input_event: (fn, cancel, fulfiller) => inputEvent.set(fn, cancel, fulfiller),
    set_brightness: v => { onBrightness?.(v); },
    set_volume: v => { onVolume?.(v); },
  };

  return {
    namespace: 'simrail_ui_v1',
    bind(g) { guest = g; return imports; },
    presentRequest,
    inputEvent,
    // Ask the guest for a frame; it calls present() unless it is swapping
    // in a rebuilt atlas. Returns false if no frame was requested.
    requestFrame: () => presentRequest.fire(guest),
    input: (type, x, y) => inputEvent.fire(guest, type, x, y),
  };
}

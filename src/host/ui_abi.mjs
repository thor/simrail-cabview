// simrail_ui_v1: textures, frames, input, sound. Environment-neutral; the
// outside world is injected:
//   textures:  { create(w, h, rgba) -> id, destroy(id) }  (TextureStore below; web/renderer.mjs)
//              rgba is a view into guest memory, valid only during the call:
//              copy or upload it right away
//   presenter: { present(drawData) }  drawData from imgui_draw.mjs (copied out of the guest)
//   log(text)
import { readDrawData } from '../imgui_draw.mjs';

export class UiAbi {
  constructor(guest, { textures = new TextureStore(), presenter = { present() {} }, log = () => {} } = {}) {
    Object.assign(this, { guest, textures, presenter, log });
    this.presentRequest = undefined;
    this.frames = 0; // frames asked for
    this.inputFuture = undefined;
    this.volume = 1;
    this.brightness = 1;
    this.nextSound = 1;
  }

  get imports() {
    const g = this.guest;
    return {
      texture_create: (w, h, ptr) => this.textures.create(w, h, g.sub(ptr, w * h * 4)),
      texture_destroy: id => this.textures.destroy(id),
      on_present_request: (fn, cancel, ful) => { this.presentRequest = g.future(fn, cancel, ful); },
      present: ptr => this.presenter.present(readDrawData(g.buffer, ptr)),
      on_input_event: (fn, cancel, ful) => { this.inputFuture = g.future(fn, cancel, ful); },
      set_volume: v => { this.volume = v; },
      set_brightness: v => { this.brightness = v; },
      // Sounds are accepted but not played.
      sound_create: () => this.nextSound++,
      sound_destroy: () => {},
      source_create: () => this.nextSound++,
      source_destroy: () => {},
    };
  }

  // Ask the guest to draw one frame; it re-registers for the next one.
  // Returns false if it has no frame request pending.
  frame() {
    const f = this.presentRequest;
    if (!f) return false;
    this.presentRequest = undefined;
    this.frames++;
    f.resolve();
    return true;
  }

  // fn(fulfiller, u32 type, f32 x, f32 y): type 0 = press, 2 = move,
  // 1 = release; x, y normalized 0..1 with y up.
  input(type, x, y) {
    const f = this.inputFuture;
    if (!f) return false;
    this.inputFuture = undefined;
    f.resolve(type, x, y);
    return true;
  }
}

// Textures by id, as { w, h, pixels: Uint8Array RGBA } (what raster.mjs reads).
// Keeps a copy of each upload.
export class TextureStore extends Map {
  constructor() { super(); this.nextId = 1; }
  create(w, h, rgba) { const id = this.nextId++; this.set(id, { w, h, pixels: rgba.slice() }); return id; }
  destroy(id) { this.delete(id); }
}

// Keeps the most recent frame.
export class LastFrame {
  constructor(onFrame = () => {}) { this.draw = undefined; this.count = 0; this.onFrame = onFrame; }
  present(draw) { this.draw = draw; this.count++; this.onFrame(draw); }
}

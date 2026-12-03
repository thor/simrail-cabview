// simrail_ui_v1: textures, frames, input, sound. Environment-neutral; the
// outside world is injected:
//   textures:  { create(w, h, rgbaBytes) -> id, destroy(id) }  (TextureStore below)
//   presenter: { present(drawData) }  drawData from imgui_draw.mjs (copied out of the guest)
//   log(text)
import { readDrawData } from '../imgui_draw.mjs';

export class UiAbi {
  constructor(guest, { textures = new TextureStore(), presenter = { present() {} }, log = () => {} } = {}) {
    Object.assign(this, { guest, textures, presenter, log });
    this.presentRequest = undefined;
    this.inputFuture = undefined;
    this.volume = 1;
    this.brightness = 1;
    this.nextSound = 1;
  }

  get imports() {
    const g = this.guest;
    return {
      texture_create: (w, h, ptr) => this.textures.create(w, h, g.copyOut(ptr, w * h * 4)),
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
    f.resolve();
    return true;
  }

  // fn(fulfiller, u32 type, f32 x, f32 y).
  input(type, x, y) {
    const f = this.inputFuture;
    if (!f) return false;
    this.inputFuture = undefined;
    f.resolve(type, x, y);
    return true;
  }
}

// Textures by id, as { w, h, pixels: Uint8Array RGBA } (what raster.mjs reads).
export class TextureStore extends Map {
  constructor() { super(); this.nextId = 1; }
  create(w, h, pixels) { const id = this.nextId++; this.set(id, { w, h, pixels }); return id; }
  destroy(id) { this.delete(id); }
}

// Keeps the most recent frame.
export class LastFrame {
  constructor(onFrame = () => {}) { this.draw = undefined; this.count = 0; this.onFrame = onFrame; }
  present(draw) { this.draw = draw; this.count++; this.onFrame(draw); }
}

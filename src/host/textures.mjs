// In-memory TextureStore (see ui.mjs): keeps RGBA copies, for the software
// rasterizer (src/raster.mjs) and tests.
export class MemoryTextureStore extends Map {
  #next = 1;

  create(w, h, rgba) {
    const id = this.#next++;
    this.set(id, { w, h, pixels: rgba.slice() });
    return id;
  }

  destroy(id) { this.delete(id); }
}

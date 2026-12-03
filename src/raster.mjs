// Minimal software rasterizer for ImGui draw data: textured, vertex-coloured,
// alpha-blended triangles with clip rectangles. Good enough to check frames
// offline; the browser uses WebGL instead.
import { VERT_SIZE } from './imgui_draw.mjs';

// textures: Map(id -> {w, h, pixels: Uint8Array RGBA})
export function render(draw, textures, scale = 1) {
  const W = Math.round(draw.displaySize[0] * scale), H = Math.round(draw.displaySize[1] * scale);
  const out = new Uint8Array(W * H * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255; // opaque black background
  const [ox, oy] = draw.displayPos;

  for (const list of draw.lists) {
    const v = new DataView(list.vtx);
    const vert = i => {
      const at = i * VERT_SIZE, c = v.getUint32(at + 16, true);
      return {
        x: (v.getFloat32(at, true) - ox) * scale, y: (v.getFloat32(at + 4, true) - oy) * scale,
        u: v.getFloat32(at + 8, true), w: v.getFloat32(at + 12, true),
        r: c & 255, g: (c >> 8) & 255, b: (c >> 16) & 255, a: c >>> 24,
      };
    };
    for (const cmd of list.cmds) {
      if (cmd.callback) continue;
      const tex = textures.get(cmd.texture);
      const clip = cmd.clip.map((c, k) => (c - (k % 2 ? oy : ox)) * scale);
      for (let e = 0; e < cmd.elemCount; e += 3) {
        const ids = [0, 1, 2].map(k => list.idx[cmd.idxOffset + e + k] + cmd.vtxOffset);
        triangle(out, W, H, ids.map(vert), tex, clip);
      }
    }
  }
  return { width: W, height: H, pixels: out };
}

function triangle(out, W, H, [a, b, c], tex, clip) {
  const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
  if (area === 0) return;
  const x0 = Math.max(Math.floor(Math.min(a.x, b.x, c.x)), Math.floor(clip[0]), 0);
  const x1 = Math.min(Math.ceil(Math.max(a.x, b.x, c.x)), Math.ceil(clip[2]), W);
  const y0 = Math.max(Math.floor(Math.min(a.y, b.y, c.y)), Math.floor(clip[1]), 0);
  const y1 = Math.min(Math.ceil(Math.max(a.y, b.y, c.y)), Math.ceil(clip[3]), H);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((b.x - px) * (c.y - py) - (c.x - px) * (b.y - py)) / area;
      const w1 = ((c.x - px) * (a.y - py) - (a.x - px) * (c.y - py)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      let r = w0 * a.r + w1 * b.r + w2 * c.r, g = w0 * a.g + w1 * b.g + w2 * c.g;
      let bl = w0 * a.b + w1 * b.b + w2 * c.b, al = w0 * a.a + w1 * b.a + w2 * c.a;
      if (tex) {
        // SimrailUiPlatform::draw_image emits bitmap quads with negated UVs
        // (fonts and solid fills use positive UVs), so sample at |uv|.
        const u = Math.abs(w0 * a.u + w1 * b.u + w2 * c.u), v = Math.abs(w0 * a.w + w1 * b.w + w2 * c.w);
        const tx = Math.min(tex.w - 1, Math.max(0, Math.floor(u * tex.w)));
        const ty = Math.min(tex.h - 1, Math.max(0, Math.floor(v * tex.h)));
        const t = (ty * tex.w + tx) * 4;
        r *= tex.pixels[t] / 255; g *= tex.pixels[t + 1] / 255;
        bl *= tex.pixels[t + 2] / 255; al *= tex.pixels[t + 3] / 255;
      }
      const o = (y * W + x) * 4, k = al / 255;
      out[o] = out[o] * (1 - k) + r * k;
      out[o + 1] = out[o + 1] * (1 - k) + g * k;
      out[o + 2] = out[o + 2] * (1 - k) + bl * k;
    }
  }
}

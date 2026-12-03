// WebGL (1.0, GLSL 100) renderer for ImGui draw data read by
// src/imgui_draw.mjs. Also the TextureStore for src/host/ui_abi.mjs, so atlas
// uploads go straight to the GPU.
import { VERT_SIZE } from '../src/imgui_draw.mjs';

const VS = `
attribute vec2 a_pos;
attribute vec2 a_uv;
attribute vec4 a_col;
uniform vec4 u_view; // x, y, w, h of the drawn region in display coordinates
varying vec2 v_uv;
varying vec4 v_col;
void main() {
  vec2 p = (a_pos - u_view.xy) / u_view.zw;
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
  v_uv = a_uv;
  v_col = a_col;
}`;

// draw_image emits bitmap quads with negated UVs; fonts and fills use
// positive UVs. Sample at |uv|, straight alpha.
// highp where available: the atlas is 7336 texels tall, and mediump (fp16 on
// mobile GPUs) would put UVs several texel rows off.
const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGHP
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_tex;
varying vec2 v_uv;
varying vec4 v_col;
void main() {
  gl_FragColor = v_col * texture2D(u_tex, abs(v_uv));
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

export class WebGLRenderer {
  #textures = new Map();
  #next = 1;

  // maxTexture: optional lower limit, to test the downsampling path on desktop.
  constructor(canvas, { maxTexture = Infinity } = {}) {
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL is not available');
    this.gl = gl;
    this.canvas = canvas;
    this.maxTexture = Math.min(maxTexture, gl.getParameter(gl.MAX_TEXTURE_SIZE));

    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    this.prog = prog;
    this.loc = {
      pos: gl.getAttribLocation(prog, 'a_pos'),
      uv: gl.getAttribLocation(prog, 'a_uv'),
      col: gl.getAttribLocation(prog, 'a_col'),
      view: gl.getUniformLocation(prog, 'u_view'),
      tex: gl.getUniformLocation(prog, 'u_tex'),
    };
    this.vbo = gl.createBuffer();
    this.ibo = gl.createBuffer();
    this.error = null;
    // The module can't re-upload its atlas, so a lost context (tablet
    // backgrounded, memory pressure) is reported; the page reloads on restore.
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.error = 'WebGL context lost'; this.onContextLost?.(); });
  }

  // Halve a texture with a 2x2 box filter (for atlases over MAX_TEXTURE_SIZE).
  static #halve(w, h, rgba) {
    const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), out = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      for (let c = 0; c < 4; c++) {
        const at = (yy, xx) => rgba[(Math.min(yy, h - 1) * w + Math.min(xx, w - 1)) * 4 + c];
        out[(y * W + x) * 4 + c] = (at(2 * y, 2 * x) + at(2 * y, 2 * x + 1) + at(2 * y + 1, 2 * x) + at(2 * y + 1, 2 * x + 1) + 2) >> 2;
      }
    }
    return [W, H, out];
  }

  // TextureStore: rgba is a view into guest memory; texImage2D copies it.
  create(w, h, rgba) {
    const gl = this.gl, id = this.#next++;
    // UVs are normalised, so a downsampled atlas still maps; text gets softer.
    while (w > this.maxTexture || h > this.maxTexture) {
      console.warn(`texture ${w}x${h} exceeds MAX_TEXTURE_SIZE ${this.maxTexture}, halving`);
      [w, h, rgba] = WebGLRenderer.#halve(w, h, rgba);
      this.downsampled = true;
    }
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    // NPOT (the atlas is 1141x7336): clamp, no mipmaps.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array(rgba.buffer, rgba.byteOffset, w * h * 4));
    this.#textures.set(id, t);
    return id;
  }

  destroy(id) {
    const t = this.#textures.get(id);
    if (t) this.gl.deleteTexture(t);
    this.#textures.delete(id);
  }

  // Draw a frame. view: { x, y, w, h } in display coordinates (default: the
  // whole display); the canvas is sized to view * scale.
  draw(draw, view = null, scale = 1) {
    const gl = this.gl, L = this.loc;
    const [ox, oy] = draw.displayPos;
    const v = view ?? { x: ox, y: oy, w: draw.displaySize[0], h: draw.displaySize[1] };
    const W = Math.round(v.w * scale), H = Math.round(v.h * scale);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }

    gl.viewport(0, 0, W, H);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.prog);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.SCISSOR_TEST);
    // The canvas is rounded to whole pixels: project over W/scale so geometry
    // and scissor use the same scale.
    gl.uniform4f(L.view, v.x, v.y, W / scale, H / scale);
    gl.uniform1i(L.tex, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.enableVertexAttribArray(L.pos);
    gl.enableVertexAttribArray(L.uv);
    gl.enableVertexAttribArray(L.col);

    for (const list of draw.lists) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, list.vtx, gl.STREAM_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, list.idx, gl.STREAM_DRAW);
      let boundOffset = -1;
      for (const cmd of list.cmds) {
        if (cmd.callback || !cmd.elemCount) continue;
        const tex = this.#textures.get(cmd.texture);
        if (!tex) continue;
        // Clip rect (display coords, y down) -> framebuffer scissor (y up).
        const x0 = Math.max(cmd.clip[0], v.x), y0 = Math.max(cmd.clip[1], v.y);
        const x1 = Math.min(cmd.clip[2], v.x + v.w), y1 = Math.min(cmd.clip[3], v.y + v.h);
        if (x1 <= x0 || y1 <= y0) continue;
        const sx = Math.floor((x0 - v.x) * scale), sy = Math.floor((v.y + v.h - y1) * scale);
        gl.scissor(sx, sy, Math.ceil((x1 - v.x) * scale) - sx, Math.ceil((v.y + v.h - y0) * scale) - sy);
        // WebGL 1 has no base-vertex draws: rebind the attributes at VtxOffset.
        if (cmd.vtxOffset !== boundOffset) {
          const base = cmd.vtxOffset * VERT_SIZE;
          gl.vertexAttribPointer(L.pos, 2, gl.FLOAT, false, VERT_SIZE, base);
          gl.vertexAttribPointer(L.uv, 2, gl.FLOAT, false, VERT_SIZE, base + 8);
          gl.vertexAttribPointer(L.col, 4, gl.UNSIGNED_BYTE, true, VERT_SIZE, base + 16);
          boundOffset = cmd.vtxOffset;
        }
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.drawElements(gl.TRIANGLES, cmd.elemCount, gl.UNSIGNED_SHORT, cmd.idxOffset * 2);
      }
    }
  }
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitView, frameFor, fixedScale } from './fit.mjs';
import { toModule } from './input.mjs';
import { clientToRegion } from './swipe.mjs';
import { bitmapRects } from './renderer.mjs';

const dmi = { x: 0, y: 0, w: 640, h: 480 };

test('DMI in a 1600x1000 window: drawn at 1333x1000 in a 1600x1000 canvas, not 640x480 stretched', () => {
  const f = frameFor(dmi, { width: 1600, height: 1000 });
  assert.equal(f.scale, 1000 / 480);
  assert.deepEqual([f.width, f.height, f.x, f.y, f.w, f.h], [1600, 1000, 133, 0, 1333, 1000]);
});

test('fits one side exactly, centred on whole pixels, as the renderer rounds', () => {
  for (const [cw, ch] of [[1600, 1000], [2133, 1600], [801, 1203], [1080, 2400], [3, 2]]) {
    for (const view of [dmi, { x: 1280, y: 12, w: 480, h: 292 }]) {
      const f = fitView(view, cw, ch);
      assert.ok(f.w <= cw && f.h <= ch, `${cw}x${ch}`);
      assert.ok(f.w === cw || f.h === ch, `fills one side ${cw}x${ch}`);
      assert.equal(f.w, Math.round(view.w * f.scale));
      assert.ok(Number.isInteger(f.x) && Number.isInteger(f.y) && Math.abs(cw - f.w - 2 * f.x) <= 1 && Math.abs(ch - f.h - 2 * f.y) <= 1);
    }
  }
});

test('maxPx caps the canvas; empty canvas falls back to scale 1', () => {
  const f = frameFor(dmi, { width: 7680, height: 4320 }, 4096);
  assert.deepEqual([f.width, f.height, f.w, f.h], [4096, 4096, 4096, 3072]);
  assert.equal(fitView(dmi, 0, 0).scale, 1);
});

test('input on a letterboxed full-window canvas lands on the same display point', () => {
  // devicePixelRatio 1.5: CSS 1000x700 -> canvas 1500x1050.
  const f = frameFor(dmi, { width: 1500, height: 1050 });
  const rect = { left: 0, top: 0, width: 1000, height: 700 };
  const at = (dx, dy) => [(f.x + dx * f.scale) / 1.5, (f.y + dy * f.scale) / 1.5]; // display -> client
  for (const [dx, dy] of [[320, 240], [10, 470], [630, 5]]) {
    const [cx, cy] = at(dx, dy);
    const p = toModule(cx, cy, { rect, canvas: [f.width, f.height], scale: f.scale, origin: [f.x, f.y], display: dmi });
    assert.ok(p.inside);
    assert.ok(Math.abs(p.x * 640 - dx) < 1e-6 && Math.abs((1 - p.y) * 480 - dy) < 1e-6, `${dx},${dy}`);
    const r = clientToRegion({ getBoundingClientRect: () => rect }, [0, 0, 640, 480], cx, cy);
    assert.ok(Math.abs(r.x - dx) < 0.5 && Math.abs(r.y - dy) < 0.5, `swipe ${dx},${dy}`);
  }
  // The letterbox is not on the screen.
  assert.equal(toModule(2, 350, { rect, canvas: [f.width, f.height], scale: f.scale, origin: [f.x, f.y], display: dmi }).inside, false);
});

test('scale parameter: a number fixes it, absent or fit sizes to the screen', () => {
  assert.equal(fixedScale(new URLSearchParams('scale=1.5')), 1.5);
  assert.equal(fixedScale(new URLSearchParams('')), null);
  assert.equal(fixedScale(new URLSearchParams('scale=fit')), null);
});

test('bitmapRects: UV rect per vertex of negative-UV quads, zero for glyphs', () => {
  // Two quads (4 vertices each, 6 indices): a glyph (positive UV), a bitmap (negated UV).
  const verts = [
    [0, 0, 0.1, 0.1], [8, 0, 0.2, 0.1], [8, 8, 0.2, 0.2], [0, 8, 0.1, 0.2],
    [10, 0, -0.5, -0.25], [42, 0, -0.75, -0.25], [42, 32, -0.75, -0.5], [10, 32, -0.5, -0.5],
  ];
  const vtx = new ArrayBuffer(verts.length * 20), dv = new DataView(vtx);
  verts.forEach((v, i) => v.forEach((x, k) => dv.setFloat32(i * 20 + k * 4, x, true)));
  const idx = new Uint16Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  const r = bitmapRects({ vtx, idx, cmds: [{ elemCount: 12, idxOffset: 0, vtxOffset: 0 }] });
  assert.deepEqual([...r.slice(0, 16)], Array(16).fill(0));
  for (let i = 4; i < 8; i++) assert.deepEqual([...r.slice(i * 4, i * 4 + 4)], [0.5, 0.25, 0.75, 0.5]);
});

test('bitmapRects: a lone triangle before a bitmap quad does not shift the quads', () => {
  // A filled triangle (3 indices, e.g. a needle tip), a bitmap quad, a glyph quad:
  // grouping by 6 from the command start mixed them (sheared dials, smeared text).
  const verts = [
    [0, 0, 0.9, 0.9], [8, 0, 0.9, 0.9], [8, 8, 0.9, 0.9],
    [10, 0, -0.5, -0.25], [42, 0, -0.75, -0.25], [42, 32, -0.75, -0.5], [10, 32, -0.5, -0.5],
    [0, 0, 0.1, 0.1], [8, 0, 0.2, 0.1], [8, 8, 0.2, 0.2], [0, 8, 0.1, 0.2],
  ];
  const vtx = new ArrayBuffer(verts.length * 20), dv = new DataView(vtx);
  verts.forEach((v, i) => v.forEach((x, k) => dv.setFloat32(i * 20 + k * 4, x, true)));
  const idx = new Uint16Array([0, 1, 2, 3, 4, 5, 3, 5, 6, 7, 8, 9, 7, 9, 10]);
  const r = bitmapRects({ vtx, idx, cmds: [{ elemCount: 15, idxOffset: 0, vtxOffset: 0 }] });
  for (let i = 3; i < 7; i++) assert.deepEqual([...r.slice(i * 4, i * 4 + 4)], [0.5, 0.25, 0.75, 0.5]);
  assert.deepEqual([...r.slice(0, 12)], Array(12).fill(0));
  assert.deepEqual([...r.slice(28)], Array(16).fill(0));
});

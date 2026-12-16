import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gridSize, cellRects, tapCell, pickLayout } from './layout.mjs';

test('grid size: side by side on landscape, stacked on portrait, 2 + 1 for three on 16:9', () => {
  assert.deepEqual(gridSize(1, 1600, 900), { cols: 1, rows: 1 });
  assert.deepEqual(gridSize(2, 1600, 900), { cols: 2, rows: 1 });
  assert.deepEqual(gridSize(2, 800, 1280), { cols: 1, rows: 2 });
  assert.deepEqual(gridSize(3, 1600, 900), { cols: 2, rows: 2 });
  assert.deepEqual(gridSize(3, 3000, 600), { cols: 3, rows: 1 });
  assert.deepEqual(gridSize(4, 1600, 900), { cols: 2, rows: 2 });
});

test('cell rects: a short last row is centred, gaps between cells', () => {
  assert.deepEqual(cellRects(3, 1600, 900, 4 / 3, 10), [
    { x: 0, y: 0, w: 795, h: 445 },
    { x: 805, y: 0, w: 795, h: 445 },
    { x: 402.5, y: 455, w: 795, h: 445 },
  ]);
  assert.deepEqual(cellRects(1, 1600, 900, 4 / 3), [{ x: 0, y: 0, w: 1600, h: 900 }]);
});

test('a tap goes to the screen under it, in its display coordinates (cropped, letterboxed)', () => {
  const rects = cellRects(3, 1600, 900, 4 / 3, 10);
  const canvases = rects.map(r => ({ getBoundingClientRect: () => ({ left: r.x, top: r.y, width: r.w, height: r.h }) }));
  // E186 main, speedometer, radio: cropped regions of one 2048x2048 sheet.
  const regions = [[120, 40, 1160, 880], [120, 1030, 1160, 870], [1280, 12, 480, 292]];
  const tap = (x, y) => {
    const p = tapCell(canvases, regions, x, y);
    return p && { i: p.i, x: Math.round(p.x), y: Math.round(p.y) };
  };
  // Centre of the second cell: the speedometer's centre.
  assert.deepEqual(tap(805 + 795 / 2, 445 / 2), { i: 1, x: 700, y: 1465 });
  // The radio is letterboxed left and right in its cell: its top-left corner.
  const k = 445 / 292, left = 402.5 + (795 - 480 * k) / 2;
  assert.deepEqual(tap(left, 455), { i: 2, x: 1280, y: 12 });
  assert.equal(tap(left - 2, 455), null); // letterbox
  assert.equal(tapCell(canvases, regions, 800, 100), null); // gap
  assert.equal(tapCell(canvases, [null, null, null], 100, 100), null); // whole display not drawn yet
});

test('layout: the URL, else this device, else one screen', () => {
  assert.equal(pickLayout(null, null), 'one');
  assert.equal(pickLayout(null, 'grid'), 'grid');
  assert.equal(pickLayout('one', 'grid'), 'one');
  assert.equal(pickLayout('grid', null), 'grid');
  assert.equal(pickLayout('nonsense', 'grid'), 'one');
});

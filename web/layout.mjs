// Grid layout of the view (web/view.mjs `layout=grid`): every selected screen
// at once, each in its own cell. Pure but for clientToRegion's canvas rect.
import { clientToRegion } from './swipe.mjs';

// 'grid' or 'one' (a screen at a time): the `layout` URL parameter, else the
// value stored on this device.
export const pickLayout = (param, stored) => ((param ?? stored) === 'grid' ? 'grid' : 'one');

// Columns and rows for n screens of aspect (w/h) in a width x height box:
// the grid in which a fitted screen is largest (ties: fewer columns). Two
// screens side by side on a landscape window, stacked on a portrait one;
// three 4:3 screens on 16:9 two above, one below.
export function gridSize(n, width, height, aspect = 4 / 3) {
  let best = { cols: 1, rows: Math.max(1, n), size: -1 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const size = Math.min(width / cols / aspect, height / rows); // fitted screen height
    if (size > best.size) best = { cols, rows, size };
  }
  return { cols: best.cols, rows: best.rows };
}

// Cell rects { x, y, w, h } (CSS px in the box) for n screens, row by row,
// `gap` px apart; a short last row is centred.
export function cellRects(n, width, height, aspect, gap = 0) {
  const { cols, rows } = gridSize(n, width, height, aspect);
  const w = (width - gap * (cols - 1)) / cols, h = (height - gap * (rows - 1)) / rows;
  return Array.from({ length: n }, (_, i) => {
    const row = Math.floor(i / cols), inRow = Math.min(cols, n - row * cols);
    const x0 = (width - inRow * w - (inRow - 1) * gap) / 2;
    return { x: x0 + (i % cols) * (w + gap), y: row * (h + gap), w, h };
  });
}

// The screen under a client point: cell canvases (drawn letterboxed, as
// object-fit: contain) and their regions [x, y, w, h] in display coordinates.
// { i, x, y } with display coordinates of screen i, or null (gap, letterbox,
// a region not known yet).
export function tapCell(canvases, regions, cx, cy) {
  for (let i = 0; i < canvases.length; i++) {
    const p = regions[i] && clientToRegion(canvases[i], regions[i], cx, cy);
    if (p) return { i, ...p };
  }
  return null;
}

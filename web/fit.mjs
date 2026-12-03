// Canvas sizing for sharp screens. By default the canvas's backing store is
// its CSS box in device pixels and the renderer draws the region into it
// letterboxed (WebGLRenderer.draw's `frame`), so the browser shows it 1:1.
// Before, the canvas was region * scale (scale 1: a 640x480 DMI) and CSS
// stretched it to the window, a bilinear upscale that blurred text and lines.
// (Sizing the canvas element to the region's shown size instead is not 1:1
// when that size is a fractional CSS pixel: Chrome resamples it.)

// The `scale` URL parameter: a number fixes canvas pixels per display unit
// (canvas = region * scale, stretched by CSS object-fit as before); absent or
// `fit` = null, size to the screen.
export function fixedScale(q) {
  const s = q.get('scale');
  return s === null || s === '' || s === 'fit' ? null : Number(s);
}

// Pure. The largest scale at which view ({ w, h }, display units) fits a
// width x height canvas, and the view's pixel rect, centred on whole pixels:
// { scale, x, y, w, h } as WebGLRenderer.draw takes and rounds it.
export function fitView(view, width, height) {
  let scale = Math.min(width / view.w, height / view.h);
  if (!(scale > 0) || !Number.isFinite(scale)) scale = 1; // hidden or empty canvas
  const w = Math.round(view.w * scale), h = Math.round(view.h * scale);
  return { scale, x: Math.max(0, Math.floor((width - w) / 2)), y: Math.max(0, Math.floor((height - h) / 2)), w, h };
}

// The canvas's CSS content box in device pixels, kept current by a
// ResizeObserver (device-pixel-content-box where supported, exact at any
// devicePixelRatio; else CSS size * devicePixelRatio, rounded). onResize()
// is called after a change so the caller can redraw.
export function deviceSize(canvas, onResize = () => {}) {
  const size = { width: 0, height: 0, exact: false };
  // The observed size is used while it agrees with CSS size * dpr to a pixel
  // (it doesn't under DevTools device emulation, which reports CSS pixels).
  const measure = () => {
    const r = canvas.getBoundingClientRect(), dpr = globalThis.devicePixelRatio || 1;
    const est = { width: Math.round(r.width * dpr), height: Math.round(r.height * dpr) };
    return size.exact && Math.abs(size.width - est.width) <= 1 && Math.abs(size.height - est.height) <= 1 ? size : est;
  };
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(([e]) => {
      const d = e.devicePixelContentBoxSize?.[0];
      size.exact = !!d;
      if (d) { size.width = d.inlineSize; size.height = d.blockSize; }
      onResize();
    });
    try { ro.observe(canvas, { box: 'device-pixel-content-box' }); } catch { ro.observe(canvas); }
  } else addEventListener('resize', onResize);
  return measure;
}

// The frame for WebGLRenderer.draw: the whole canvas (device pixels, capped
// at maxPx a side) with view centred in it.
export function frameFor(view, size, maxPx = Infinity) {
  const width = Math.min(size.width, maxPx), height = Math.min(size.height, maxPx);
  const f = fitView(view, width, height);
  return { width, height, ...f };
}

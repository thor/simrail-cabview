// Local gestures on the view: a horizontal drag is a swipe (navigation,
// never sent to the module), a press without significant movement is a tap
// (the only gesture that may become module input). Pointer events cover
// touch, pen and mouse (Safari on iPadOS included).
export const TAP_SLOP = 12;      // px a tap may move
export const SWIPE_MIN = 40;     // px, and at least SWIPE_FRACTION of the width
export const SWIPE_FRACTION = 0.12;

// handlers: onDrag(dx) while a horizontal drag is under way, onSwipe(+1|-1)
// (+1 = next, i.e. finger moved left), onCancel() when a drag snaps back,
// onTap(clientX, clientY, ms) with ms the press lasted. Returns a detach function.
export function attachGestures(el, { onDrag = () => {}, onSwipe = () => {}, onCancel = () => {}, onTap = () => {} } = {}) {
  el.style.touchAction = 'none'; // no browser pan/zoom; we classify ourselves
  let g = null; // { id, x0, y0, t0, dx, dy, moved, horizontal }

  const down = e => {
    if (g) { g = null; onCancel(); return; } // second finger: not a gesture
    if (e.button > 0) return;
    g = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: e.timeStamp, dx: 0, dy: 0, moved: false, horizontal: false };
    el.setPointerCapture?.(e.pointerId);
  };
  const move = e => {
    if (!g || e.pointerId !== g.id) return;
    g.dx = e.clientX - g.x0; g.dy = e.clientY - g.y0;
    if (!g.moved && Math.hypot(g.dx, g.dy) > TAP_SLOP) { g.moved = true; g.horizontal = Math.abs(g.dx) > Math.abs(g.dy); }
    if (g.horizontal) onDrag(g.dx);
  };
  const up = e => {
    if (!g || e.pointerId !== g.id) return;
    const s = g; g = null;
    if (!s.moved) return onTap(e.clientX, e.clientY, e.timeStamp - s.t0);
    if (s.horizontal && Math.abs(s.dx) >= Math.max(SWIPE_MIN, el.clientWidth * SWIPE_FRACTION)) return onSwipe(s.dx < 0 ? 1 : -1);
    onCancel(); // vertical or short drag: neither swipe nor tap
  };
  const cancel = e => { if (g && e.pointerId === g.id) { g = null; onCancel(); } };

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', cancel);
  return () => {
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', cancel);
  };
}

// Display coordinates of a client point on a canvas drawn with object-fit:
// contain showing region [x, y, w, h]; null outside the picture.
export function clientToRegion(canvas, region, clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  const [x, y, w, h] = region;
  const k = Math.min(r.width / w, r.height / h);
  const left = r.left + (r.width - w * k) / 2, top = r.top + (r.height - h * k) / 2;
  const u = (clientX - left) / k, v = (clientY - top) / k;
  return u >= 0 && v >= 0 && u <= w && v <= h ? { x: x + u, y: y + v } : null;
}

// Tablet input for a screen module: pointer events on the canvas become
// simrail_ui_v1 input events, ui.input(type, x, y) (src/host/ui_abi.mjs).
// Handlers only queue; flush() delivers from the host loop (step()'s
// beforeFrame), so the guest is never entered from an event handler.
//
//   const input = attachInput(canvas, screen, { view, scale, draw: () => lastDraw });
//   (scale, origin: values, or functions returning the current ones, e.g.
//   () => renderer.scale when the canvas follows the window, web/fit.mjs)
//   step(clock, [screen], dt, { beforeFrame: () => input.flush() });
//
// Modes:
//   direct  press on pointerdown, moves, release on pointerup (a single screen)
//   tap     the press is held back until the pointer is released within `slop`
//           (a tap: press + release) or stays down for `holdMs` (a long press:
//           press now, then moves and release as in direct). A pointer that
//           moves further than `slop` first is a gesture (a swipe): nothing
//           reaches the module, and onGesture(event) lets the caller take over.
// Only the first pointer is tracked; further fingers are ignored.

export const PRESS = 0, RELEASE = 1, MOVE = 2;

// Off-screen point for a cancelled press: the release lands outside every
// button, so nothing is triggered.
const OUTSIDE = [-1, -1];

// Map a client (CSS pixel) point to module coordinates: normalized 0..1 over
// the module's whole display, y up. Pure; the parts:
//   rect     the canvas element's client rect (getBoundingClientRect())
//   canvas   [width, height] in canvas pixels (the renderer sets them to view * scale)
//   fit      'contain' (object-fit: contain, centred letterbox) or 'fill'
//   view     { x, y, w, h } drawn region in display units (the crop)
//   scale    canvas pixels per display unit
//   origin   canvas pixel of the view's top-left corner (WebGLRenderer.origin;
//            not [0, 0] when the renderer letterboxes inside the canvas)
//   display  { x, y, w, h } the module's display (ImDrawData displayPos/displaySize)
// devicePixelRatio needs no term: client and rect are both CSS pixels, and
// the canvas-to-CSS ratio comes from the rect. Returns { x, y, inside }
// (inside: the point is on the drawn region, not the letterbox).
export function toModule(clientX, clientY, { rect, canvas: [cw, ch], fit = 'contain', view, scale = 1, origin = [0, 0], display }) {
  let sx = rect.width / cw, sy = rect.height / ch, ox = 0, oy = 0;
  if (fit === 'contain') {
    sx = sy = Math.min(sx, sy);
    ox = (rect.width - cw * sx) / 2;
    oy = (rect.height - ch * sy) / 2;
  }
  // Canvas pixels from the view's corner (origin: letterbox inside the canvas).
  const px = (clientX - rect.left - ox) / sx - origin[0], py = (clientY - rect.top - oy) / sy - origin[1];
  const v = view ?? display;
  const dx = v.x + px / scale, dy = v.y + py / scale; // display units
  return {
    x: (dx - display.x) / display.w,
    y: 1 - (dy - display.y) / display.h,
    inside: px >= 0 && py >= 0 && px < Math.min(cw - origin[0], v.w * scale) && py < Math.min(ch - origin[1], v.h * scale),
  };
}

// A tap at display point (x, y) (y down; cabview.onTap) on the game's screen
// of `module`, as hook commands (docs/bus-hook.md "Stream and commands"):
// press, then release. The DLL picks the module's instance that the game
// draws (the active cab's); Instance_injectInput hands the event to the
// module's on_input_event as is, so module coordinates (normalized, y up).
export function gameTap(module, x, y, draw) {
  const [dx, dy] = draw.displayPos, [w, h] = draw.displaySize;
  const at = `${((x - dx) / w).toFixed(4)} ${(1 - (y - dy) / h).toFixed(4)}`;
  return [`input ${module} ${PRESS} ${at}`, `input ${module} ${RELEASE} ${at}`];
}

// Send a gameTap() to the server (POST /hook/cmd, --inject). The release goes
// in a later request, holdMs after the press: the DLL runs all queued
// commands in one run(), and the runtime drops an event while the module's
// listener is not re-armed (it reads input in its frame loop).
export async function sendGameTap(lines, { holdMs = 150, post = postHookCommand } = {}) {
  await post(lines[0]);
  await new Promise(r => setTimeout(r, holdMs));
  await post(lines[1]);
}
const postHookCommand = async body => {
  const res = await fetch('/hook/cmd', { method: 'POST', headers: { 'X-Cabview': '1' }, body });
  if (!res.ok) throw new Error(`/hook/cmd: HTTP ${res.status} ${await res.text()}`);
};

const displayOf = draw => draw && { x: draw.displayPos[0], y: draw.displayPos[1], w: draw.displaySize[0], h: draw.displaySize[1] };

export function attachInput(canvas, screen, { view = null, scale = 1, origin = [0, 0], draw, mode = 'direct', slop = 10, holdMs = 250, onGesture = () => {} } = {}) {
  if (!screen.ui) throw new Error(`${screen.name} has no UI input`);
  const queue = [];
  let pointer = null; // { id, x0, y0, state: 'pending' | 'active' | 'gesture', timer, at }

  canvas.style.touchAction = 'none'; // no browser pan/zoom on the screen
  canvas.style.userSelect = canvas.style.webkitUserSelect = 'none';
  canvas.style.webkitTouchCallout = 'none';

  const map = e => {
    const display = displayOf(draw?.());
    if (!display) return null; // nothing drawn yet
    const style = getComputedStyle(canvas);
    return toModule(e.clientX, e.clientY, {
      rect: canvas.getBoundingClientRect(), canvas: [canvas.width, canvas.height],
      fit: style.objectFit === 'contain' ? 'contain' : 'fill', view, scale: typeof scale === 'function' ? scale() : scale,
      origin: typeof origin === 'function' ? origin() : origin, display,
    });
  };
  const push = (type, [x, y]) => {
    // Moves coalesce: only the latest position matters.
    if (type === MOVE && queue.at(-1)?.[0] === MOVE) queue.pop();
    queue.push([type, x, y]);
  };
  const commit = () => {
    clearTimeout(pointer.timer);
    pointer.state = 'active';
    push(PRESS, pointer.at);
  };
  const end = () => { clearTimeout(pointer?.timer); pointer = null; };

  const down = e => {
    if (pointer || e.button > 0) return;
    const p = map(e);
    if (!p?.inside) return;
    e.preventDefault();
    pointer = { id: e.pointerId, x0: e.clientX, y0: e.clientY, state: 'pending', at: [p.x, p.y] };
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    if (mode === 'tap') pointer.timer = setTimeout(() => pointer?.state === 'pending' && commit(), holdMs);
    else commit();
  };
  const move = e => {
    if (pointer?.id !== e.pointerId) return;
    const p = map(e);
    if (!p) return;
    if (pointer.state === 'pending') {
      if (Math.hypot(e.clientX - pointer.x0, e.clientY - pointer.y0) <= slop) return;
      clearTimeout(pointer.timer);
      pointer.state = 'gesture';
      try { canvas.releasePointerCapture(e.pointerId); } catch {}
      onGesture(e);
    } else if (pointer.state === 'active') push(MOVE, [p.x, p.y]);
  };
  const up = e => {
    if (pointer?.id !== e.pointerId) return;
    const p = map(e);
    if (pointer.state === 'pending') commit();
    if (pointer.state === 'active') push(RELEASE, p ? [p.x, p.y] : OUTSIDE);
    end();
  };
  const cancel = e => {
    if (e && pointer?.id !== e.pointerId) return;
    if (pointer?.state === 'active') push(RELEASE, OUTSIDE);
    end();
  };

  const listeners = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: cancel, lostpointercapture: e => pointer?.state === 'active' && cancel(e) };
  for (const [k, f] of Object.entries(listeners)) canvas.addEventListener(k, f);

  return {
    get pending() { return queue.length; },
    get active() { return pointer?.state === 'active'; },
    delivered: 0,
    // Call from the host loop. Delivers queued events while the module has an
    // input listener; at most one press or release per call, so the module
    // draws a frame between a press and its release.
    flush() {
      while (queue.length) {
        const [type, x, y] = queue[0];
        if (!screen.ui.input(type, x, y)) return; // no listener yet: next frame
        queue.shift();
        this.delivered++;
        if (type !== MOVE) return;
      }
    },
    // Abort the current press (e.g. the caller decided it is a swipe after all).
    cancel: () => cancel(),
    detach() {
      cancel();
      for (const [k, f] of Object.entries(listeners)) canvas.removeEventListener(k, f);
    },
  };
}

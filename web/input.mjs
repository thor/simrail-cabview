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
// Queue entry [WAIT, ms]: flushInput() holds the next events back ms.
export const WAIT = 'wait';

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

// Display point (x, y) (y down; cabview.onTap) in module coordinates
// (normalized over the drawn display, y up), as ui.input() takes them.
export const tapPoint = (x, y, draw) => [(x - draw.displayPos[0]) / draw.displaySize[0], 1 - (y - draw.displayPos[1]) / draw.displaySize[1]];

// A press held at least LONG_PRESS ms is a long press: the game and the
// page's module hold it as long as the finger did (the DMI's delay-type
// buttons, Shunting and the SR acknowledgement, need 2 s), up to MAX_HOLD
// (the DLL's cap). Shorter presses stay plain taps (the DLL's short hold;
// longer holds make the DMI keypad auto-repeat).
export const LONG_PRESS = 500, MAX_HOLD = 5000;
export const holdOf = ms => ms < LONG_PRESS ? 0 : Math.min(Math.round(ms), MAX_HOLD);

// A tap at display point (x, y) on the game's screen of `module`, as a hook
// command (docs/bus-hook.md "Stream and commands"); `hold` (holdOf()) ms, if
// any, as its 4th argument. The DLL picks the module's instance that the
// game draws (the active cab's), injects the press and, a few frames or
// `hold` ms later, the release, one tap at a time; Instance_injectInput hands
// the events to the module's on_input_event as is, so module coordinates.
export function gameTap(module, x, y, draw, hold = 0) {
  const [nx, ny] = tapPoint(x, y, draw);
  return `tap ${module} ${nx.toFixed(4)} ${ny.toFixed(4)}${hold ? ` ${hold}` : ''}`;
}

// Send a gameTap() to the server (POST /hook/cmd, --inject).
export const sendGameTap = line => postHookCommand(line);
const postHookCommand = async body => {
  const res = await fetch('/hook/cmd', { method: 'POST', headers: { 'X-Cabview': '1' }, body });
  if (!res.ok) throw new Error(`/hook/cmd: HTTP ${res.status} ${await res.text()}`);
};

// A tap for the page's own copy of a module (the game gets gameTap()):
// press, and the release in the next frame (flushInput()). Not held like the
// DLL's tap: the page's release must come before the EVC's answer to the
// game DMI's release reaches the page through the relay. A DMI data field
// accepts on release and only moves on when the EVC answers, and a release
// on a field that isn't selected selects it, so a page release after that
// answer (a 6-frame hold) took the Train data window back to the tapped
// field (tools/dmi_mirror_tap.mjs, docs/input.md). A long press (`hold` ms)
// is held as long as the game's: the DMI sends a delay-type button on
// release, so the EVC's answer still comes after the page's release (the
// page presses first, the game only once the command got there).
export const localTap = (x, y, hold = 0) => hold
  ? [[PRESS, x, y], [WAIT, hold], [RELEASE, x, y]]
  : [[PRESS, x, y], [RELEASE, x, y]];

// Deliver queued [type, x, y] events to the module while it has an input
// listener; at most one press or release per call, so the module draws a
// frame between a press and its release. A [WAIT, ms] entry holds the rest
// back until `now` (ms, the host clock) is ms past the call that reached it.
// Call from the host loop. Returns how many were delivered.
export function flushInput(queue, screen, now = performance.now()) {
  let n = 0;
  while (queue.length) {
    const [type, x, y] = queue[0];
    if (type === WAIT) {
      queue[0][2] ??= now + x; // the deadline, set when the wait begins
      if (now < queue[0][2]) break;
      queue.shift();
      continue;
    }
    if (!screen.ui.input(type, x, y)) break; // no listener yet: next frame
    queue.shift();
    n++;
    if (type !== MOVE) break;
  }
  return n;
}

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
    // Call from the host loop (flushInput()).
    flush() { this.delivered += flushInput(queue, screen); },
    // Abort the current press (e.g. the caller decided it is a swipe after all).
    cancel: () => cancel(),
    detach() {
      cancel();
      for (const [k, f] of Object.entries(listeners)) canvas.removeEventListener(k, f);
    },
  };
}

// Page chrome around the cab screens (web/ui.css): connection state in plain
// words, the state notice, controls that hide while a screen is shown, and
// the fullscreen and keep-awake buttons. Presentation only: the pages pass
// in what their guests report.
import { svg, hydrateIcons } from './icons.mjs';

// What a guest's feed is doing, from what the page knows about it:
//   live     live feed (else a capture replay)
//   loadError  the module failed to start; started: it runs
//   error    the feed's error; ended: the feed stream ended
//   shown    the page shows its frames (JoinGate)
// Returns { state, title, hint, icon }; ok states (live, replay) need no notice.
export function feedState({ live = false, loadError = null, started = false, error = null, ended = false, shown = false, name = '' } = {}) {
  if (loadError) return { state: 'error', title: `${name || 'Screen'} didn't start`, hint: plainError(loadError), icon: 'alert' };
  if (!started) return { state: 'loading', title: 'Loading', hint: name ? `Starting ${name}` : '', icon: 'sync' };
  if (error) {
    const text = plainError(error);
    if (/^waiting for game: hook late/.test(text)) return { state: 'waiting', title: 'Reload the cab', hint: 'SimRail had a cab loaded before the hook got in. Reload the cab (leave the train and get back in), or start this app before SimRail next time.', icon: 'plug' };
    if (/^waiting for game: no channel/.test(text)) return { state: 'waiting', title: 'Waiting for a cab', hint: 'SimRail is running. Load a cab (take a train) and its screens appear here.', icon: 'plug' };
    if (/^waiting for game|^no live block yet|started without --live/.test(text)) return { state: 'waiting', title: 'Waiting for the game', hint: 'Start SimRail and load a cab. This page connects by itself.', icon: 'plug' };
    if (live) return { state: 'reconnecting', title: 'Connection lost', hint: 'Reconnecting by itself...', icon: 'sync' };
    return { state: 'error', title: 'Replay stopped', hint: text, icon: 'alert' };
  }
  if (ended) return live
    ? { state: 'reconnecting', title: 'Reconnecting', hint: 'The cab changed or the game closed. Waiting for it to come back...', icon: 'sync' }
    : { state: 'ended', title: 'Replay ended', hint: 'Reload the page to play it again.', icon: 'sync' };
  if (!shown) return { state: 'catching', title: 'Catching up', hint: 'Loading what the screen showed before you joined.', icon: 'sync' };
  return live ? { state: 'live', title: 'Live', hint: '', icon: 'live' } : { state: 'replay', title: 'Replay', hint: '', icon: 'live' };
}

export const isOk = s => s.state === 'live' || s.state === 'replay';

// Several guests (the picker) as one state: the best one wins, so a page
// with one live module says live.
const RANK = ['live', 'replay', 'catching', 'loading', 'reconnecting', 'waiting', 'ended', 'error'];
export const combineStates = states => states.length
  ? states.reduce((a, b) => (RANK.indexOf(b.state) < RANK.indexOf(a.state) ? b : a))
  : feedState();

// An error as a short sentence: no URL, no HTTP status.
export function plainError(e) {
  const text = String(e?.message ?? e ?? '').trim();
  if (/failed to fetch|networkerror|network error|load failed/i.test(text)) return "The cab view server can't be reached.";
  return text.replace(/^\S+: HTTP \d+ /, '') || 'Unknown error';
}

// A state pill: <span class="pill"><i class="dot"></i><span class="text"></span></span>.
export function setPill(el, s) {
  if (!el || el.dataset.state === s.state && el.dataset.title === s.title) return;
  el.dataset.state = s.state;
  el.dataset.title = s.title;
  el.querySelector('.text').textContent = s.title;
}

// The notice in the middle of the page, for every state but live/replay.
export function setNotice(el, s) {
  if (!el) return;
  el.hidden = isOk(s);
  if (el.hidden || el.dataset.key === s.state + s.title + s.hint) return;
  el.dataset.key = s.state + s.title + s.hint;
  el.dataset.state = s.state;
  el.innerHTML = `<span class="notice-icon">${svg(s.icon, { size: 32 })}</span><div><h2></h2><p></p></div>`;
  el.querySelector('h2').textContent = s.title;
  el.querySelector('p').textContent = s.hint;
}

// Controls that get out of the way: body[data-chrome] is shown or hidden.
// Shown at start and while pinned (a state notice is up). Unpinned, they hide
// after `delay`, at once on a tap on the picture (that tap still goes to the
// screen), and come back on a tap outside the picture (`inside(x, y)`
// false), a vertical swipe, or mouse movement. Horizontal swipes stay with
// the page's navigation. Elements under .chrome-ui take their own taps.
export function attachChrome({ inside = () => false, delay = 3500 } = {}) {
  hydrateIcons();
  const body = document.body;
  let timer = null, pinned = true, p = null;
  const set = on => { body.dataset.chrome = on ? 'shown' : 'hidden'; };
  const show = () => {
    set(true);
    clearTimeout(timer);
    if (!pinned) timer = setTimeout(() => set(false), delay);
  };
  const hide = () => { if (!pinned) { clearTimeout(timer); set(false); } };
  addEventListener('pointerdown', e => {
    if (e.target.closest?.('.chrome-ui')) { p = null; return show(); }
    if (!p) p = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }, true);
  addEventListener('pointerup', e => {
    if (!p || e.pointerId !== p.id) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p = null;
    if (Math.hypot(dx, dy) <= 12) return inside(e.clientX, e.clientY) ? hide() : show();
    if (Math.abs(dy) >= 40 && Math.abs(dy) > Math.abs(dx)) show();
  }, true);
  addEventListener('pointercancel', () => { p = null; }, true);
  addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && !p && Math.hypot(e.movementX, e.movementY) > 2) show(); });
  set(true);
  return {
    show, hide,
    get shown() { return body.dataset.chrome === 'shown'; },
    pin(on) {
      if (pinned === on) return;
      pinned = on;
      if (on) { clearTimeout(timer); set(true); } else show();
    },
  };
}

// Fullscreen toggle; hidden where the browser has none (iPhone Safari).
export function attachFullscreen(button) {
  const root = document.documentElement;
  const request = root.requestFullscreen ?? root.webkitRequestFullscreen;
  if (!button) return;
  if (!request) { button.hidden = true; return; }
  const current = () => document.fullscreenElement ?? document.webkitFullscreenElement;
  const update = () => {
    const on = !!current();
    button.innerHTML = svg(on ? 'fullscreen-exit' : 'fullscreen');
    button.setAttribute('aria-label', on ? 'Exit fullscreen' : 'Fullscreen');
    button.title = button.getAttribute('aria-label');
  };
  button.addEventListener('click', () => {
    if (current()) (document.exitFullscreen ?? document.webkitExitFullscreen).call(document);
    else request.call(root).catch?.(() => {});
  });
  document.addEventListener('fullscreenchange', update);
  document.addEventListener('webkitfullscreenchange', update);
  update();
}

// Keep-the-screen-on toggle (Screen Wake Lock). Browsers offer it only on
// secure pages: https or this computer (127.0.0.1), not http://<pc-ip>
// from a tablet; the button is hidden there. The choice is remembered.
export function attachWakeLock(button, { storage = globalThis.localStorage } = {}) {
  if (!button) return;
  if (!navigator.wakeLock) { button.hidden = true; return; }
  const KEY = 'cabview.wake';
  let lock = null, want = storage?.getItem(KEY) === '1';
  const update = () => {
    button.setAttribute('aria-pressed', String(!!lock));
    button.setAttribute('aria-label', lock ? 'Screen stays on (tap to allow sleep)' : 'Keep screen on');
    button.title = button.getAttribute('aria-label');
  };
  const acquire = async () => {
    try {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { lock = null; update(); });
    } catch { lock = null; }
    update();
  };
  button.innerHTML = svg('wake');
  button.addEventListener('click', async () => {
    want = !lock;
    storage?.setItem(KEY, want ? '1' : '0');
    if (want) await acquire(); else { await lock?.release(); lock = null; update(); }
  });
  // The lock is released when the page is hidden; take it again on return.
  document.addEventListener('visibilitychange', () => { if (want && !lock && document.visibilityState === 'visible') acquire(); });
  if (want) acquire(); else update();
}

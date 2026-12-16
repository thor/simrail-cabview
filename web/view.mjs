// Multi-screen cab view: shows one of several selected screens at a time;
// swipe (or arrow keys) switches. One guest per module, whatever the number
// of its screens; each module draws into its own WebGL canvas (textures live
// per context) and only the shown screen's module draws.
//
// URL parameters:
//   screens  module:id,... (web/screens.mjs; id may be full or x;y;w;h);
//            without it (and module): on a live feed the current train's
//            screens, else the picker; module/region as in web/index.html
//   at       index of the first screen shown (default 0)
//   feed, block, from, to, speed, loop   feed of every module, each also as
//            <module>.<param> (e.g. dmi.block=1ac); feed as in web/index.html
//   scale, maxtex, status=0              as in web/index.html
import { ManualClock } from '../src/host/timers.mjs';
import { step } from '../src/host/loop.mjs';
import { WebGLRenderer } from './renderer.mjs';
import { startGuest, guestStatus } from './guest.mjs';
import { serverFeeds, isLiveFeed } from './feed.mjs';
import { gameTap, sendGameTap, tapPoint, flushInput, localTap } from './input.mjs';
import { DEFAULT_MODULE, feedUrlFor, parseSelection, selectionText, followTrain, trainScreens, fetchLoaded, isEstimated, toggleWhole } from './screens.mjs';
import { hydrateIcons } from './icons.mjs';
import { attachGestures, clientToRegion } from './swipe.mjs';
import { fixedScale, deviceSize, frameFor } from './fit.mjs';
import { attachChrome, attachFullscreen, attachWakeLock, feedState, isOk, setPill, setNotice } from './chrome.mjs';

const q = new URLSearchParams(location.search);
const scale = fixedScale(q);
const $ = id => document.getElementById(id);
const server = await serverFeeds();
const fallbackFeed = server.feed;
// Modules whose taps go into the game when the server has --inject (the
// game's own screen of that module, docs/bus-hook.md): the ETCS DMI and the
// Impuls 2's cab screen (its menu pages, e.g. TEMPOMAT, are touch).
const GAME_INPUT = new Set(['dmi', '36wed']);
attachFullscreen($('fs'));
attachWakeLock($('wake'));

// Without screens on a live feed: the current train's screens (trainScreens()),
// waiting for a cab first, and reloading when another train is loaded. Without
// screens otherwise (a capture, modules=..., memtap's relay): the picker.
const toPicker = () => { location.replace(`picker.html${location.search}`); return new Promise(() => {}); };
const auto = !q.get('screens') && !q.get('module') && !q.get('modules') && (q.get('feed') ?? fallbackFeed) === 'live';
if (!auto && !q.get('screens') && !q.get('module')) await toPicker();
let train = '';
// Estimated modules the user switched to their whole display (this device).
const wholeModules = () => JSON.parse(localStorage.getItem('cabview.whole') ?? '[]');
// followTrain()'s state outlives this page's reloads, so shown modules stay shown.
let state = JSON.parse(sessionStorage.getItem('cabview.train') ?? 'null');
if (auto) {
  hydrateIcons();
  const follow = l => {
    state = followTrain(state, l, Date.now());
    sessionStorage.setItem('cabview.train', JSON.stringify(state));
    return trainScreens(state.shown, wholeModules());
  };
  for (;;) {
    const l = await fetchLoaded();
    if (l?.hook === false) await toPicker(); // no hook relay: nothing names the train
    if (l && (train = follow(l))) break;
    const st = feedState({ live: true, started: true, error: !l ? 'Failed to fetch' : l.late ? 'waiting for game: hook late' : l.connected ? 'waiting for game: no channel' : 'waiting for game' });
    setPill($('conn'), st);
    setNotice($('notice'), st);
    await new Promise(r => setTimeout(r, 2000));
  }
  setInterval(async () => {
    const l = await fetchLoaded();
    if (l && follow(l) !== train) { const u = new URL(location.href); u.searchParams.delete('at'); location.replace(u); }
  }, 2000);
}
const selection = parseSelection(train || (q.get('screens') ?? `${q.get('module') ?? DEFAULT_MODULE}:${q.get('region') ?? 'full'}`));
let at = Math.min(Math.max(0, Number(q.get('at') ?? 0) | 0), selection.length - 1);

const stage = $('stage');
const show = text => { $('status').textContent = text; };
{
  const back = new URLSearchParams(q);
  for (const k of ['screens', 'at', 'module', 'region']) back.delete(k);
  back.set('selected', selectionText(selection));
  $('back').href = `picker.html?${back}`;
}

// Per module: { canvas, renderer, guest, lastDraw }.
const modules = new Map();
for (const name of new Set(selection.map(s => s.module))) {
  const canvas = document.createElement('canvas');
  stage.append(canvas);
  const renderer = new WebGLRenderer(canvas, { maxTexture: Number(q.get('maxtex') ?? Infinity) });
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  const m = { canvas, renderer, guest: null, lastDraw: null, error: null, input: [] };
  m.size = deviceSize(canvas, () => render(m));
  modules.set(name, m);
}

const current = () => selection[at];
const viewOf = (s, draw) => s.region
  ? { x: s.region[0], y: s.region[1], w: s.region[2], h: s.region[3] }
  : { x: draw.displayPos[0], y: draw.displayPos[1], w: draw.displaySize[0], h: draw.displaySize[1] };

// Default: the canvas is its box in device pixels, the screen letterboxed in
// it (web/fit.mjs), so the browser doesn't stretch it; a numeric scale keeps
// the old fixed canvas size (region * scale, stretched by CSS).
function render(m) {
  const s = current();
  if (m !== modules.get(s.module) || !m.lastDraw) return;
  const v = viewOf(s, m.lastDraw);
  if (scale) return m.renderer.draw(m.lastDraw, v, scale);
  const f = frameFor(v, m.size(), m.renderer.maxCanvas);
  m.renderer.draw(m.lastDraw, v, f.scale, f);
}

let labelTimer;
document.body.classList.toggle('single', selection.length < 2);
function select(i) {
  at = (i + selection.length) % selection.length;
  const s = current();
  for (const [name, m] of modules) m.canvas.classList.toggle('on', name === s.module);
  render(modules.get(s.module));
  $('dots').innerHTML = selection.length > 1 ? selection.map((_, k) => `<span${k === at ? ' class="on"' : ''}></span>`).join('') : '';
  $('title').textContent = selection.length > 1 ? `${s.label}  ${at + 1}/${selection.length}` : s.label;
  const est = $('estimate'), whole = s.id === 'full';
  est.hidden = !isEstimated(s.module);
  est.title = whole ? 'Whole display: show the estimated screens' : 'Estimated screen area: show whole display';
  est.setAttribute('aria-label', est.title);
  est.setAttribute('aria-pressed', String(whole));
  const label = $('label');
  label.textContent = s.label;
  label.classList.add('show');
  document.body.classList.add('peek');
  clearTimeout(labelTimer);
  labelTimer = setTimeout(() => { label.classList.remove('show'); document.body.classList.remove('peek'); }, 900);
  const u = new URL(location.href);
  u.searchParams.set('at', at);
  history.replaceState(null, '', u);
}

// The warning button: the shown module between its estimated screens and its
// whole display. The current train keeps the choice per device; an explicit
// selection gets it in its URL. Either way the page reloads on that module.
$('estimate').addEventListener('click', () => {
  const mod = current().module, u = new URL(location.href);
  let text;
  if (auto) {
    const w = wholeModules();
    const next = w.includes(mod) ? w.filter(m => m !== mod) : [...w, mod];
    localStorage.setItem('cabview.whole', JSON.stringify(next));
    text = trainScreens(state.shown, next);
  } else {
    text = toggleWhole(selectionText(selection), mod);
    u.searchParams.set('screens', text);
    u.searchParams.delete('module');
    u.searchParams.delete('region');
  }
  u.searchParams.set('at', Math.max(0, text.split(',').findIndex(i => i.startsWith(`${mod}:`))));
  location.replace(u);
});

// Swipes and arrow keys navigate locally and never reach the module. A tap
// is reported to cabview.onTap(x, y, screen) in display coordinates of the
// screen's module (y down); with --inject, a live DMI's taps also go to the
// game's DMI and, the same tap, to the page's DMI (ui.input); otherwise the
// page's module gets no input.
const shown = () => modules.get(current().module).canvas;
// Display coordinates of a client point on the shown screen, null outside it.
const regionPoint = (cx, cy) => {
  const s = current(), m = modules.get(s.module);
  const region = s.region ?? (m.lastDraw && Object.values(viewOf(s, m.lastDraw)));
  return region ? clientToRegion(m.canvas, region, cx, cy) : null;
};
const translate = dx => { shown().style.transform = dx ? `translateX(${dx}px)` : ''; };
const snap = () => { stage.classList.add('snap'); translate(0); setTimeout(() => stage.classList.remove('snap'), 160); };
attachGestures(stage, {
  onDrag: dx => translate(selection.length > 1 ? dx : dx / 4),
  onCancel: snap,
  onSwipe: dir => { translate(0); if (selection.length > 1) select(at + dir); },
  onTap: (cx, cy) => {
    const p = regionPoint(cx, cy);
    if (p) window.cabview.onTap(p.x, p.y, current());
  },
});
addEventListener('keydown', e => {
  if (e.key === 'ArrowRight' || e.key === 'PageDown') select(at + 1);
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') select(at - 1);
  else return;
  e.preventDefault();
});

// Controls hide while the screen is shown; a tap outside the picture or a
// vertical swipe brings them back (web/chrome.mjs).
const chrome = attachChrome({ inside: (cx, cy) => !!regionPoint(cx, cy) });

const clock = new ManualClock();
const taps = [];
window.cabview = {
  selection, modules, clock, taps, chrome,
  get at() { return at; }, select,
  // Hook for tablet input: replace to route taps to the module.
  onTap: (x, y, s) => {
    taps.push({ x, y, screen: `${s.module}:${s.id}` });
    console.debug(`tap ${s.module}:${s.id} ${x.toFixed(0)},${y.toFixed(0)}`);
    const m = modules.get(s.module);
    if (server.inject && GAME_INPUT.has(s.module) && m.live && m.lastDraw) {
      sendGameTap(gameTap(s.module, x, y, m.lastDraw)).catch(e => console.warn(`tap into the game: ${e.message}`));
      // The same tap on the page's module, so its own UI state (keypad
      // digits, menus) follows; its bus sends go nowhere (local Bus).
      const [mx, my] = tapPoint(x, y, m.lastDraw);
      m.input.push(...localTap(mx, my));
    }
  },
};

select(at);
show(`loading ${[...modules.keys()].join(', ')}...`);
for (const [name, m] of modules) {
  const feedUrl = feedUrlFor(name, q, fallbackFeed);
  m.live = isLiveFeed(feedUrl);
  startGuest(name, {
    clock, textures: m.renderer, feedUrl,
    present: draw => { m.lastDraw = draw; render(m); },
  }).then(g => { m.guest = g; }, e => { m.error = e; console.error(e); });
}

let last = performance.now();
const tick = now => {
  const guests = [...modules.values()].filter(m => m.guest).map(m => m.guest);
  // Clamped: after a hidden tab, don't replay every periodic timer tick.
  step(clock, guests.map(g => g.screen), Math.min(Math.max(0, now - last), 250), {
    beforeFrame: () => { for (const m of modules.values()) if (m.guest && m.input.length) flushInput(m.input, m.guest.screen); },
  });
  for (const g of guests) g.stepped();
  last = now;
  const m = modules.get(current().module), g = m.guest;
  const st = feedState({ live: m.live, loadError: m.error, started: !!g, error: g?.stats.error, ended: g?.stats.ended, shown: g?.gate.shown, name: current().label });
  setPill($('conn'), st);
  setNotice($('notice'), st);
  chrome.pin(!isOk(st));
  show(`${at + 1}/${selection.length} ${current().id} | ` + (m.guest ? guestStatus(m.guest, m.renderer)
    : m.error ? `${current().module}: error: ${m.error.message}` : `loading ${current().module}...`) +
    (m.renderer.downsampled ? ' | atlas downsampled' : ''));
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);

// Multi-screen cab view: shows one of several selected screens at a time,
// swipe (or arrow keys) switches; or, in the grid layout, all of them at
// once. One guest per module, whatever the number of its screens; each module
// draws into its own WebGL canvas (textures live per context). One at a time,
// only the shown screen's module draws; in the grid, each screen is drawn in
// its module's canvas and copied into its cell's.
//
// URL parameters:
//   screens  module:id,... (web/screens.mjs; id may be full or x;y;w;h);
//            without it (and module): on a live feed the current train's
//            screens, else the picker; module/region as in web/index.html
//   at       index of the first screen shown (default 0)
//   layout   grid: all screens at once (web/layout.mjs); one: a screen at a
//            time (default; else this device's last choice)
//   feed, block, from, to, speed, loop   feed of every module, each also as
//            <module>.<param> (e.g. dmi.block=1ac); feed as in web/index.html
//   scale, maxtex, status=0              as in web/index.html
import { ManualClock } from '../src/host/timers.mjs';
import { step } from '../src/host/loop.mjs';
import { WebGLRenderer } from './renderer.mjs';
import { startGuest, guestStatus } from './guest.mjs';
import { serverFeeds, isLiveFeed } from './feed.mjs';
import { gameTap, sendGameTap, tapPoint, flushInput, localTap, holdOf } from './input.mjs';
import { DEFAULT_MODULE, feedUrlFor, parseSelection, selectionText, followTrain, trainScreens, fetchLoaded, isEstimated, toggleWhole } from './screens.mjs';
import { hydrateIcons } from './icons.mjs';
import { attachGestures } from './swipe.mjs';
import { fixedScale, deviceSize, frameFor } from './fit.mjs';
import { attachChrome, attachFullscreen, attachWakeLock, feedState, combineStates, isOk, setPill, setNotice } from './chrome.mjs';
import { pickLayout, cellRects, tapCell } from './layout.mjs';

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

// Grid cells: a 2D canvas per screen, shown only in the grid layout.
let grid = false;
const cells = selection.map(s => {
  const canvas = document.createElement('canvas');
  canvas.className = 'cell';
  stage.append(canvas);
  const c = { s, m: modules.get(s.module), canvas, ctx: canvas.getContext('2d', { alpha: false }) };
  c.size = deviceSize(canvas, () => render(c.m));
  return c;
});

const current = () => selection[at];
const viewOf = (s, draw) => s.region
  ? { x: s.region[0], y: s.region[1], w: s.region[2], h: s.region[3] }
  : { x: draw.displayPos[0], y: draw.displayPos[1], w: draw.displaySize[0], h: draw.displaySize[1] };

// Default: the canvas is its box in device pixels, the screen letterboxed in
// it (web/fit.mjs), so the browser doesn't stretch it; a numeric scale keeps
// the old fixed canvas size (region * scale, stretched by CSS).
function render(m) {
  if (!m.lastDraw) return;
  if (grid) return cells.filter(c => c.m === m).forEach(renderCell);
  const s = current();
  if (m !== modules.get(s.module)) return;
  const v = viewOf(s, m.lastDraw);
  if (scale) return m.renderer.draw(m.lastDraw, v, scale);
  const f = frameFor(v, m.size(), m.renderer.maxCanvas);
  m.renderer.draw(m.lastDraw, v, f.scale, f);
}

// A cell: its screen drawn fitted in the module's (hidden) WebGL canvas, then
// copied; so screens of one module (one sheet, one texture) share a context.
// shortcut: the grid ignores a numeric `scale`, always fits.
function renderCell({ s, m, canvas, ctx, size }) {
  const v = viewOf(s, m.lastDraw), f = frameFor(v, size(), m.renderer.maxCanvas);
  if (!f.width || !f.height) return;
  m.renderer.draw(m.lastDraw, v, f.scale, f);
  if (canvas.width !== f.width || canvas.height !== f.height) { canvas.width = f.width; canvas.height = f.height; }
  ctx.drawImage(m.canvas, 0, 0);
}

// Cell boxes in the window, for the screens' mean aspect (4:3 for whole
// displays, whose size comes with the first frame).
const aspect = selection.reduce((a, s) => a + (s.region ? s.region[2] / s.region[3] : 4 / 3), 0) / selection.length;
function placeCells() {
  const rects = cellRects(cells.length, stage.clientWidth, stage.clientHeight, aspect, 4);
  cells.forEach((c, i) => Object.assign(c.canvas.style, {
    left: `${rects[i].x}px`, top: `${rects[i].y}px`, width: `${rects[i].w}px`, height: `${rects[i].h}px`,
  }));
}
addEventListener('resize', () => { if (grid) placeCells(); });

function setLayout(layout) {
  grid = layout === 'grid' && selection.length > 1;
  document.body.classList.toggle('grid', grid);
  const b = $('layout');
  b.hidden = selection.length < 2;
  b.title = grid ? 'Show one screen at a time' : 'Show all screens at once';
  b.setAttribute('aria-label', b.title);
  b.setAttribute('aria-pressed', String(grid));
  if (grid) placeCells();
  select(at);
  if (grid) modules.forEach(render);
}

let labelTimer;
document.body.classList.toggle('single', selection.length < 2);
function select(i) {
  at = (i + selection.length) % selection.length;
  const s = current();
  for (const [name, m] of modules) m.canvas.classList.toggle('on', !grid && name === s.module);
  render(modules.get(s.module));
  $('dots').innerHTML = selection.length > 1 && !grid ? selection.map((_, k) => `<span${k === at ? ' class="on"' : ''}></span>`).join('') : '';
  $('title').textContent = grid ? selection.map(t => t.label).join(' · ')
    : selection.length > 1 ? `${s.label}  ${at + 1}/${selection.length}` : s.label;
  const est = $('estimate'), whole = s.id === 'full';
  est.hidden = !isEstimated(s.module);
  est.title = whole ? 'Whole display: show the estimated screens' : 'Estimated screen area: show whole display';
  est.setAttribute('aria-label', est.title);
  est.setAttribute('aria-pressed', String(whole));
  const u = new URL(location.href);
  u.searchParams.set('at', at);
  history.replaceState(null, '', u);
  if (grid) return;
  const label = $('label');
  label.textContent = s.label;
  label.classList.add('show');
  document.body.classList.add('peek');
  clearTimeout(labelTimer);
  labelTimer = setTimeout(() => { label.classList.remove('show'); document.body.classList.remove('peek'); }, 900);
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
// is reported to cabview.onTap(x, y, screen, ms) in display coordinates of the
// screen's module (y down), ms the press lasted; with --inject, a live DMI's
// taps (long presses held as long, holdOf()) also go to the game's DMI and,
// the same tap, to the page's DMI (ui.input); otherwise the page's module
// gets no input. The grid shows every screen: no navigation; a tap goes to
// the screen under it and makes it the current one (title, warning button).
const shown = () => modules.get(current().module).canvas;
const regionOf = s => { const d = modules.get(s.module).lastDraw; return s.region ?? (d && Object.values(viewOf(s, d))); };
// The screen under a client point and its display coordinates, or null.
const hit = (cx, cy) => {
  if (grid) return tapCell(cells.map(c => c.canvas), selection.map(regionOf), cx, cy);
  const p = tapCell([shown()], [regionOf(current())], cx, cy);
  return p && { ...p, i: at };
};
const translate = dx => { shown().style.transform = dx ? `translateX(${dx}px)` : ''; };
const snap = () => { stage.classList.add('snap'); translate(0); setTimeout(() => stage.classList.remove('snap'), 160); };
attachGestures(stage, {
  onDrag: dx => { if (!grid) translate(selection.length > 1 ? dx : dx / 4); },
  onCancel: snap,
  onSwipe: dir => { translate(0); if (selection.length > 1 && !grid) select(at + dir); },
  onTap: (cx, cy, ms) => {
    const p = hit(cx, cy);
    if (!p) return;
    if (p.i !== at) select(p.i);
    window.cabview.onTap(p.x, p.y, current(), ms);
  },
});
addEventListener('keydown', e => {
  if (grid) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') select(at + 1);
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') select(at - 1);
  else return;
  e.preventDefault();
});

// Controls hide while the screen is shown; a tap outside the picture or a
// vertical swipe brings them back (web/chrome.mjs).
const chrome = attachChrome({ inside: (cx, cy) => !!hit(cx, cy) });

// The layout button: one screen at a time or all at once, kept per device
// (and in the URL when it has `layout`).
$('layout').addEventListener('click', () => {
  const layout = grid ? 'one' : 'grid';
  localStorage.setItem('cabview.layout', layout);
  if (q.has('layout')) { const u = new URL(location.href); u.searchParams.set('layout', layout); history.replaceState(null, '', u); }
  setLayout(layout);
});

const clock = new ManualClock();
const taps = [];
window.cabview = {
  selection, modules, clock, taps, chrome,
  get at() { return at; }, select,
  // Hook for tablet input: replace to route taps to the module.
  onTap: (x, y, s, ms = 0) => {
    const hold = holdOf(ms);
    taps.push({ x, y, hold, screen: `${s.module}:${s.id}` });
    console.debug(`tap ${s.module}:${s.id} ${x.toFixed(0)},${y.toFixed(0)}${hold ? ` held ${hold} ms` : ''}`);
    const m = modules.get(s.module);
    if (server.inject && GAME_INPUT.has(s.module) && m.live && m.lastDraw) {
      sendGameTap(gameTap(s.module, x, y, m.lastDraw, hold)).catch(e => console.warn(`tap into the game: ${e.message}`));
      // The same tap on the page's module, so its own UI state (keypad
      // digits, menus) follows; its bus sends go nowhere (local Bus).
      const [mx, my] = tapPoint(x, y, m.lastDraw);
      m.input.push(...localTap(mx, my, hold));
    }
  },
};

setLayout(pickLayout(q.get('layout'), localStorage.getItem('cabview.layout')));
show(`loading ${[...modules.keys()].join(', ')}...`);
for (const [name, m] of modules) {
  const feedUrl = feedUrlFor(name, q, fallbackFeed);
  m.live = isLiveFeed(feedUrl);
  startGuest(name, {
    clock, textures: m.renderer, feedUrl,
    present: draw => { m.lastDraw = draw; render(m); },
  }).then(g => { m.guest = g; }, e => { m.error = e; console.error(e); });
}

const stateOf = s => {
  const m = modules.get(s.module), g = m.guest;
  return feedState({ live: m.live, loadError: m.error, started: !!g, error: g?.stats.error, ended: g?.stats.ended, shown: g?.gate.shown, name: s.label });
};

let last = performance.now();
const tick = now => {
  const guests = [...modules.values()].filter(m => m.guest).map(m => m.guest);
  // Clamped: after a hidden tab, don't replay every periodic timer tick.
  step(clock, guests.map(g => g.screen), Math.min(Math.max(0, now - last), 250), {
    beforeFrame: () => { for (const m of modules.values()) if (m.guest && m.input.length) flushInput(m.input, m.guest.screen, clock.now()); },
  });
  for (const g of guests) g.stepped();
  last = now;
  const m = modules.get(current().module);
  // The grid as one state, the best screen's (as the picker).
  const st = grid ? combineStates(selection.map(stateOf)) : stateOf(current());
  setPill($('conn'), st);
  setNotice($('notice'), st);
  chrome.pin(!isOk(st));
  show(`${at + 1}/${selection.length} ${current().id} | ` + (m.guest ? guestStatus(m.guest, m.renderer)
    : m.error ? `${current().module}: error: ${m.error.message}` : `loading ${current().module}...`) +
    (m.renderer.downsampled ? ' | atlas downsampled' : ''));
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);

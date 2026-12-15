// Screen picker: lists the screens of the modules in web/screens.mjs with a
// live thumbnail each, and opens the selection in web/view.html. Previews run
// one guest per module (like the view) and draw its whole display small into
// one WebGL canvas, a few times a second; each thumbnail is a crop of that.
//
// On a live feed it lists the modules the game loaded (/feed/live/loaded),
// active ones first, and reloads when that set of modules changes; otherwise,
// or when the relay doesn't know, DEFAULT_MODULES.
// Headings and cards carry data-module, and with a known list data-loaded and
// data-active ("true" / "false": the other cab end's screens are idle); cards
// with estimated regions data-estimate.
//
// URL parameters:
//   modules   module,... to list (default: as above)
//   preview=0 no live previews (no guests run)
//   selected  module:id,... preselected
//   anything else (feed, block, from, ..., <module>.<param>, scale, status)
//   is passed through to the view and used for the previews' feeds
import { ManualClock } from '../src/host/timers.mjs';
import { step } from '../src/host/loop.mjs';
import { WebGLRenderer } from './renderer.mjs';
import { startGuest } from './guest.mjs';
import { defaultFeed, isLiveFeed } from './feed.mjs';
import { SCREENS, MODULE_LABELS, DEFAULT_MODULES, feedUrlFor, parseSelection, fetchLoaded } from './screens.mjs';
import { svg } from './icons.mjs';
import { feedState, combineStates, plainError, setPill, setNotice } from './chrome.mjs';

const PREVIEW_PX = 768;   // longest side of a module's preview render
const PREVIEW_MS = 300;   // preview redraw interval
const THUMB_W = 320;

const q = new URLSearchParams(location.search);
const fallbackFeed = await defaultFeed();

// module -> active, for the loaded modules that have screens (empty: not known).
const follow = !q.get('modules') && (q.get('feed') ?? fallbackFeed) === 'live';
const moduleNames = l => (l?.known ? [...new Set(l.modules.map(m => m.module))].sort().join() : '');
const first = follow ? await fetchLoaded() : null; // null: older server, not known
const loaded = new Map();
for (const m of first?.known ? first.modules : []) if (SCREENS[m.module]) loaded.set(m.module, !!loaded.get(m.module) || m.active);
// Another train (or the first cab) loaded: list its screens.
if (follow) setInterval(async () => { const l = await fetchLoaded(); if (l && moduleNames(l) !== moduleNames(first)) location.reload(); }, 2000);
const names = q.get('modules')?.split(',').filter(n => SCREENS[n])
  ?? (loaded.size ? [...loaded.keys()].sort((a, b) => loaded.get(b) - loaded.get(a)) : DEFAULT_MODULES);
const live = q.get('preview') !== '0';
const $ = id => document.getElementById(id);

// Selection in click order; cards keep a reference for their badge.
let selected = parseSelection(q.get('selected') ?? '').filter(s => SCREENS[s.module]?.some(x => x.id === s.id)).map(s => `${s.module}:${s.id}`);
const cards = new Map();

function viewUrl(keys) {
  const p = new URLSearchParams(q);
  for (const k of ['modules', 'preview', 'selected']) p.delete(k);
  p.set('screens', keys.join(','));
  return `view.html?${p}`;
}

function refresh() {
  for (const [key, card] of cards) {
    const i = selected.indexOf(key);
    card.el.classList.toggle('on', i >= 0);
    card.el.setAttribute('aria-pressed', String(i >= 0));
    card.el.querySelector('.order').textContent = i >= 0 ? i + 1 : '';
  }
  $('go').disabled = !selected.length;
  $('go').textContent = selected.length > 1 ? `Show ${selected.length} screens` : 'Show';
  $('clear').hidden = !selected.length;
  $('hint').textContent = selected.length > 1 ? 'Swipe between them in this order.' : 'Tap screens to choose them.';
}

for (const name of names) {
  const h = document.createElement('h2');
  h.textContent = MODULE_LABELS[name] ?? name;
  const grid = document.createElement('div');
  grid.className = 'grid';
  const state = loaded.size ? { module: name, loaded: 'true', active: String(!!loaded.get(name)) } : { module: name };
  Object.assign(h.dataset, state);
  Object.assign(grid.dataset, state);
  $('list').append(h, grid);
  for (const s of SCREENS[name]) {
    const key = `${name}:${s.id}`;
    const el = document.createElement('div');
    el.className = 'card';
    Object.assign(el.dataset, state, s.estimate ? { estimate: 'true' } : {});
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    const thumb = document.createElement('canvas');
    thumb.width = THUMB_W;
    thumb.height = Math.round(THUMB_W * s.region[3] / s.region[2]);
    el.innerHTML = `<div class="thumb"><span class="order"></span><span class="mark">active</span><div class="state">${live ? 'No picture yet' : ''}</div></div>` +
      `<div class="info"><span class="name"></span><a class="only btn icon-only quiet" href="${viewUrl([key])}" aria-label="Open this screen alone" title="Open alone">${svg('open')}</a></div>`;
    el.querySelector('.thumb').prepend(thumb);
    el.querySelector('.name').textContent = s.label;
    el.addEventListener('click', e => {
      if (e.target.closest('a')) return;
      selected = selected.includes(key) ? selected.filter(k => k !== key) : [...selected, key];
      refresh();
    });
    el.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); el.click(); } });
    grid.append(el);
    cards.set(key, { el, thumb, screen: s, module: name });
  }
}
$('go').addEventListener('click', () => { location.href = viewUrl(selected); });
if (follow && first?.hook !== false) {
  // The view without screens follows the game's current train.
  const p = new URLSearchParams(q);
  for (const k of ['preview', 'selected']) p.delete(k);
  $('train').href = `view.html?${p}`;
  $('train').hidden = false;
}
$('clear').addEventListener('click', () => { selected = []; refresh(); });
refresh();
// Hook attached after the cab loaded: say so (the poll above reloads once a cab is named).
const late = first?.late ? feedState({ live: true, started: true, error: 'waiting for game: hook late' }) : null;
if (late) setNotice($('notice'), late);

// Live previews.
if (live) {
  const clock = new ManualClock();
  const guests = [], failed = [];
  for (const name of names) {
    const canvas = document.createElement('canvas');
    let renderer;
    try { renderer = new WebGLRenderer(canvas); } catch (e) { $('status').textContent = e.message; break; }
    const thumbs = [...cards.values()].filter(c => c.module === name);
    let lastAt = -Infinity;
    startGuest(name, {
      clock, textures: renderer, feedUrl: feedUrlFor(name, q, fallbackFeed),
      present: draw => {
        const now = performance.now();
        if (now - lastAt < PREVIEW_MS) return;
        lastAt = now;
        const [ox, oy] = draw.displayPos, k = PREVIEW_PX / Math.max(...draw.displaySize);
        renderer.draw(draw, null, k);
        // Copy now: same task as the draw (the buffer is also preserved).
        for (const c of thumbs) {
          const [x, y, w, h] = c.screen.region;
          c.thumb.getContext('2d').drawImage(canvas, (x - ox) * k, (y - oy) * k, w * k, h * k, 0, 0, c.thumb.width, c.thumb.height);
          c.el.querySelector('.state').textContent = '';
        }
      },
    }).then(g => guests.push(g), e => {
      console.error(e);
      failed.push(e);
      for (const c of thumbs) c.el.querySelector('.state').textContent = plainError(e);
    });
  }
  let last = performance.now();
  const tick = now => {
    step(clock, guests.map(g => g.screen), Math.min(Math.max(0, now - last), 250));
    for (const g of guests) g.stepped();
    last = now;
    const st = combineStates([...guests.map(g => feedState({ live: isLiveFeed(feedUrlFor(g.name, q, fallbackFeed)), started: true,
      error: g.stats.error, ended: g.stats.ended, shown: g.gate.shown })), ...failed.map(e => feedState({ loadError: e }))]);
    $('conn').hidden = false;
    setPill($('conn'), st);
    // Only the states that need the driver: the cards show the rest.
    setNotice($('notice'), late ?? (['waiting', 'reconnecting', 'error'].includes(st.state) ? st : { state: 'live' }));
    $('status').textContent = guests.map(g => `${g.name} ${g.gate.shown ? '' : 'catching up '}${g.stats.frames}f` + (g.stats.error ? ` (${plainError(g.stats.error)})` : '')).join(' | ');
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

window.cabview = { cards, get selected() { return selected; }, viewUrl };

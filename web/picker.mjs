// Screen picker: lists the screens of the modules in web/screens.mjs with a
// live thumbnail each, and opens the selection in web/view.html. Previews run
// one guest per module (like the view) and draw its whole display small into
// one WebGL canvas, a few times a second; each thumbnail is a crop of that.
//
// URL parameters:
//   modules   module,... to list (default: every module in web/screens.mjs)
//   preview=0 no live previews (no guests run)
//   selected  module:id,... preselected
//   anything else (feed, block, from, ..., <module>.<param>, scale, status)
//   is passed through to the view and used for the previews' feeds
import { ManualClock } from '../src/host/timers.mjs';
import { step } from '../src/host/loop.mjs';
import { WebGLRenderer } from './renderer.mjs';
import { startGuest } from './guest.mjs';
import { defaultFeed } from './feed.mjs';
import { SCREENS, feedUrlFor, parseSelection } from './screens.mjs';

const PREVIEW_PX = 768;   // longest side of a module's preview render
const PREVIEW_MS = 300;   // preview redraw interval
const THUMB_W = 320;

const q = new URLSearchParams(location.search);
const names = (q.get('modules') ?? Object.keys(SCREENS).join(',')).split(',').filter(n => SCREENS[n]);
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
    card.el.querySelector('.order').textContent = i >= 0 ? i + 1 : '';
  }
  $('go').disabled = !selected.length;
  $('go').textContent = selected.length > 1 ? `Show ${selected.length} screens` : 'Show';
}

for (const name of names) {
  const h = document.createElement('h2');
  h.textContent = name;
  const grid = document.createElement('div');
  grid.className = 'grid';
  $('list').append(h, grid);
  for (const s of SCREENS[name]) {
    const key = `${name}:${s.id}`;
    const el = document.createElement('div');
    el.className = 'card';
    const thumb = document.createElement('canvas');
    thumb.width = THUMB_W;
    thumb.height = Math.round(THUMB_W * s.region[3] / s.region[2]);
    el.innerHTML = `<div class="state">${live ? 'waiting for frames' : ''}</div>` +
      `<div class="info"><span class="order"></span><span class="name"></span><a class="only" href="${viewUrl([key])}">open</a></div>`;
    el.prepend(thumb);
    el.querySelector('.name').textContent = s.label;
    el.addEventListener('click', e => {
      if (e.target.closest('a')) return;
      selected = selected.includes(key) ? selected.filter(k => k !== key) : [...selected, key];
      refresh();
    });
    grid.append(el);
    cards.set(key, { el, thumb, screen: s, module: name });
  }
}
$('go').addEventListener('click', () => { location.href = viewUrl(selected); });
$('clear').addEventListener('click', () => { selected = []; refresh(); });
refresh();

// Live previews.
if (live) {
  const fallbackFeed = await defaultFeed();
  const clock = new ManualClock();
  const guests = [];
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
      for (const c of thumbs) c.el.querySelector('.state').textContent = `error: ${e.message}`;
    });
  }
  let last = performance.now();
  const tick = now => {
    step(clock, guests.map(g => g.screen), Math.min(Math.max(0, now - last), 250));
    for (const g of guests) g.stepped();
    last = now;
    $('status').textContent = guests.map(g => `${g.name} ${g.gate.shown ? '' : 'catching up '}${g.stats.frames}f` + (g.stats.error ? ` (feed: ${g.stats.error.message})` : '')).join(' | ');
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

window.cabview = { cards, get selected() { return selected; }, viewUrl };

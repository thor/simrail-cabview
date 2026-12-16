// Screens per module: regions of a module's display (x, y, w, h in display
// units) that are shown as one screen. A train uses one or more modules; the
// picker lists these and the view shows them.
export const SCREENS = {
  // E186: one 2048x2048 sheet holding all cab displays.
  traxx_renderer: [
    { id: 'main', label: 'E186 main display', region: [120, 40, 1160, 880] },
    { id: 'speedo', label: 'E186 speedometer', region: [120, 1030, 1160, 870] },
    { id: 'radio', label: 'E186 radio', region: [1280, 12, 480, 292] },
  ],
  // Impuls 2 (36WEd): one 1024x768 display, the EMU's own screen ("EZT:
  // Ekran główny"); its menu pages (messages, devices, lighting, speedometer,
  // doors, ...) replace the main page in the same place. Its ETCS screen is
  // the dmi module.
  '36wed': [
    { id: 'main', label: 'Impuls 2 main display', region: [0, 0, 1024, 768] },
  ],
  // ETCS DMI: a 640x480 display.
  dmi: [
    { id: 'dmi', label: 'ETCS DMI', region: [0, 0, 640, 480] },
  ],
  // Dragon2: a 1024x2304 sheet of three 1024x768 slots; the module draws only
  // the top two (the third, 0,1536, stays black: the cab's unused screen).
  // Confirmed live in the game (2026-12-16).
  dragon2: [
    { id: 'main', label: 'Dragon2 main display', region: [0, 0, 1024, 768] },
    { id: 'tdd', label: 'Dragon2 TDD', region: [0, 768, 1024, 768] },
  ],
  // ED250, 2048x2048 sheet: two displays stacked (upper page = menuposition1,
  // lower = menuposition) and the radio. Measured from the module's draw
  // data with a synthetic feed of its own fields (worklog); not yet seen live.
  pendolino: [
    { id: 'upper', label: 'ED250 display 1', region: [0, 0, 1024, 786] },
    { id: 'lower', label: 'ED250 display 2', region: [0, 797, 1024, 776] },
    { id: 'radio', label: 'ED250 radio', region: [1287, 15, 469, 289] },
  ],
  // estimate: regions read off probe.mjs PNGs fed the Impuls's pyscreen data
  // (docs/bus-hook.md "Displays"), to confirm with each train's live feed.
  en76_renderer: [ // Elf EN76, 2048x1024 sheet; confirmed live in the game (2026-12-16)
    { id: 'status', label: 'EN76 status display', region: [0, 0, 640, 480] },
    { id: 'speedo', label: 'EN76 speedometer', region: [664, 0, 800, 600] },
  ],
  en96_renderer: [ // same layout as the EN76, not yet seen live
    { id: 'status', label: 'EN96 status display', region: [0, 0, 640, 480], estimate: true },
    { id: 'speedo', label: 'EN96 speedometer', region: [664, 0, 800, 600], estimate: true },
  ],
  cd_163: [
    { id: 'main', label: 'ČD 163 display', region: [0, 0, 256, 256], estimate: true },
  ],
  radio_vo67: [
    { id: 'radio', label: 'ČD 163 radio', region: [0, 0, 256, 256], estimate: true },
  ],
  koliber: [
    { id: 'radio', label: 'Koliber radio', region: [0, 0, 512, 128], estimate: true },
  ],
};

// What the picker calls each module (its train or device), for headings.
export const MODULE_LABELS = {
  traxx_renderer: 'E186', '36wed': 'Impuls 2', dmi: 'ETCS', dragon2: 'Dragon2',
  pendolino: 'Pendolino ED250', en76_renderer: 'Elf EN76', en96_renderer: 'Elf EN96',
  cd_163: 'ČD 163', radio_vo67: 'ČD 163 radio', koliber: 'Koliber radio',
};

// The picker's list when it doesn't know what the game loaded (captures, older
// DLL): the modules there are captures of (dragon2 has no capture: fed
// another train's data it draws little).
export const DEFAULT_MODULES = ['traxx_renderer', '36wed', 'dmi'];

export const DEFAULT_MODULE = 'traxx_renderer';

// Modules the game loads that draw nothing (evc: the ETCS computer).
const NO_DISPLAY = new Set(['evc']);

// Which modules the automatic view shows, from one /feed/live/loaded answer
// and the last state ({ ids, since, shown }; null: a fresh page, which takes
// the current set at once). The game makes a new train's instances up to
// ~30 s before it destroys the old ones, and a radio is busy while a cab
// loads, then idle; so:
// - settle: nothing changes until the set of instances has been the same
//   for `settle` ms (one cab load, one change);
// - sticky: a shown module stays while any instance of it lives, idle or not;
// - activity adds: a module with an active instance is added (none shown
//   and none active: all loaded ones, a cab standing still); a radio also
//   counts as active if it was made in the train being driven (radioActive);
// - newest wins: an added module whose instances are all newer than all of
//   an idle shown module's drops that one (the train left behind). Not per
//   instance: a cab-end activation makes a newer 36wed beside the old one.
export const SETTLE_MS = 5000;

// The radio's pyscreen talks only when its instance is made (it seems when the
// radio is first drawn) and on a change, so it is idle for minutes.
// It counts as active if an instance of it is newer than the oldest active
// instance: made in the train being driven, not in one left behind.
const RADIOS = new Set(['koliber']);
const instanceIds = list => list.map(m => m.instance);
const radioActive = (live, n) => RADIOS.has(n) &&
  Math.max(...instanceIds(live.filter(m => m.module === n))) > Math.min(...instanceIds(live.filter(m => m.active)));

export function followTrain(prev, loaded, now, settle = SETTLE_MS) {
  const live = loaded?.known ? loaded.modules.filter(m => !NO_DISPLAY.has(m.module)) : [];
  const ids = live.map(m => m.instance).sort((a, b) => a - b).join();
  const since = !prev ? now - settle : ids === prev.ids ? prev.since : now;
  let shown = prev?.shown ?? [];
  if (now - since >= settle) {
    const of = n => live.filter(m => m.module === n);
    const idOf = (n, f) => f(...of(n).map(m => m.instance));
    const isActive = n => of(n).some(m => m.active) || radioActive(live, n);
    const mods = [...new Set(live.map(m => m.module))];
    const kept = shown.filter(n => mods.includes(n));
    const added = mods.filter(n => isActive(n) && !kept.includes(n));
    shown = [...kept.filter(k => isActive(k) || !added.some(a => idOf(a, Math.min) > idOf(k, Math.max))), ...added];
    if (!shown.length) shown = mods;
  }
  return { ids, since, shown };
}

// Modules whose regions are estimates (the view marks their screens and can
// switch them to the whole display).
export const isEstimated = module => !!SCREENS[module]?.some(s => s.estimate);

// The selection text for followTrain()'s modules: a module's screens; its
// whole display if it has no table, or if it is estimated and in `whole`
// (the modules the user switched to their whole display). '' = no cab known.
export const trainScreens = (shown, whole = []) => shown.flatMap(n => {
  const list = SCREENS[n] ?? [];
  return !list.length || (whole.includes(n) && isEstimated(n)) ? [`${n}:full`] : list.map(s => `${n}:${s.id}`);
}).join(',');

// A selection text with `module` switched between its screens and its whole
// display (`module:full`), in the place of its first item.
export function toggleWhole(text, module) {
  const items = text.split(',').filter(Boolean);
  const own = i => i.split(':')[0] === module;
  const at = items.findIndex(own);
  if (at < 0) return text;
  const swap = items.includes(`${module}:full`) ? (SCREENS[module] ?? []).map(s => `${module}:${s.id}`) : [`${module}:full`];
  return [...items.slice(0, at), ...(swap.length ? swap : [`${module}:full`]), ...items.slice(at).filter(i => !own(i))].join(',');
}

// /feed/live/loaded, or null if the server can't be asked.
export async function fetchLoaded() {
  try { return await (await fetch('/feed/live/loaded', { cache: 'no-store' })).json(); } catch { return null; }
}

// Region of a screen id, `full`, or `x,y,w,h` (null = whole display).
export function regionOf(module, arg = 'full') {
  const hit = SCREENS[module]?.find(s => s.id === arg);
  if (hit) return hit.region;
  return /^\d+(,\d+){3}$/.test(arg) ? arg.split(',').map(Number) : null;
}

// Parse a selection `module:id,module:id,...` (an id may also be `full` or
// `x;y;w;h`) into [{ module, id, label, region }].
export function parseSelection(text) {
  return text.split(',').filter(Boolean).map(item => {
    const [module, id = 'full'] = item.split(':');
    if (!/^[a-z0-9_]+$/.test(module)) throw new Error(`bad module name: ${module}`);
    const known = SCREENS[module]?.find(s => s.id === id);
    const label = known?.label ?? (id === 'full' ? `${MODULE_LABELS[module] ?? module} whole display` : `${module} ${id}`);
    return { module, id, label, region: regionOf(module, id.replaceAll(';', ',')) };
  });
}

export const selectionText = screens => screens.map(s => `${s.module}:${s.id}`).join(',');

// Feed URL for a module: `feed` (`live` = /feed/live, `capture` =
// /feed/capture, or a URL; without it `fallback`, the server's default from
// defaultFeed() in web/feed.mjs) plus the stream parameters, each overridable
// per module as `<module>.<param>` (e.g. dmi.block=1ac when one capture holds
// several modules), and the module, from which the live relay picks its block.
const FEED_PARAMS = ['block', 'from', 'to', 'speed', 'loop'];
const FEEDS = { live: '/feed/live', capture: '/feed/capture' };
export function feedUrlFor(module, q, fallback = 'live', base = location.href) {
  const get = k => q.get(`${module}.${k}`) ?? q.get(k);
  const feed = get('feed') ?? fallback;
  const url = new URL(FEEDS[feed] ?? feed, base);
  for (const k of FEED_PARAMS) if (get(k) !== null) url.searchParams.set(k, get(k));
  url.searchParams.set('module', module);
  return url;
}

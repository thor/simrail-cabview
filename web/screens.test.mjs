import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREENS, MODULE_LABELS, DEFAULT_MODULES, feedUrlFor, parseSelection, regionOf, trainScreens } from './screens.mjs';

const BASE = 'http://pc:8080/web/view.html';
const url = (search, fallback) => {
  const u = feedUrlFor('dmi', new URLSearchParams(search), fallback, BASE);
  return u.pathname + u.search;
};

test('feedUrlFor: without feed the server default is used', () => {
  assert.equal(url('', 'live'), '/feed/live?module=dmi');
  assert.equal(url('from=5', 'capture'), '/feed/capture?from=5&module=dmi');
});

test('feedUrlFor: feed=capture / feed=live / per-module override / URL', () => {
  assert.equal(url('feed=capture&from=40000', 'live'), '/feed/capture?from=40000&module=dmi');
  assert.equal(url('feed=live', 'capture'), '/feed/live?module=dmi');
  assert.equal(url('feed=capture&dmi.feed=live', 'capture'), '/feed/live?module=dmi');
  assert.equal(url('feed=/x/y', 'live'), '/x/y?module=dmi');
});

test('screens: Impuls 2 = 36wed main display + ETCS DMI', () => {
  assert.deepEqual(regionOf('36wed', 'main'), [0, 0, 1024, 768]);
  assert.deepEqual(parseSelection('36wed:main,dmi:dmi'), [
    { module: '36wed', id: 'main', label: 'Impuls 2 main display', region: [0, 0, 1024, 768] },
    { module: 'dmi', id: 'dmi', label: 'ETCS DMI', region: [0, 0, 640, 480] },
  ]);
});

test('screens: the default list holds only modules with confirmed regions', () => {
  assert.deepEqual(DEFAULT_MODULES, ['traxx_renderer', '36wed', 'dmi']);
  assert.ok(SCREENS.koliber.every(s => s.estimate));
});

test('screens: ids unique per module, regions are x, y, w, h', () => {
  for (const [module, list] of Object.entries(SCREENS)) {
    assert.match(module, /^[a-z0-9_]+$/);
    assert.equal(new Set(list.map(s => s.id)).size, list.length, module);
    for (const s of list) assert.ok(s.region.length === 4 && s.region[2] > 0 && s.region[3] > 0, `${module}:${s.id}`);
  }
});

test('trainScreens: the active modules\' screens, else all loaded; none before a cab', () => {
  const m = (module, active) => ({ module, active });
  assert.equal(trainScreens(null), '');
  assert.equal(trainScreens({ known: false, modules: [] }), '');
  // Impuls 2: the other cab end and the idle radio are left out, evc draws nothing.
  assert.equal(trainScreens({ known: true, modules: [m('36wed', true), m('dmi', true), m('evc', true), m('36wed', false), m('koliber', false)] }), '36wed:main,dmi:dmi');
  // Standing still: nothing active, so all loaded; estimated regions get the whole display too.
  assert.equal(trainScreens({ known: true, modules: [m('koliber', false)] }), 'koliber:radio,koliber:full');
  // A module without a table: its whole display.
  assert.equal(trainScreens({ known: true, modules: [m('newtrain', true)] }), 'newtrain:full');
  assert.equal(parseSelection('newtrain:full')[0].label, 'newtrain whole display');
  assert.equal(parseSelection('koliber:full')[0].label, 'Koliber radio whole display');
});

test('screens: every module has a heading label', () => {
  for (const m of Object.keys(SCREENS)) assert.ok(MODULE_LABELS[m], m);
});

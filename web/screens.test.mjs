import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCREENS, MODULE_LABELS, DEFAULT_MODULES, feedUrlFor, parseSelection, regionOf, trainScreens, followTrain, isEstimated, toggleWhole } from './screens.mjs';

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
  for (const m of DEFAULT_MODULES) assert.ok(!SCREENS[m].some(s => s.estimate), m);
  assert.ok(SCREENS.koliber.every(s => s.estimate));
});

test('screens: Dragon2 = the top two 1024x768 slots of its 1024x2304 sheet, shown one by one', () => {
  assert.deepEqual(SCREENS.dragon2.map(s => [s.id, s.region]), [['main', [0, 0, 1024, 768]], ['tdd', [0, 768, 1024, 768]]]);
  assert.equal(trainScreens(['dragon2']), 'dragon2:main,dragon2:tdd');
});

test('screens: ids unique per module, regions are x, y, w, h', () => {
  for (const [module, list] of Object.entries(SCREENS)) {
    assert.match(module, /^[a-z0-9_]+$/);
    assert.equal(new Set(list.map(s => s.id)).size, list.length, module);
    for (const s of list) assert.ok(s.region.length === 4 && s.region[2] > 0 && s.region[3] > 0, `${module}:${s.id}`);
  }
});

test('trainScreens: a module\'s screens, estimated ones too; the whole display without a table or when switched to it', () => {
  assert.equal(trainScreens([]), '');
  assert.equal(trainScreens(['36wed', 'dmi', 'koliber', 'newtrain']), '36wed:main,dmi:dmi,koliber:radio,newtrain:full');
  assert.equal(trainScreens(['en96_renderer', 'koliber'], ['en96_renderer']), 'en96_renderer:full,koliber:radio');
  // Only estimated modules switch: a confirmed one keeps its screens.
  assert.equal(trainScreens(['36wed', 'dragon2'], ['36wed', 'dragon2']), '36wed:main,dragon2:main,dragon2:tdd');
  assert.ok(isEstimated('koliber') && !isEstimated('dragon2') && !isEstimated('newtrain'));
  assert.equal(parseSelection('newtrain:full')[0].label, 'newtrain whole display');
  assert.equal(parseSelection('koliber:full')[0].label, 'Koliber radio whole display');
});

test('toggleWhole: an estimated module switches between its screens and its whole display, in place', () => {
  const text = '36wed:main,en96_renderer:status,en96_renderer:speedo,dmi:dmi';
  const whole = toggleWhole(text, 'en96_renderer');
  assert.equal(whole, '36wed:main,en96_renderer:full,dmi:dmi');
  assert.equal(toggleWhole(whole, 'en96_renderer'), text);
  assert.equal(toggleWhole(text, 'koliber'), text); // not selected: unchanged
  assert.equal(toggleWhole('newtrain:full', 'newtrain'), 'newtrain:full'); // no table: stays whole
});

// /feed/live/loaded from [instance, module, active]; the view's polls as [seconds, instances].
const loaded = list => ({ known: list.length > 0, modules: list.map(([instance, module, active]) => ({ instance, module, active })) });
const run = polls => {
  let state = null;
  const shown = [];
  for (const [t, list] of polls) {
    state = followTrain(state, loaded(list), t * 1000);
    if (trainScreens(state.shown) !== shown.at(-1)?.[1]) shown.push([t, trainScreens(state.shown)]);
  }
  return shown;
};

test('followTrain: one cab load, one change; an idle radio shows and stays; the old train\'s overlap is not shown (hook log, Impuls reload)', () => {
  // Instance ids and times as in the game's hook log: evc is `?` there (not listed), and evc draws nothing anyway.
  const first = [[2, '36wed', true], [3, 'dmi', true], [4, 'dmi', false], [99, 'evc', true]];
  const radio = [5, 'koliber', false];
  const reload = [[7, '36wed', false], [8, 'dmi', false], [9, 'dmi', false]];
  const radio2 = [10, 'koliber', true];
  const settledNew = [[7, '36wed', true], [8, 'dmi', true], [9, 'dmi', false], [10, 'koliber', false]];
  assert.deepEqual(run([
    [200, []],                                  // page open before a cab
    [231, first], [233, first], [235, first], [237, first],
    [325, [...first, radio]], [327, [...first, radio]], [331, [...first, radio]], // the radio made, idle: shown once settled
    [376, [...first, radio, ...reload]], [378, [...first, radio, ...reload]],     // reload: new instances first
    [394, [...first, radio, ...reload, radio2]], [396, [...first, radio, ...reload, radio2]], [400, [...first, radio, ...reload, radio2]],
    [402, [...first, radio, ...reload, [10, 'koliber', false]]],                 // the radio's burst is over
    [407, settledNew], [409, settledNew], [413, settledNew], [431, settledNew],  // old ones destroyed
  ]), [[200, ''], [237, '36wed:main,dmi:dmi'], [331, '36wed:main,dmi:dmi,koliber:radio']]);
});

test('followTrain: the radio shows without traffic, with the train it was made in (hook log, Impuls second run)', () => {
  // The radio's pyscreen talks only when its instance is made (start-up) and on a change: idle at every poll here.
  const cab = [[0, '36wed', true], [1, 'dmi', true], [2, 'dmi', false], [3, 'evc', true]];
  const radioA = [4, 'koliber', false], radioB = [5, 'koliber', false];
  const switched = [[0, '36wed', false], [1, 'dmi', true], [2, 'dmi', false], [3, 'evc', true], radioA, radioB, [6, '36wed', true]];
  assert.deepEqual(run([
    [60, []],
    [80, cab], [82, cab], [86, cab],
    [518, [...cab, radioA]], [520, [...cab, radioA]], [524, [...cab, radioA]], // the radio first seen
    [670, [...cab, radioA, radioB]], [675, switched], [681, switched],         // the other cab end
  ]), [[60, ''], [86, '36wed:main,dmi:dmi'], [524, '36wed:main,dmi:dmi,koliber:radio']]);
  // A radio left behind in another train (older than all active instances) is not added.
  const e186 = [[2, '36wed', false], [5, 'koliber', false], [10, 'traxx_renderer', true]];
  assert.deepEqual(followTrain(null, loaded(e186), 0).shown, ['traxx_renderer']);
});

test('followTrain: another train replaces an idle one before the game destroys it; nothing at all after the cab', () => {
  const e186 = [1, 'traxx_renderer', false];
  const impuls = [[2, '36wed', true], [3, 'dmi', true]];
  assert.deepEqual(run([
    [0, [[1, 'traxx_renderer', true]]],
    [10, [e186, ...impuls]], [16, [e186, ...impuls]], // overlap: only the Impuls
    [30, impuls], [36, impuls],                       // E186 destroyed: no change
    [50, []], [56, []],                               // left the train
  ]), [[0, 'traxx_renderer:main,traxx_renderer:speedo,traxx_renderer:radio'], [16, '36wed:main,dmi:dmi'], [56, '']]);
  // Standing still (nothing active): all loaded.
  assert.deepEqual(followTrain(null, loaded([[1, '36wed', false], [2, 'dmi', false]]), 0).shown, ['36wed', 'dmi']);
});

test('screens: every module has a heading label', () => {
  for (const m of Object.keys(SCREENS)) assert.ok(MODULE_LABELS[m], m);
});

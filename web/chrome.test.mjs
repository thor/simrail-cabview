import test from 'node:test';
import assert from 'node:assert/strict';
import { feedState, combineStates, plainError, isOk } from './chrome.mjs';
import { ICON_NAMES, svg } from './icons.mjs';

const http = text => new Error(`http://127.0.0.1:8080/feed/live?module=dmi: HTTP 404 ${text}`);

test('feedState: the relay waiting for the game, in plain words', () => {
  const noHook = feedState({ live: true, started: true, error: http('waiting for game: hook 127.0.0.1:8765 not reachable') });
  assert.equal(noHook.state, 'waiting');
  assert.match(noHook.hint, /Start SimRail and load a cab/);
  const noCab = feedState({ live: true, started: true, error: http('waiting for game: no channel for dmi yet') });
  assert.equal(noCab.state, 'waiting');
  assert.match(noCab.hint, /Load a cab/);
  assert.equal(feedState({ live: true, started: true, error: http('server started without --live') }).state, 'waiting');
  // The hook attached after the cab loaded (/feed/live/loaded late): the driver must reload the cab.
  const late = feedState({ live: true, started: true, error: 'waiting for game: hook late' });
  assert.equal(late.title, 'Reload the cab');
  assert.match(late.hint, /leave the train and get back in/);
});

test('feedState: loading, catching up, live, replay, ended, lost', () => {
  assert.equal(feedState().state, 'loading');
  assert.equal(feedState({ live: true, started: true }).state, 'catching');
  assert.equal(feedState({ live: true, started: true, shown: true }).state, 'live');
  assert.equal(feedState({ started: true, shown: true }).state, 'replay');
  assert.equal(feedState({ started: true, shown: true, ended: true }).state, 'ended');
  assert.equal(feedState({ live: true, started: true, shown: true, ended: true }).state, 'reconnecting');
  assert.equal(feedState({ live: true, started: true, error: new TypeError('Failed to fetch') }).state, 'reconnecting');
  const err = feedState({ loadError: new Error('dmi has no UI (simrail_ui_v1)'), name: 'ETCS DMI' });
  assert.equal(err.state, 'error');
  assert.equal(err.title, "ETCS DMI didn't start");
  assert.ok(isOk(feedState({ started: true, shown: true })) && !isOk(err));
});

test('plainError: no URL or HTTP status; network failures in words', () => {
  assert.equal(plainError(http('no such module')), 'no such module');
  assert.equal(plainError(new TypeError('Failed to fetch')), "The cab view server can't be reached.");
});

test('combineStates: the best state of several guests wins', () => {
  const live = feedState({ live: true, started: true, shown: true });
  const waiting = feedState({ live: true, started: true, error: http('waiting for game: no channel for dmi yet') });
  assert.equal(combineStates([waiting, live]).state, 'live');
  assert.equal(combineStates([waiting]).state, 'waiting');
  assert.equal(combineStates([]).state, 'loading');
});

test('icons: inline stroke SVG in currentColor, nothing external', () => {
  for (const name of ICON_NAMES) {
    const s = svg(name);
    assert.match(s, /^<svg [^>]*viewBox="0 0 24 24"[^>]*stroke="currentColor"/);
    assert.doesNotMatch(s, /href|url\(|<script/);
  }
  assert.throws(() => svg('nope'));
});

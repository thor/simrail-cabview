import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feedUrlFor } from './screens.mjs';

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

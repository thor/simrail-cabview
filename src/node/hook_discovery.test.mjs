import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pickHook, findHook, listenFrom, preferredHookPort } from './hook_discovery.mjs';

test('pickHook: SimRail before the harness, newest first, others ignored', () => {
  const images = new Map([[1, 'SimRail.exe'], [2, 'harness.exe'], [3, 'node.exe'], [4, 'SimRail.exe']]);
  const hooks = [{ pid: 2, port: 2, mtime: 9 }, { pid: 1, port: 1, mtime: 1 }, { pid: 3, port: 3, mtime: 9 }, { pid: 4, port: 4, mtime: 2 }, { pid: 5, port: 5, mtime: 9 }];
  assert.equal(pickHook(hooks, images).port, 4);
  assert.equal(pickHook(hooks.slice(0, 1), images).port, 2);
  assert.equal(pickHook([hooks[2], hooks[4]], images), undefined);
});

test('findHook: no live hook means the preferred port; files of dead pids go', { skip: process.platform !== 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'hookdisc-'));
  writeFileSync(join(dir, `simrail-hook-${process.pid}.json`), JSON.stringify({ pid: process.pid, port: 1 })); // node, not a hook host
  writeFileSync(join(dir, 'simrail-hook-4294967.json'), JSON.stringify({ pid: 4294967, port: 2 }));
  assert.deepEqual(findHook(dir), { host: '127.0.0.1', port: preferredHookPort() });
  assert.ok(existsSync(join(dir, `simrail-hook-${process.pid}.json`)));
  assert.ok(!existsSync(join(dir, 'simrail-hook-4294967.json')));
});

test('listenFrom: a busy port moves on to the next', async () => {
  const busy = createServer();
  const port = await listenFrom(busy, 0, '127.0.0.1');
  const a = createServer(), b = createServer();
  try {
    const got = await listenFrom(a, port, '127.0.0.1');
    assert.notEqual(got, port);
    assert.ok(got > 0);
    assert.ok(await listenFrom(b, port, '127.0.0.1', 0) > 0); // no tries left: any free port
  } finally {
    for (const s of [busy, a, b]) s.close();
  }
});

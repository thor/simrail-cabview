import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { libraryPaths, install, uninstall, hookInstalled, proxyInstalled, injectLoop, pluginsDir } from './hook.mjs';

test('libraryPaths reads every library from libraryfolders.vdf', () => {
  const vdf = '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"C:\\\\Program Files (x86)\\\\Steam"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"E:\\\\SteamLibrary"\n\t}\n}';
  assert.deepEqual(libraryPaths(vdf), ['C:\\Program Files (x86)\\Steam', 'E:\\SteamLibrary']);
});

test('install keeps the original, uninstall puts it back', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cabview-hook-'));
  try {
    const game = join(dir, 'SimRail'), plugins = pluginsDir(game);
    mkdirSync(plugins, { recursive: true });
    const dll = join(plugins, 'libsimrailwasmruntime.dll'), orig = join(plugins, 'libsimrailwasmruntime_orig.dll');
    writeFileSync(dll, 'original');
    const proxy = join(dir, 'proxy.dll');
    writeFileSync(proxy, 'proxy -> libsimrailwasmruntime_orig.dll');
    const idle = { running: () => false };

    assert.throws(() => install(game, proxy, { running: () => true }), /running/);
    assert.throws(() => install(game, join(dir, 'missing.dll'), idle), /missing/);
    assert.equal(readFileSync(dll, 'utf8'), 'original');

    assert.ok(!proxyInstalled(game));
    install(game, proxy, idle);
    assert.ok(hookInstalled(game, proxy));
    assert.ok(proxyInstalled(game)); // then the exe doesn't inject
    assert.equal(readFileSync(orig, 'utf8'), 'original');
    install(game, proxy, idle); // again: the backup stays the original
    assert.equal(readFileSync(orig, 'utf8'), 'original');

    assert.equal(uninstall(game, idle), true);
    assert.equal(readFileSync(dll, 'utf8'), 'original');
    assert.ok(!existsSync(orig));
    assert.equal(uninstall(game, idle), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('injectLoop refuses a missing injector', async () => {
  await assert.rejects(injectLoop(join(tmpdir(), 'no-such-simrail-hook.exe'), () => {}), /missing/);
});

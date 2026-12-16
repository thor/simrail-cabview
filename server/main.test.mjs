// POST /hook/cmd end to end: server/main.mjs --hook <fake> --inject forwards
// command lines to the hook and logs one line per POST.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { encodeRecord } from '../src/tap.mjs';

test('a tap command reaches the hook and the server log; others are refused', async t => {
  const got = [];
  let connected;
  const isConnected = new Promise(r => { connected = r; });
  const hook = createServer(c => {
    c.write(encodeRecord({ sock: 255, kind: 8, timer: 0n, peer: 1n, data: new TextEncoder().encode('hook') }));
    c.on('data', d => got.push(...d.toString().split('\n').filter(Boolean)));
    c.on('error', () => {}); // reset when the server is killed
    connected();
  }).listen(0, '127.0.0.1');
  await once(hook, 'listening');
  const server = spawn(process.execPath, [fileURLToPath(new URL('./main.mjs', import.meta.url)), '--hook', `127.0.0.1:${hook.address().port}`, '--inject', '--port', '0']);
  t.after(() => { server.kill(); hook.close(); });
  let out = '';
  server.stdout.on('data', d => { out += d; });
  const until = async f => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 50)); assert.ok(f(), out); };
  await until(() => /cab view: http:\/\/127\.0\.0\.1:(\d+)/.test(out) && /hook: connected/.test(out));
  await isConnected;
  const port = out.match(/cab view: http:\/\/127\.0\.0\.1:(\d+)/)[1];
  const post = body => fetch(`http://127.0.0.1:${port}/hook/cmd`, { method: 'POST', headers: { 'X-Cabview': '1' }, body });

  assert.equal((await post('tap dmi 0.8126 0.0769')).status, 202);
  assert.equal((await post('tap dmi 0.4 0.5 2100')).status, 202); // a long press
  assert.equal((await post('bogus dmi 1')).status, 400);
  assert.equal((await post('tap dmi 0.4 0.5 5001')).status, 400); // longer than the cap
  assert.equal((await post('tap dmi 0.4 0.5 x')).status, 400);
  await until(() => got.length === 2 && out.includes('hook cmd: tap dmi 0.4 0.5 2100'));
  assert.deepEqual(got, ['tap dmi 0.8126 0.0769', 'tap dmi 0.4 0.5 2100']);
});

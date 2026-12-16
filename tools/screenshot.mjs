// Screenshot a page in headless Edge over the DevTools protocol, after a
// real-time wait (streams and rAF keep running), and print its console.
//
// usage: node tools/screenshot.mjs <url> <out.png> [--wait ms] [--size WxH] [--dpr 1] [--browser path] [--gl swiftshader]
//        [--touch "ms:x:y[:hold];..."] [--shots ms,ms]
// --dpr: devicePixelRatio (the PNG is size * dpr pixels).
// --touch: touches at CSS pixel x, y, ms after navigation, held 100 ms or <hold>;
//          "ms:x:y:hold:x2:y2" drags to x2, y2 during the hold.
// --shots: extra screenshots <out>-<ms>.png at those times.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values: o, positionals: [url, out] } = parseArgs({
  allowPositionals: true,
  options: {
    wait: { type: 'string', default: '8000' },
    size: { type: 'string', default: '1024x1024' },
    dpr: { type: 'string', default: '1' },
    browser: { type: 'string', default: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' },
    gl: { type: 'string', default: 'swiftshader' },
    port: { type: 'string', default: '9333' },
    touch: { type: 'string', default: '' },
    shots: { type: 'string', default: '' },
  },
});
if (!url || !out) { console.error('usage: node tools/screenshot.mjs <url> <out.png> [--wait ms] [--size WxH]'); process.exit(1); }

const [w, h] = o.size.split('x').map(Number);
const profile = mkdtempSync(join(tmpdir(), 'cabview-edge-'));
const browser = spawn(o.browser, [
  '--headless', `--remote-debugging-port=${o.port}`, `--user-data-dir=${profile}`,
  `--window-size=${w},${h}`, `--force-device-scale-factor=${o.dpr}`, '--no-first-run', '--no-default-browser-check',
  `--use-angle=${o.gl}`, '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', 'about:blank',
], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));
try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${o.port}/json`)).json()).find(t => t.type === 'page'); } catch {}
  }
  if (!target) throw new Error('browser did not start');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id) { pending.get(m.id)?.(m); pending.delete(m.id); }
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type !== 'debug')
      console.log(`[console.${m.params.type}] ${m.params.args.map(a => a.value ?? a.description).join(' ')}`);
    else if (m.method === 'Runtime.exceptionThrown') console.log(`[exception] ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
  };
  const call = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });

  await call('Runtime.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: Number(o.dpr), mobile: false });
  await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await call('Page.navigate', { url });
  const t0 = Date.now(), events = [];
  const touch = (type, x, y) => call('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  for (const s of o.touch.split(';').filter(Boolean)) {
    const [at, x, y, hold = 100, x2 = x, y2 = y] = s.split(':').map(Number);
    events.push([at, () => touch('touchStart', x, y)], [at + hold, () => touch('touchEnd', x2, y2)]);
    if (x2 !== x || y2 !== y) for (let i = 1; i <= 5; i++) events.push([at + hold * i / 6, () => touch('touchMove', x + (x2 - x) * i / 5, y + (y2 - y) * i / 5)]);
  }
  const png = async file => { writeFileSync(file, Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); console.log(`wrote ${file}`); };
  for (const at of o.shots.split(',').filter(Boolean).map(Number)) events.push([at, () => png(out.replace(/\.png$/i, `-${at}.png`))]);
  const until = at => sleep(Math.max(0, at - (Date.now() - t0)));
  for (const [at, fn] of events.sort((a, b) => a[0] - b[0])) { await until(at); await fn(); }
  await until(Number(o.wait));
  const info = await call('Runtime.evaluate', {
    expression: `JSON.stringify({ title: document.title, feeds: performance.getEntriesByType('resource').filter(e => e.name.includes('/feed/')).length, navs: performance.getEntriesByType('navigation').map(n => n.type), status: document.getElementById('status')?.textContent, taps: window.cabview?.taps,
      gl: (() => { const g = document.createElement('canvas').getContext('webgl'); const d = g?.getExtension('WEBGL_debug_renderer_info'); return g ? g.getParameter(d ? d.UNMASKED_RENDERER_WEBGL : g.RENDERER) : 'none'; })() })`,
  });
  console.log(info.result.result.value);
  const shot = await call('Page.captureScreenshot', { format: 'png' });
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  console.log(`wrote ${out}`);
  ws.close();
} finally {
  // Edge spawns a process tree; kill all of it so no headless instance lingers.
  spawn('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { stdio: 'ignore' });
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}

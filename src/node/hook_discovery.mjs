// Where the hook DLL listens, and a listen() that never fails on a busy port.
// The DLL takes SIMRAIL_HOOK_PORT (8765) or the next free port and publishes
// it in %TEMP%\simrail-hook-<pid>.json as {"pid", "port"} (docs/bus-hook.md).
import { readdirSync, readFileSync, statSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const preferredHookPort = () => Number(process.env.SIMRAIL_HOOK_PORT || 8765);
const HOSTS = ['simrail.exe', 'harness.exe']; // processes a hook lives in, preferred first

// The hook to use among the published ones ([{ pid, port, mtime }]), given the
// running processes (Map pid -> image name): SimRail's first, newest first.
export function pickHook(hooks, images) {
  const rank = h => HOSTS.indexOf(images.get(h.pid)?.toLowerCase());
  return hooks.filter(h => rank(h) >= 0).sort((a, b) => rank(a) - rank(b) || b.mtime - a.mtime)[0];
}

// pid -> image name of every running process.
function processes() {
  const out = execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
  return new Map(out.split(/\r?\n/).filter(Boolean).map(l => { const [name, pid] = l.slice(1).split('","'); return [Number(pid), name]; }));
}

// { host, port } of the live hook, else the preferred port. Removes the files
// of processes that are gone.
export function findHook(dir = tmpdir()) {
  const hooks = [];
  for (const f of readdirSync(dir).filter(f => /^simrail-hook-\d+\.json$/.test(f))) {
    try { hooks.push({ ...JSON.parse(readFileSync(join(dir, f), 'utf8')), file: join(dir, f), mtime: statSync(join(dir, f)).mtimeMs }); } catch {}
  }
  let hook;
  if (hooks.length) {
    try {
      const images = processes();
      for (const h of hooks) if (!images.has(h.pid)) rmSync(h.file, { force: true });
      hook = pickHook(hooks, images);
    } catch {} // no tasklist: the preferred port
  }
  return { host: '127.0.0.1', port: hook?.port ?? preferredHookPort() };
}

// server.listen() on `port`, else one of the next tries - 1, else any free
// port. Resolves to the port it got.
export async function listenFrom(server, port, host, tries = 10) {
  for (let i = 0; ; i++) {
    const p = i < tries ? port + i : 0;
    try {
      await new Promise((ok, no) => server.once('error', no).listen(p, host, () => { server.off('error', no); ok(); }));
      return server.address().port;
    } catch (e) {
      if ((e.code !== 'EADDRINUSE' && e.code !== 'EACCES') || p === 0) throw e;
    }
  }
}

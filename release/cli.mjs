// simrail-cabview.exe: the user-facing launcher (a Node single executable,
// built by release/build.mjs; also runs as `node release/cli.mjs` in a checkout).
//
//   simrail-cabview                 install the hook if needed (asks first), serve, open the browser
//   simrail-cabview install         install the hook plugin into SimRail
//   simrail-cabview uninstall       put the original file back
//   simrail-cabview serve [args]    run the server; args go to server/main.mjs (--lan, --port, --capture, ...)
//   simrail-cabview --version
//
// --game <SimRail folder> (or SIMRAIL_DIR) skips the Steam lookup.
import { isSea } from 'node:sea';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { networkInterfaces } from 'node:os';
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline/promises';
import * as hook from './hook.mjs';

// Packaged, server/ src/ web/ sit beside this file in the executable's read-only VFS.
const ROOT = isSea() ? import.meta.dirname : join(import.meta.dirname, '..');
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const PROXY = isSea()
  ? join(dirname(process.execPath), 'libsimrailwasmruntime.dll')
  : join(ROOT, 'native', 'runtime-proxy', 'target', 'release', 'libsimrailwasmruntime.dll');
// Server args when double-clicked; becomes ['--hook'] once the server relays the hook's stream.
const DEFAULT_SERVE_ARGS = [];

const USAGE = `simrail-cabview ${VERSION}: SimRail's cab screens in your browser.

  simrail-cabview                 install the hook if needed, start the server, open the browser
  simrail-cabview install         install the hook plugin into SimRail (SimRail must be closed)
  simrail-cabview uninstall       remove it again (puts the game's original file back)
  simrail-cabview serve [--lan] [--port 8080]
                                  start the server only; --lan lets a tablet on your network connect
  simrail-cabview --version

  --game <folder>                 the SimRail folder, if it isn't found in your Steam libraries`;

const argv = process.argv.slice(2);
const doubleClicked = argv.length === 0;

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(question)).trim(); } finally { rl.close(); }
}

async function locateGame(given) {
  const game = given ?? hook.findGame() ?? (process.stdin.isTTY
    ? (await ask('SimRail was not found in your Steam libraries.\nPaste the SimRail folder (…\\steamapps\\common\\SimRail): ')).replace(/^"|"$/g, '')
    : null);
  if (!hook.isGameDir(game)) throw new Error(`Not a SimRail folder: ${game ?? '(none)'}. Pass it with --game "<folder>".`);
  return game;
}

function friendly(e) {
  if (e.code === 'EPERM' || e.code === 'EACCES') return `${e.message}\nWindows refused the change. Run simrail-cabview as administrator (right-click > Run as administrator).`;
  if (e.code === 'EADDRINUSE') return `Port ${e.port} is already in use. Is simrail-cabview already running? Otherwise pick another port with --port.`;
  return e.message;
}

// The hook step of a double-click: swap the proxy in after asking. An injector
// would replace this with "inject into the running game".
async function ensureHook(game) {
  if (hook.hookInstalled(game, PROXY)) return;
  const answer = await ask(`The hook plugin isn't installed in ${game}.\n`
    + `Installing replaces SimRail_Data\\Plugins\\libsimrailwasmruntime.dll and keeps the original;\n`
    + `"simrail-cabview uninstall" puts it back. Install now? [Y/n] `);
  if (/^n/i.test(answer)) return console.log('Not installed. Starting the server anyway.\n');
  try {
    hook.install(game, PROXY);
    console.log('Hook installed. Start (or restart) SimRail to load it.\n');
  } catch (e) { console.log(`Not installed: ${friendly(e)}\nStarting the server anyway.\n`); }
}

async function serve(game, args, { open = false } = {}) {
  if (!args.some(a => a === '--screens' || a.startsWith('--screens='))) args = ['--screens', hook.screensDir(game), ...args];
  const { values } = parseArgs({ args, strict: false, options: { port: { type: 'string' }, lan: { type: 'boolean' } } });
  const port = values.port ?? '8080';
  // Fail on a busy port before printing an address that isn't ours.
  await new Promise((ok, no) => { const s = createServer().once('error', no).listen(Number(port), values.lan ? '0.0.0.0' : '127.0.0.1', () => s.close(ok)); });
  process.argv = [process.argv[0], process.argv[1], ...args]; // server/main.mjs parses these
  await import(pathToFileURL(join(ROOT, 'server', 'main.mjs')));
  const lan = values.lan ? Object.values(networkInterfaces()).flat().filter(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => a.address) : [];
  console.log(`\nOn this PC: http://127.0.0.1:${port}/`);
  for (const ip of lan) console.log(`On a tablet (same network): http://${ip}:${port}/`);
  console.log('Close this window or press Ctrl+C to stop.');
  if (open) setTimeout(() => spawn('explorer.exe', [`http://127.0.0.1:${port}/`], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(), 500);
}

async function main() {
  if (argv[0] === '--version' || argv[0] === '-v') return console.log(VERSION);
  if (argv[0] === 'help' || argv[0] === '--help' || argv[0] === '-h') return console.log(USAGE);
  let given = process.env.SIMRAIL_DIR;
  const rest = [];
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === '--game') given = argv[++i];
    else if (argv[i].startsWith('--game=')) given = argv[i].slice(7);
    else rest.push(argv[i]);
  }
  const cmd = argv[0];
  if (doubleClicked) {
    console.log(`simrail-cabview ${VERSION}\n`);
    const game = await locateGame(given);
    await ensureHook(game);
    return serve(game, DEFAULT_SERVE_ARGS, { open: true });
  }
  if (cmd === 'install') {
    const game = await locateGame(given);
    hook.install(game, PROXY);
    return console.log(`Hook installed in ${hook.pluginsDir(game)}. Start (or restart) SimRail to load it.`);
  }
  if (cmd === 'uninstall') {
    const game = await locateGame(given);
    return console.log(hook.uninstall(game) ? `Original restored in ${hook.pluginsDir(game)}.` : 'The hook was not installed; nothing to do.');
  }
  if (cmd === 'serve') return serve(await locateGame(given), rest);
  console.log(USAGE);
  process.exitCode = 1;
}

async function fail(e) {
  console.error(`\nError: ${friendly(e)}`);
  // A double-clicked console window would close before the message can be read.
  if (doubleClicked && process.stdin.isTTY) await ask('Press Enter to close.');
  process.exit(1);
}
process.on('uncaughtException', fail);
main().catch(fail);

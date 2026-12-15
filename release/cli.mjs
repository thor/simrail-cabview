// simrail-cabview-cli.exe: the server and the hook injector behind the app
// window (native/cabview-app), and the command line (a Node single
// executable, built by release/build.mjs; also runs as `node release/cli.mjs`
// in a checkout).
//
//   simrail-cabview-cli             serve, open the browser, hook into SimRail whenever it runs (no game file changes)
//   simrail-cabview-cli start [--inject] [--lan] [--port N] [--no-open] [--no-attach] [server args]
//                                   the same with options (the window runs `start --no-open`);
//                                   --inject: the browser's DMI taps go to the game (server --inject);
//                                   --no-attach: no injecting (tests, or with --capture)
//   simrail-cabview-cli --inject    = start --inject
//   simrail-cabview-cli install     alternative: install the hook into SimRail as a file
//   simrail-cabview-cli uninstall   put the original file back
//   simrail-cabview-cli serve [args] run the server only; args go to server/main.mjs (default feed --hook)
//   simrail-cabview-cli --version
//
// --game <SimRail folder> (or SIMRAIL_DIR) skips the Steam lookup.
import { isSea } from 'node:sea';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { networkInterfaces } from 'node:os';
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import * as hook from './hook.mjs';

// Packaged, server/ src/ web/ sit beside this file in the executable's read-only VFS.
const ROOT = isSea() ? import.meta.dirname : join(import.meta.dirname, '..');
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
// One DLL for both ways in: simrail_hook.dll is injected under that name and
// installed as libsimrailwasmruntime.dll (the file name selects the mode).
// In a checkout, simrail-hook.exe makes simrail_hook.dll from the build itself.
const BIN = isSea() ? dirname(process.execPath) : join(ROOT, 'native', 'runtime-proxy', 'target', 'release');
const PROXY = join(BIN, isSea() ? 'simrail_hook.dll' : 'libsimrailwasmruntime.dll');
const INJECTOR = join(BIN, 'simrail-hook.exe');
const FEEDS = ['--hook', '--live', '--capture'];

const USAGE = `simrail-cabview-cli ${VERSION}: SimRail's cab screens in your browser.
(simrail-cabview.exe is the window; this is the same without it.)

  simrail-cabview-cli             start the server, open the browser, and hook into SimRail
                                  whenever it runs (no game file is changed)
  simrail-cabview-cli start [--inject] [--lan] [--port 8080] [--no-open]
                                  the same with options: --inject: taps on the ETCS screen (DMI)
                                  in the browser act in the game (experimental); --lan lets a
                                  tablet on your network connect; --no-open: no browser
  simrail-cabview-cli install     alternative: install the hook into SimRail as a file
                                  (SimRail must be closed)
  simrail-cabview-cli uninstall   remove that file again (puts the game's original back)
  simrail-cabview-cli serve [--lan] [--port 8080]
                                  start the server only (follows a hook already in the game)
  simrail-cabview-cli --version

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
  if (e.code === 'EPERM' || e.code === 'EACCES') return `${e.message}\nWindows refused the change. Run it as administrator (right-click > Run as administrator).`;
  return e.message;
}

// The hook step of a double-click: inject into SimRail whenever it runs; no
// game file changes. Skipped when the hook is installed as a file.
function startHook(game) {
  if (hook.proxyInstalled(game)) return console.log('The hook is installed in SimRail as a file ("simrail-cabview-cli uninstall" removes it).\n');
  console.log(hook.gameRunning()
    ? 'SimRail is already running: the hook attaches now. Load (or reload) the cab afterwards.\n'
    : 'Start SimRail now; the hook attaches when it starts.\n');
  hook.injectLoop(INJECTOR, l => console.log(`hook: ${l}`)).catch(e => console.log(`hook: ${friendly(e)}`));
}

async function serve(game, args, { open = false } = {}) {
  if (!args.some(a => FEEDS.some(f => a === f || a.startsWith(`${f}=`)))) args = ['--hook', ...args];
  if (!args.some(a => a === '--screens' || a.startsWith('--screens='))) args = ['--screens', hook.screensDir(game), ...args];
  const { values } = parseArgs({ args, strict: false, options: { lan: { type: 'boolean' } } });
  process.argv = [process.argv[0], process.argv[1], ...args]; // server/main.mjs parses these
  // The port it got: --port (8080) or, if that is busy, another one.
  const port = await (await import(pathToFileURL(join(ROOT, 'server', 'main.mjs')))).listening;
  const lan = values.lan ? Object.values(networkInterfaces()).flat().filter(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => a.address) : [];
  console.log(`\nOn this PC: http://127.0.0.1:${port}/`);
  for (const ip of lan) console.log(`On a tablet (same network): http://${ip}:${port}/`);
  if (process.stdout.isTTY) console.log('Close this window or press Ctrl+C to stop.');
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
  if (doubleClicked || cmd === '--inject' || cmd === 'start') {
    console.log(`simrail-cabview ${VERSION}\n`);
    const game = await locateGame(given);
    const flags = ['--no-open', '--no-attach'];
    const args = [...(cmd === '--inject' ? ['--inject'] : []), ...rest.filter(a => !flags.includes(a))];
    if (args.includes('--inject')) console.log('--inject: taps on the ETCS screen in the browser go to the game.\n');
    await serve(game, args, { open: !rest.includes('--no-open') });
    if (!rest.includes('--no-attach')) startHook(game);
    return;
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

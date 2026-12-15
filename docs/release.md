# Release

What a user downloads, how it is built, and how a version gets released.

## What ships

`simrail-cabview-<version>-windows-x64.zip` on GitHub Releases:

- `simrail-cabview.exe`: the app window ([below](#the-app-window)); it runs
  the next one.
- `simrail-cabview-cli.exe`: a Node single executable application (SEA) whose
  main is `release/cli.mjs`. `server/`, `src/`, `web/`, `package.json` and
  `release/hook.mjs` are embedded as SEA assets with `useVfs`, so they are a
  read-only virtual file system next to the main script. `server/main.mjs`
  then runs unchanged: its `readFile` of `web/` and `src/` and its imports
  resolve inside the VFS, so there is no separate asset layer and dev
  behaviour is untouched. The game's modules are never bundled; the server
  reads them from the detected install.
- `simrail-hook.exe` and `simrail_hook.dll`: the injector and the hook DLL
  ([bus-hook.md](bus-hook.md) "Injected mode"). The DLL is the crate's
  `libsimrailwasmruntime.dll` under the name that selects injected mode;
  `install` copies the same file into the game as
  `libsimrailwasmruntime.dll` (proxy mode).
- `README.txt` (`release/README.txt`): steps for users.

Node SEA won over a Rust launcher bundling node: it is one exe from the Node
binary already used, with no bundler (the VFS keeps the ES modules as files).
The window on top is Rust, as the hook already is.

## The app window

`native/cabview-app` (crate `simrail-cabview`, egui via eframe with the glow
backend) is what users double-click. One small window:

- Start/Stop and the server state; "On this PC" with the URL and "Open in
  browser", "On a tablet" with each LAN address when LAN is on; SimRail:
  waiting, hook attached, or hooked (the relay is connected).
- Two settings, kept in `%APPDATA%\simrail-cabview\settings.json`
  (`{"inject": false, "lan": false}`; an optional `"game": "<folder>"` there
  is passed as `--game`). Changing one saves it and restarts the server.
- The log: the CLI's stdout and stderr, live, selectable, "Copy all"; the
  last 3000 lines are kept.

It runs `simrail-cabview-cli.exe start --no-open [--inject] [--lan]` from its
own folder (in a checkout without one: `node release/cli.mjs`) with no
console window, in a job object with kill-on-close: Stop, a settings change,
closing the window, or the window's process dying ends the server and the
injector it started. All status comes from the CLI's output lines
(`On this PC:`, `On a tablet ...:`, `hook: injected`, `hook: connected to`,
`hook: connection closed`, `hook: SimRail closed`); `Status::push` and its
tests are the parser. A second start brings the first window forward (named
mutex). `CABVIEW_SERVER_ARGS` appends arguments to `start` for tests, and the
window then opens without taking the focus, e.g.
`--port 18090 --no-attach --capture <session>` (no hook, no injecting).

Why egui: it is mature on Windows, needs no runtime (one 5.4 MB exe next to
a 100 MB SEA), builds in about 2 minutes cold, and the window is about 300
lines of safe Rust. gpui (Zed's) is pre-1.0 with a large dependency tree and
API churn; raw Win32 controls would be smaller but need a manifest, DPI
handling, fonts and layout code for the same window. glow (OpenGL) instead of
eframe's default wgpu keeps the exe and the build smaller; a PC that runs
SimRail has OpenGL.

## The command line (`release/cli.mjs`)

`simrail-cabview-cli.exe` is also the scripting interface; the window adds
nothing it can't do.

| Command | Does |
|---|---|
| `start [--inject] [--lan] [--port N] [--no-open] [--no-attach] [server args]` | what the window runs, and the double-click below with options; `--no-attach` skips the inject loop (tests, `--capture`) |
| (double-click, no args) | find SimRail, serve (`--hook`), open `http://127.0.0.1:8080/` (or the port the server got if 8080 is busy: `listening` from `server/main.mjs`), then inject into every SimRail run (`injectLoop()` in `release/hook.mjs`: `simrail-hook.exe inject --wait`, wait for the game to exit, repeat); skipped when the hook is installed as a file |
| `--inject` | as the double-click, with the server's `--inject`: taps on the browser's DMI and Impuls 2 cab screen go to the game's (experimental, [input.md](input.md)) |
| `install` / `uninstall` | alternative: swap the DLL in as a file / put the original back (as `tools/swap-runtime.ps1`); refused while SimRail runs |
| `serve [args]` | `server/main.mjs` with `--screens <install>\SimRail_Data\StreamingAssets\screens` and, without `--hook`/`--live`/`--capture`, `--hook` added; every other arg passes through (`--lan`, `--port`, `--inject`) |
| `--version` | the package version |

`--game <folder>` or `SIMRAIL_DIR` overrides the lookup (Steam's
`SteamPath` / `InstallPath` in the registry, then every library in
`steamapps\libraryfolders.vdf`); without either and with nothing found, it
asks in a console, and under the window logs the error (then `"game"` in
settings.json). In a checkout the same file runs as `node release/cli.mjs`, with the
DLL and injector from `native/runtime-proxy/target/release` (the injector
makes `simrail_hook.dll` from the build itself). `release/hook.mjs` is the only
code that knows how the hook gets into the game.

## Build locally

```powershell
cd native/runtime-proxy; cargo build --release; cd ../..
cd native/cabview-app; cargo build --release; cd ../..
node release/build.mjs     # dist/: both exes and simrail-cabview-<version>-windows-x64.zip
dist\simrail-cabview-cli.exe serve --capture C:\...\captures\<session>
dist\simrail-cabview-cli.exe install --game <a copy or fake SimRail folder>
$env:CABVIEW_SERVER_ARGS = '--port 18090 --no-attach --capture C:\...\captures\<session>'; dist\simrail-cabview.exe
```

`CABVIEW_DIST=<folder>` builds there instead (emptied first: never point it
at a folder in use). `dist/` is gitignored. Needs the Node version CI uses (26; SEA `useVfs`).
The exes are unsigned, so SmartScreen warns on first run ([Code signing](#code-signing)).

## Releasing

[release-please](https://github.com/googleapis/release-please-action)
(`.github/workflows/release.yml`) runs on every push to `main`. It keeps a
release PR open that bumps `package.json`, `package-lock.json` and
`CHANGELOG.md` from the conventional commits since the last release; merging
it tags `v<version>`, creates the GitHub release, and the `build` job then
builds on `windows-latest` and uploads the zip to it.
`.github/workflows/ci.yml` runs `npm test`, the proxy build, the app

- Commit subjects must be conventional for a release to happen: `feat: ...`
  (minor), `fix: ...` (patch), `feat!: ...` or a `BREAKING CHANGE:` footer
  (major); `docs:`, `chore:`, `refactor:`, `test:`, `ci:` don't release. A
  scope is fine: `feat(server): ...`.
- The first release is 0.1.0: the manifest (`.release-please-manifest.json`)
  starts empty and `release-please-config.json` sets `initial-version`.
  `bootstrap-sha` keeps the older, non-conventional history out of the
  changelog; both are ignored after the first release.
- The repository setting "Allow GitHub Actions to create and approve pull
  requests" (Settings > Actions > General) must be on for the release PR.

## Code signing

Nothing is signed: there is no certificate. Windows then shows "Windows
protected your PC" on a downloaded exe until the user picks "Run anyway", and
every new version starts with no reputation. Smart App Control (Windows 11)
can block unsigned files outright.
([SmartScreen reputation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation))

Options (facts as of 2026-12; check before buying):

| Option | Cost | Catch |
|---|---|---|
| OV certificate from a CA (EV adds nothing for SmartScreen any more) | roughly a few hundred USD a year, key on a hardware token or the CA's cloud HSM | identity check; still warns until reputation builds |
| [Azure Artifact Signing](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart) (formerly Trusted Signing) | from 9.99 USD a month ([pricing](https://azure.microsoft.com/pricing/details/artifact-signing/)), paid Azure subscription | identity validation; individuals only in the US and Canada, organisations also in the EU, UK, Norway and a few more |
| [SignPath Foundation](https://signpath.org/terms) | free for open source | OSI licence, public repository built from source, manual approval per release, and a "no tools that circumvent security measures" rule an injector would have to clear; this repo is private |

What signing would change: SmartScreen shows the publisher's name, and
reputation then builds per certificate instead of per file, so later versions
warn less or not at all. What it wouldn't: Defender judges files and
behaviour, not only the signature. `simrail-hook.exe` opens another process
and loads a DLL into it, which is what malware does, so a heuristic flag stays
possible; a signature makes a false-positive report
([submission](https://www.microsoft.com/wdsi/filesubmission)) easier to
resolve and lets reputation stick across releases. Signing would cover all
four files (`simrail-cabview.exe`, `simrail-cabview-cli.exe`, `simrail-hook.exe`, `simrail_hook.dll`).

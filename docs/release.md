# Release

What a user downloads, how it is built, and how a version gets released.

## What ships

`simrail-cabview-<version>-windows-x64.zip` on GitHub Releases:

- `simrail-cabview.exe`: the app ([below](#the-app)): the window, the
  server with the hook relay, and the command line, in one Rust exe
  (`native/cabview-app`). `web/` and `src/` (the pages and the shared host
  code, ~200 KB, tests left out) are embedded at build time (`build.rs`);
  the game's modules are never bundled, the server reads them from the
  detected install.
- `simrail-hook.exe` and `simrail_hook.dll`: the injector and the hook DLL
  ([bus-hook.md](bus-hook.md) "Injected mode"). The DLL is the crate's
  `libsimrailwasmruntime.dll` under the name that selects injected mode;
  `install` copies the same file into the game as
  `libsimrailwasmruntime.dll` (proxy mode).
- `README.txt` (`release/README.txt`): steps for users.

Until 0.2.0 the server was Node (`server/main.mjs --hook`) packed as a
Node single executable (`simrail-cabview-cli.exe`, 100 MB, zip 42.7 MB)
that the window ran as a child process and read its status from the log
lines. The relay moved into the app (backlog item 11, [worklog.md](worklog.md)):
one exe, no server process, job object or log parsing; the window reads the
state directly. Node stays for the developer tools (`--capture`, `--live`,
cohost).

## The app

`native/cabview-app` (crate `simrail-cabview`, Rust edition 2024, egui via
eframe with the glow backend; ~1,850 lines plus ~680 of tests). Tests:
`relay_tests.rs` (the Node relay's tests, ported; streams go through
`hook.rs`), `server_tests.rs` (the browser contract end to end: server and
relay against a fake hook over TCP and HTTP), and unit tests in `tap.rs`,
`discovery.rs`, `game.rs`, `window.rs`. Modules:

| Module | Does |
|---|---|
| `tap.rs` | tap records (`src/tap.mjs`): encode, incremental parser |
| `relay.rs` | the relay without sockets or clocks: channels, instances, history per sending socket, `io` codes, `pick_channels`, `loaded_modules`, `Translator`, `catch_up` (late join) |
| `hook.rs` | the connection to the DLL (retry, hello check, 5 s drop), commands, and a page's stream (history, live edge, live records, takeover) |
| `http.rs`, `server.rs` | a small HTTP/1.1 server (keep-alive, chunked streams written as they come) and the routes the browser uses ([browser-view.md](browser-view.md#how-it-fits-together)) |
| `discovery.rs` | the port the DLL published (`%TEMP%\simrail-hook-<pid>.json`) |
| `game.rs` | finding SimRail (Steam registry, `libraryfolders.vdf`), install/uninstall, the inject loop |
| `app.rs` | start: find the game, serve, follow the hook, inject; what Start and `serve` run |
| `window.rs` | the window |

Dependencies: `eframe`, `serde`/`serde_json` (settings, JSON routes),
`windows-sys` (single instance, registry, process list, console); no new
crates for the relay. The HTTP server is std only (~150 lines): the routes
need GET/HEAD, one small POST, keep-alive (a module's first load fetches
hundreds of files) and chunked streams where each batch goes out at once,
which a hand-written writer guarantees without checking an HTTP crate's
buffering.

### The app window

What users double-click. One small window:

- Start/Stop and the server state; "On this PC" with the URL and "Open in
  browser", "On a tablet" with the LAN address when LAN is on; SimRail:
  waiting, hook attached (the injector succeeded), hooked (the relay is
  connected), or installed as a game file. Read from the running server
  and inject loop each frame.
- Two settings, kept in `%APPDATA%\simrail-cabview\settings.json`
  (`{"inject": false, "lan": false}`; an optional `"game": "<folder>"` there
  is used instead of the Steam lookup). Changing one saves it and restarts
  the server (same port: the old one is closed first).
- The log: what the server, relay and injector report, selectable, "Copy
  all"; the last 3000 lines are kept.

Stop, a settings change or closing the window stops the server, the hook
connection and the injector (`simrail-hook.exe inject --wait`, a child
process). A second start brings the first window forward (named mutex).

Why egui: it is mature on Windows, needs no runtime, builds in about 2
minutes cold, and the window is about 200 lines of safe Rust. gpui (Zed's)
is pre-1.0 with a large dependency tree and API churn; raw Win32 controls
would be smaller but need a manifest, DPI handling, fonts and layout code
for the same window. glow (OpenGL) instead of eframe's default wgpu keeps
the exe and the build smaller; a PC that runs SimRail has OpenGL.

### The command line

The same exe with arguments; the window adds nothing it can't do.

| Command | Does |
|---|---|
| (no arguments) | the window |
| `serve [--lan] [--inject] [--port 8080] [--no-attach] [--hook host:port] [--game <folder>]` | the window's Start without the window, until Ctrl+C: find SimRail, serve on `--port` (busy: the next 9, then any free port; the log line `On this PC:` has it), follow the hook, inject it into every SimRail run (`--no-attach`: don't; skipped when the hook is installed as a file). `--hook` follows that address instead of the published one. `--inject`: taps on the browser's DMI and Impuls 2 cab screen go to the game (experimental, [input.md](input.md)) |
| `install` / `uninstall` | alternative: swap the DLL in as a file / put the original back (as `tools/swap-runtime.ps1`); refused while SimRail runs |
| `--version` | the package version (`package.json`, read by `build.rs`) |

`--game <folder>` or `SIMRAIL_DIR` overrides the lookup (Steam's
`SteamPath` / `InstallPath` in the registry, then every library in
`steamapps\libraryfolders.vdf`). The exe is a Windows-subsystem program:
from cmd, `start /b /wait simrail-cabview serve` keeps the console waiting;
from PowerShell, pipe it (`| Out-Host`). With arguments it writes to the
console it was started from. In a checkout, `cargo run -- serve ...` in
`native/cabview-app` uses the DLL and injector from
`native/runtime-proxy/target/release` when none sit next to the exe.

## Build locally

```powershell
cd native/runtime-proxy; cargo build --release; cd ../..
cd native/cabview-app; cargo test; cargo clippy --all-targets; cargo build --release; cd ../..
node release/build.mjs     # dist/simrail-cabview-<version>-windows-x64.zip
native\cabview-app\target\release\simrail-cabview.exe serve --no-attach --hook 127.0.0.1:8777 | Out-Host   # with tools/fake_hook.mjs
native\cabview-app\target\release\simrail-cabview.exe install --game <a copy or fake SimRail folder> | Out-Host
```

`CABVIEW_DIST=<folder>` builds there instead (emptied first: never point it
at a folder in use). `dist/` is gitignored. `release/build.mjs` only zips:
it needs Node 26 (`zipFiles`), as CI uses. The exes are unsigned, so
SmartScreen warns on first run ([Code signing](#code-signing)).

Build times of `native/cabview-app` on the dev PC (2026-12-16, Rust 1.100,
`cargo` wall time):

| Build | Before (window only, 0.2.0) | After (window + server + relay) |
|---|---|---|
| `cargo build --release`, clean | 111 s | 98 s |
| `cargo build --release`, after touching `main.rs` | 47 s | 55 s (fat LTO, one codegen unit: the whole link again) |
| `cargo test --no-run`, clean | 35 s | 34 s |
| `cargo test --no-run`, after touching `main.rs` | 3 s | 3 s |
| `simrail-cabview.exe` | 5.45 MB | 5.95 MB (and no 100 MB CLI exe beside it) |

Measured once each, other builds sometimes running alongside: read them as
rough. A release build is slow to iterate on; `cargo run` / `cargo test`
(the dev profile) is the loop.

The dev profile skips debug info for dependencies (`[profile.dev.package."*"]`)
and keeps line tables for the crate. CI caches `~/.cargo` and both crates'
`target/` with `Swatinem/rust-cache`.

## Releasing

[release-please](https://github.com/googleapis/release-please-action)
(`.github/workflows/release.yml`) runs on every push to `main`. It keeps a
release PR open that bumps `package.json`, `package-lock.json` and
`CHANGELOG.md` from the conventional commits since the last release; merging
it tags `v<version>`, creates the GitHub release, and the `build` job then
builds on `windows-latest` and uploads the zip to it.
`.github/workflows/ci.yml` runs on every push and pull request: `npm
test`, the proxy build, the app's `cargo test` and `cargo clippy -D
warnings`, its release build, and the zip. Both workflows cache Cargo with
`Swatinem/rust-cache`.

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
three files (`simrail-cabview.exe`, `simrail-hook.exe`, `simrail_hook.dll`).

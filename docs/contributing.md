# Working on simrail-cabview

Running from a checkout, and how changes get in. Details live in the docs
linked below; [AGENTS.md](../AGENTS.md) indexes them all.

## Setup

Windows, a SimRail install, Node.js 26 (what CI uses), and Rust (current
stable) with the MSVC toolchain for the hook and the app. [mise](https://mise.jdx.dev/) runs the short tasks
(`mise tasks` lists them; [tools.md](tools.md#mise-tasks)).

```powershell
npm install
npm test                 # unit tests (node --test)
```

Screen modules are read from the game: `SIMRAIL_SCREENS`, or `--screens`
(default
`E:\SteamLibrary\steamapps\common\SimRail\SimRail_Data\StreamingAssets\screens`).
The game install is read-only to the code here, apart from the explicit
install/swap commands below.

## Following the running game (the hook)

```powershell
mise run hook:build      # native/runtime-proxy: the hook DLL, simrail-hook.exe, the harness
mise run hook:test       # offline harness with the game's runtime copied out; no game needed
cd native/cabview-app
cargo test               # relay, server (end to end against a fake hook), window
cargo run                # the app window: serve, relay, inject into SimRail
cargo run -- serve --no-attach | Out-Host   # the same without the window or injecting
```

The app (`native/cabview-app`, [release.md](release.md#the-app)) is the
server with the hook relay; in a checkout it uses the DLL and injector from
`native/runtime-proxy/target/release`. To follow a hook that is already in
the game: `mise run serve --hook` (= `cargo run -- serve --no-attach`); add
`--lan` for a tablet on a trusted network. Without the game:
`tools/fake_hook.mjs` and `serve --hook 127.0.0.1:<its port>`
([browser-view.md](browser-view.md#from-the-proxy-dll-the-apps-relay)). How
the hook works, its stream and commands: [bus-hook.md](bus-hook.md).

## Offline: captures

A capture is recorded bus traffic in `captures\<session>` (main checkout
only, gitignored). Replay one in the browser:

```powershell
mise run serve --capture <session>   # or node server/main.mjs --capture captures\<session>
# open http://127.0.0.1:8080/web/picker.html?from=40000
```

Node tools render, decode and replay captures ([tools.md](tools.md),
[status.md](status.md#developer-commands)); the ETCS sandbox runs EVC and DMI
with no game ([protocol-etcs.md](protocol-etcs.md)).

## Older route: memtap and instrumented modules

Before the hook, the game was followed by swapping instrumented screen modules
into the install and reading their rings with memtap (`mise run live`,
`node server/main.mjs --live captures`). It still records captures. It changes
game files for a while, so follow [capture.md](capture.md) (safety rules,
restore).

## Commits and releases

- Commit subjects are [conventional commits](https://www.conventionalcommits.org/):
  `feat:` and `fix:` make a release, `feat!:` a major one; `docs:`, `chore:`,
  `ci:`, `refactor:`, `test:` don't. A scope is fine: `fix(server): ...`.
  release-please builds the version and changelog from them
  ([release.md](release.md#releasing)).
- `npm test` passes before a change lands (and `cargo test` and `cargo
  clippy --all-targets` in `native/cabview-app` when the app changes); CI
  also builds the hook, the app and the release zip.
- Code and docs only: game modules, assets and captures stay out of git.

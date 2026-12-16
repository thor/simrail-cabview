# AGENTS.md

Runs SimRail's own cab-screen WebAssembly modules outside the game (Node and
browser), fed with bus traffic captured from the running game.
[README.md](README.md) is the user-facing overview; keep details out of it.
The docs below are the source of truth, and this table is their index: add a
row for each new doc.

## Read before you work

| Task | Read first |
|---|---|
| Working from source (setup, hook build, dev launcher, captures, commit convention) | [docs/contributing.md](docs/contributing.md) |
| What works today (detailed status, developer commands) | [docs/status.md](docs/status.md) |
| Anything touching captures, memtap, instrumented builds or the game install | [docs/capture.md](docs/capture.md) (safety rules, existing captures, memtap on fast rings) |
| ETCS: evc, dmi, RBC, balises, cohost, evc_replay, mirror | [docs/protocol-etcs.md](docs/protocol-etcs.md) |
| Cab screens (`pyscreen`, `io`) | [docs/protocol-pyscreen.md](docs/protocol-pyscreen.md) |
| Host core, module layout, data flow | [docs/architecture.md](docs/architecture.md), then [docs/host-abi.md](docs/host-abi.md) |
| Browser view, server, live relay | [docs/browser-view.md](docs/browser-view.md) |
| Input into the screens or the game | [docs/input.md](docs/input.md) |
| Starting SimRail for a test (launch options, test-track scenario, picking a train) | [docs/game-launch.md](docs/game-launch.md) |
| Tapping all bus traffic / injecting in the game (proxy runtime DLL, display inventory of all 11 modules) | [docs/bus-hook.md](docs/bus-hook.md) |
| Release exe and zip, release-please, CI workflows | [docs/release.md](docs/release.md) |
| Running any CLI (arguments, env vars) | [docs/tools.md](docs/tools.md) |
| Choosing what to do next | [docs/backlog.md](docs/backlog.md) ("Now" first; open work only: a finished item moves to docs/worklog.md) |
| What was already done, and its key results | [docs/worklog.md](docs/worklog.md) |
| Changing what works (feature lands or breaks) | update [docs/status.md](docs/status.md), and the README's status table if a row changes |

## Hard rules

- Commit only code and docs. Game modules, assets and capture data stay out of
  git (`captures/` and `build/` are gitignored).
- Treat the game install as read-only. Capturing is the one exception:
  `tools/swap-module.ps1` replaces game files, and every
  swap ends with `swap-module.ps1 -Module <m> -Restore` (`mise run live`
  restores on exit; `mise run live:restore` after a killed run). Swapping
  while the game runs is fine (a cab loads its modules when it is loaded).
  memtap only reads process memory.
- Git: remote `origin` is the private GitHub repo `thor/simrail-cabview`,
  default branch `main`. Work in a worktree on a branch; when the work is done
  and `npm test` passes (and `cargo test` in `native/cabview-app` if it
  changed), rebase it onto `main`, fast-forward
  (`git merge --ff-only`) and `git push origin main`: linear history, no merge
  commits, no force-push. Then remove the worktree and branch. Commit
  subjects are conventional commits (`feat:`, `fix:`, `docs:`, `chore:`,
  `ci:`...): release-please builds versions and the changelog from them
  (docs/release.md). Captures live
  only in the main checkout (see below).
- Verify capture integrity before reasoning about record order or counts:
  captures from before the memtap fix (2026-12-03 up to `135454`) can hold torn,
  reordered, duplicate and missing records on fast rings. `blockRecords()` and
  the live relay merge prologue and ring by content (`mergeBlock()`,
  `src/tap.mjs`) and deliver in time order, so reordered ring records come
  sorted and ring duplicates are kept. Check first:
  `node tools/check_capture.mjs <session>` (resyncs, reversals, duplicates,
  gaps).
- Back claims with a rerun: run the tool and compare with the numbers the docs
  record (e.g. evc_replay's Level 2 / FS at 801909).

## Captures

- They live only in the main checkout:
  `C:\Users\nitro\Repositories\simrail-cabview\captures\<session>`. From a
  worktree, use that absolute path; a worktree has no `captures\`.
- The session list and contents are in capture.md "Existing captures". A
  folder there may be newer than the docs, or empty (`20261203-135250` is).
- Identify a session's blocks before using one:
  `node tools/read_tap.mjs <session> --summary`, and
  `node tools/decode_text.mjs <session> "^(evc|rbc|DMI|SRV|pyscreen|io)"`
  (open records: channel and tag per socket).

## Names

- **36WEd** = Impuls 2 = serie `SimRail/36WEd`: cab-screen module `36wed`
  (`pyscreen` + `io`) plus the ETCS pair `evc.wasm` + `dmi.wasm`.
- **E186** = `traxx_renderer` (one 2048x2048 sheet for all cab screens).
- Module/socket table: architecture.md; serie keys: protocol-etcs.md
  (`evc_sim`); browser screen regions: `web/screens.mjs`.
- Tags are big-endian 4-char ids (`tagName()` in `src/host/bus.mjs`); a u32
  read little-endian prints reversed (`_MIS` is `SIM_`).

## Entry points

| Goal | Tool |
|---|---|
| Text buses (`evc_sim`, `evc_dmi`) of a capture or `traffic.tsv` | `tools/decode_text.mjs` |
| Binary ETCS (Euroradio on `rbc_<phone>`, balise telegrams) | `tools/decode_rbc.mjs` |
| `pyscreen` fields | `tools/decode_pyscreen.mjs` |
| Replay a captured DMI to PNGs | `src/mirror.mjs` |
| Replay a capture's inputs into a fresh evc | `src/evc_replay.mjs` |
| evc + dmi offline (Level 2 with `DRIVE`, `RBC`, `BALISE`) | `src/cohost.mjs` |
| Render a cab-screen module / capture to PNG | `src/probe.mjs` |
| memtap regression check (no game needed) | `tools/memtap_selftest.ps1` |
| Browser view of a capture or memtap (Node) | `node server/main.mjs --capture <session>` |
| Browser view live from the hook (the relay is Rust) | `simrail-cabview serve` (`cargo run -- serve` in `native/cabview-app`); offline with `tools/fake_hook.mjs` and `serve --hook 127.0.0.1:<port> --no-attach` |
| Live in the game: instrument + swap + relay + memtap, restore at the end | `mise run live` / `live:lan`; `mise run live:restore` |
| Is a capture block trustworthy? | `tools/check_capture.mjs` |
| Proxy runtime DLL: tap all bus traffic + inject (build `native/runtime-proxy`, offline `harness`, install `tools/swap-runtime.ps1`, client `tools/hook_client.mjs`) | [docs/bus-hook.md](docs/bus-hook.md) |
| Same hook without replacing a game file: `simrail-hook.exe inject --wait` (built with `native/runtime-proxy`) | [docs/bus-hook.md](docs/bus-hook.md) "Injected mode" |
| User release: `simrail-cabview.exe` (one Rust exe: window, server + hook relay + inject loop, `serve`/`install`/`uninstall`), zip with `node release/build.mjs` | `native/cabview-app`, [docs/release.md](docs/release.md) |
| Unit tests | `npm test` (`node --test src/ web/ server/`); `cargo test` and `cargo clippy --all-targets` in `native/cabview-app` |
| Short wrappers for the above (test, serve, capture:check, decode, probe, hook:*) | `mise tasks`; `mise run <task> --help` (docs/tools.md "mise tasks") |

Game modules come from `SIMRAIL_SCREENS` (default
`E:\SteamLibrary\steamapps\common\SimRail\SimRail_Data\StreamingAssets\screens`).

## Shell gotchas (PowerShell)

- Env vars set with `$env:X = ...` persist across commands; clear them
  (`Remove-Item Env:X`) between unrelated runs.
- Capture a node tool's full output to a file and read that; piping into
  `Select-Object -First N` stops the process early, so tools that write at
  exit (cohost's `traffic.tsv`) write nothing.
- `node` here runs through a mise wrapper: `Start-Process node` returns the
  wrapper's pid, and `Stop-Process` on it leaves node.exe running, holding
  its ports. Stop test processes by tree (`taskkill /T /F /PID <pid>`) or
  find them by command line (`Get-CimInstance Win32_Process`).

## Related

Sibling repo `simrail-tscx` (controller, MQTT). Input into the running game
goes through SimRail's MQTT external input: docs/input.md. Third-party
projects on the same MQTT interface, linked from the README:
[SimRail-MQTT](https://github.com/ValeriyRadchenko/SimRail-MQTT) (controllers)
and [simrail-streamdeck](https://github.com/sohowaty/simrail-streamdeck)
(Stream Deck plugin).

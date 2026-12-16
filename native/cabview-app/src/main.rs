// simrail-cabview.exe: SimRail's cab screens in a browser (docs/release.md).
// Without arguments the window (window.rs); otherwise the command line:
//
//   simrail-cabview serve [--lan] [--inject] [--port 8080] [--hook host:port] [--no-attach] [--game <folder>]
//                                  the window's server without the window
//   simrail-cabview install [--game <folder>]    the hook as a game file instead of injecting
//   simrail-cabview uninstall [--game <folder>]  the game's original file back
//   simrail-cabview --version
#![windows_subsystem = "windows"]

mod app;
mod discovery;
mod game;
mod hook;
mod http;
mod relay;
mod server;
mod tap;
mod window;

use std::io::Write;
use std::sync::Arc;
use windows_sys::Win32::System::Console::{ATTACH_PARENT_PROCESS, AttachConsole, GetStdHandle, STD_OUTPUT_HANDLE};

const USAGE: &str = "simrail-cabview: SimRail's cab screens in your browser.

  simrail-cabview                 the window (what a double-click starts)
  simrail-cabview serve [--lan] [--inject] [--port 8080] [--no-attach] [--hook host:port]
                                  the same without the window, until Ctrl+C: serve, and hook into
                                  SimRail whenever it runs; --lan lets a tablet on your network
                                  connect; --inject: taps on the ETCS screen (DMI) in the browser act
                                  in the game (experimental); --no-attach: don't inject the hook;
                                  --hook: follow the hook at this address
  simrail-cabview install         alternative: install the hook into SimRail as a file
                                  (SimRail must be closed)
  simrail-cabview uninstall       remove that file again (puts the game's original back)
  simrail-cabview --version

  --game <folder>                 the SimRail folder, if it isn't found in your Steam libraries";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() {
        if let Err(e) = window::run() {
            eprintln!("{e}");
        }
        return;
    }
    // A windows-subsystem exe has no console: print to the one it was started from, unless redirected.
    unsafe {
        if GetStdHandle(STD_OUTPUT_HANDLE).is_null() {
            AttachConsole(ATTACH_PARENT_PROCESS);
        }
    }
    if let Err(e) = cli(&args) {
        eprintln!("Error: {e}");
        std::process::exit(1);
    }
}

fn cli(args: &[String]) -> Result<(), String> {
    let mut o = app::Options::default();
    let mut rest = args[1..].iter();
    while let Some(a) = rest.next() {
        let mut value = || rest.next().cloned().ok_or(format!("{a} needs a value"));
        match a.as_str() {
            "--lan" => o.lan = true,
            "--inject" => o.inject = true,
            "--no-attach" => o.attach = false,
            "--port" => o.port = value()?.parse().map_err(|_| "--port needs a number")?,
            "--hook" => {
                let at = value()?;
                // A host alone: the DLL's default port (as the Node relay did).
                o.hook = Some(if at.contains(':') { at } else { format!("{at}:{}", discovery::preferred_port()) });
            }
            "--game" => o.game = Some(value()?),
            _ => return Err(format!("unknown argument {a}\n\n{USAGE}")),
        }
    }
    match args[0].as_str() {
        "serve" => {
            // Not println!: a closed pipe must not panic the relay's thread.
            let log: hook::Log = Arc::new(|line| drop(writeln!(std::io::stdout(), "{line}")));
            let _running = app::start(&o, log)?;
            println!("Press Ctrl+C to stop.");
            loop {
                std::thread::park();
            }
        }
        "install" => {
            let game = game::locate(o.game.as_deref())?;
            game::install(&game, &app::bin("simrail_hook.dll", "libsimrailwasmruntime.dll"), game::game_running())?;
            println!("Hook installed in {}. Start (or restart) SimRail to load it.", game::plugins_dir(&game).display());
        }
        "uninstall" => {
            let game = game::locate(o.game.as_deref())?;
            let done = game::uninstall(&game, game::game_running())?;
            println!(
                "{}",
                if done {
                    format!("Original restored in {}.", game::plugins_dir(&game).display())
                } else {
                    "The hook was not installed; nothing to do.".into()
                }
            );
        }
        "--version" | "-v" => println!("{}", env!("CABVIEW_VERSION")),
        "help" | "--help" | "-h" => println!("{USAGE}"),
        _ => return Err(USAGE.into()),
    }
    Ok(())
}

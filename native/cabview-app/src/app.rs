// What the window's Start and the headless `serve` run: find SimRail, serve,
// follow the hook, and inject it into every SimRail run (unless it is
// installed as a game file). Dropping `Running` stops all of it.
use crate::game::{self, Attach, InjectLoop};
use crate::hook::{Hook, Log, epoch_ms};
use crate::relay::Relay;
use crate::server::{self, Server};
use std::net::UdpSocket;
use std::path::PathBuf;
use std::sync::Arc;

pub struct Options {
    pub port: u16,
    pub lan: bool,
    pub inject: bool,
    pub hook: Option<String>, // host:port; None: the one the DLL published
    pub attach: bool,         // run the inject loop
    pub game: Option<String>,
}

impl Default for Options {
    fn default() -> Self {
        Options { port: 8080, lan: false, inject: false, hook: None, attach: true, game: None }
    }
}

pub struct Running {
    pub server: Server,
    pub urls: Vec<String>, // this PC's, then the LAN's
    pub installed: bool,   // the hook is installed as a game file
    inject: Option<InjectLoop>,
}

impl Running {
    // What the window shows for SimRail.
    pub fn game_state(&self) -> &'static str {
        if self.server.hook.lock().relay.connected {
            "hooked: the screens follow the game"
        } else if self.installed {
            "the hook is installed as a game file"
        } else if self.inject.as_ref().is_some_and(|i| *i.state.lock().unwrap() == Attach::Injected) {
            "SimRail found, hook attached; waiting for its stream"
        } else {
            "waiting for SimRail"
        }
    }
}

// simrail-hook.exe and the DLL: next to this exe; in a checkout (cargo run), the runtime-proxy build.
pub fn bin(released: &str, built: &str) -> PathBuf {
    let here = std::env::current_exe().unwrap().with_file_name(released);
    if here.exists() {
        return here;
    }
    PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../runtime-proxy/target/release")).join(built)
}

// shortcut: the address of the default route only, not every adapter's; list them (GetAdaptersAddresses) if a tablet sits on another one.
fn lan_ip() -> Option<String> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("192.0.2.1:9").ok()?; // nothing is sent
    Some(s.local_addr().ok()?.ip().to_string())
}

pub fn start(o: &Options, log: Log) -> Result<Running, String> {
    log(&format!("simrail-cabview {}", env!("CABVIEW_VERSION")));
    // SIMRAIL_SCREENS gives the modules without an install (with --no-attach: an offline relay test).
    let screens = std::env::var_os("SIMRAIL_SCREENS").map(PathBuf::from);
    let game = match game::locate(o.game.as_deref()) {
        Ok(g) => Some(g),
        Err(_) if !o.attach && screens.is_some() => None,
        Err(e) => return Err(e),
    };
    let screens = screens.or_else(|| game.as_deref().map(game::screens_dir)).unwrap_or_default();
    let hook = Hook::new(Relay::default(), log.clone(), Arc::new(epoch_ms));
    let cfg = server::Config { port: o.port, lan: o.lan, inject: o.inject, screens };
    let server = server::start(cfg, hook, log.clone()).map_err(|e| format!("could not start the server: {e}"))?;
    server.hook.connect(o.hook.clone());
    let mut urls = vec![format!("http://127.0.0.1:{}/", server.port)];
    log(&format!("On this PC: {}", urls[0]));
    if o.lan {
        urls.extend(lan_ip().map(|ip| format!("http://{ip}:{}/", server.port)));
        urls[1..].iter().for_each(|u| log(&format!("On a tablet (same network): {u}")));
    }
    if o.inject {
        log("Inject: taps on the ETCS and Impuls 2 screens in the browser go to the game.");
    }
    let installed = game.as_deref().is_some_and(game::proxy_installed);
    let mut inject = None;
    if installed {
        log("The hook is installed in SimRail as a file (\"simrail-cabview uninstall\" removes it).");
    } else if o.attach {
        log(if game::game_running() {
            "SimRail is already running: the hook attaches now. Load (or reload) the cab afterwards."
        } else {
            "Start SimRail now; the hook attaches when it starts."
        });
        match InjectLoop::start(bin("simrail-hook.exe", "simrail-hook.exe"), log.clone()) {
            Ok(l) => inject = Some(l),
            Err(e) => log(&format!("hook: {e}")),
        }
    }
    Ok(Running { server, urls, installed, inject })
}

// Where SimRail lives, and the two ways the hook (native/runtime-proxy) gets in:
// - injected (default): simrail-hook.exe loads simrail_hook.dll into every
//   SimRail.exe run; no game file changes (`inject_loop`);
// - installed: the DLL swapped into Plugins/ as libsimrailwasmruntime.dll, the
//   same steps as tools/swap-runtime.ps1: the original is kept as
//   libsimrailwasmruntime_orig.dll and put back on uninstall.
use crate::discovery::processes;
use crate::hook::Log;
use std::io::{BufRead, BufReader, Read};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use windows_sys::Win32::System::Console::GetConsoleWindow;
use windows_sys::Win32::System::Registry::*;
use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

const DLL: &str = "libsimrailwasmruntime.dll";
const ORIG: &str = "libsimrailwasmruntime_orig.dll";

pub fn plugins_dir(game: &Path) -> PathBuf {
    game.join("SimRail_Data").join("Plugins")
}

pub fn screens_dir(game: &Path) -> PathBuf {
    game.join("SimRail_Data").join("StreamingAssets").join("screens")
}

pub fn is_game_dir(game: &Path) -> bool {
    plugins_dir(game).join(DLL).exists()
}

// Every library "path" in Steam's libraryfolders.vdf (backslashes are escaped there).
pub fn library_paths(vdf: &str) -> Vec<String> {
    vdf.split("\"path\"").skip(1).filter_map(|rest| rest.trim_start().strip_prefix('"')?.split('"').next()).map(|p| p.replace("\\\\", "\\")).collect()
}

fn reg_string(root: HKEY, key: &str, value: &str) -> Option<String> {
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (key, value) = (wide(key), wide(value));
    let mut buf = vec![0u16; 1024];
    let mut size = (buf.len() * 2) as u32;
    let r = unsafe { RegGetValueW(root, key.as_ptr(), value.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut size) };
    (r == 0).then(|| String::from_utf16_lossy(&buf[..(size as usize / 2).saturating_sub(1)]))
}

// <library>\steamapps\common\SimRail in any Steam library.
pub fn find_game() -> Option<PathBuf> {
    let root = reg_string(HKEY_CURRENT_USER, r"Software\Valve\Steam", "SteamPath")
        .or_else(|| reg_string(HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath"))?;
    let vdf = std::fs::read_to_string(Path::new(&root).join("steamapps").join("libraryfolders.vdf")).unwrap_or_default();
    std::iter::once(root).chain(library_paths(&vdf)).map(|l| Path::new(&l).join("steamapps").join("common").join("SimRail")).find(|g| is_game_dir(g))
}

// --game, else SIMRAIL_DIR, else the Steam libraries.
pub fn locate(given: Option<&str>) -> Result<PathBuf, String> {
    let given = given.map(String::from).or_else(|| std::env::var("SIMRAIL_DIR").ok());
    let game = given.map(PathBuf::from).or_else(find_game);
    match game {
        Some(g) if is_game_dir(&g) => Ok(g),
        g => Err(format!(
            "Not a SimRail folder: {}. Pass it with --game \"<folder>\" (in the window: \"game\" in %APPDATA%\\simrail-cabview\\settings.json).",
            g.map_or("(none found in the Steam libraries)".into(), |g| g.display().to_string())
        )),
    }
}

pub fn game_running() -> bool {
    processes().is_some_and(|p| p.values().any(|n| n.eq_ignore_ascii_case("SimRail.exe")))
}

// Only the proxy contains the name of the file it forwards to.
fn is_proxy(file: &Path) -> bool {
    std::fs::read(file).is_ok_and(|b| b.windows(9).any(|w| w == b"_orig.dll"))
}

// Any build of the hook is installed as a file (then injecting would hook twice).
pub fn proxy_installed(game: &Path) -> bool {
    is_proxy(&plugins_dir(game).join(DLL))
}

fn refuse_while_running(running: bool) -> Result<(), String> {
    // The game holds the DLL open (and has loaded it), so never swap under it.
    if running { Err("SimRail is running. Close it first, then try again.".into()) } else { Ok(()) }
}

fn friendly(e: std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::PermissionDenied {
        format!("{e}\nWindows refused the change. Run it as administrator (right-click > Run as administrator).")
    } else {
        e.to_string()
    }
}

pub fn install(game: &Path, proxy: &Path, running: bool) -> Result<(), String> {
    refuse_while_running(running)?;
    if !proxy.exists() {
        return Err(format!("{} is missing. Keep it next to simrail-cabview.exe (it is in the release zip).", proxy.display()));
    }
    let (target, backup) = (plugins_dir(game).join(DLL), plugins_dir(game).join(ORIG));
    if !target.exists() {
        return Err(format!("No {DLL} in {}. Is this the SimRail folder?", plugins_dir(game).display()));
    }
    // After a game update the file is a new original: it replaces any old backup.
    let moved = !is_proxy(&target);
    if moved {
        std::fs::rename(&target, &backup).map_err(friendly)?;
    }
    std::fs::copy(proxy, &target).map(|_| ()).map_err(|e| {
        if moved {
            let _ = std::fs::rename(&backup, &target);
        }
        friendly(e)
    })
}

// false if the original was already in place.
pub fn uninstall(game: &Path, running: bool) -> Result<bool, String> {
    refuse_while_running(running)?;
    let (target, backup) = (plugins_dir(game).join(DLL), plugins_dir(game).join(ORIG));
    if !target.exists() {
        return Err(format!("No {DLL} in {}. Is this the SimRail folder?", plugins_dir(game).display()));
    }
    if !is_proxy(&target) {
        return Ok(false);
    }
    if !backup.exists() {
        return Err(format!("The original {ORIG} is missing. Use Steam's \"Verify integrity of game files\" on SimRail to restore it."));
    }
    std::fs::rename(backup, target).map_err(friendly)?;
    Ok(true)
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Attach {
    Waiting,  // for SimRail
    Injected, // the hook is in this SimRail run
}

// Injecting into every SimRail.exe run: wait for the game, inject (as early as
// possible, before a cab loads), wait until it exits, repeat. An injector
// error is logged and retried after a pause. Dropping it stops the loop and
// the injector.
pub struct InjectLoop {
    stop: Arc<AtomicBool>,
    child: Arc<Mutex<Option<Child>>>,
    pub state: Arc<Mutex<Attach>>,
}

impl InjectLoop {
    pub fn start(injector: PathBuf, log: Log) -> Result<Self, String> {
        if !injector.exists() {
            return Err(format!("{} is missing. Keep it next to simrail-cabview.exe (it is in the release zip).", injector.display()));
        }
        let me = InjectLoop { stop: Default::default(), child: Default::default(), state: Arc::new(Mutex::new(Attach::Waiting)) };
        let (stop, child, state) = (me.stop.clone(), me.child.clone(), me.state.clone());
        let stop2 = stop.clone();
        let pause = move |d: Duration| {
            let until = Instant::now() + d;
            while !stop.load(Ordering::Relaxed) && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(100));
            }
            !stop.load(Ordering::Relaxed)
        };
        std::thread::spawn(move || {
            while pause(Duration::ZERO) {
                let ok = run_injector(&injector, &child, &stop2, &log);
                if !ok {
                    pause(Duration::from_secs(10));
                    continue;
                }
                *state.lock().unwrap() = Attach::Injected;
                while game_running() && pause(Duration::from_secs(5)) {}
                *state.lock().unwrap() = Attach::Waiting;
                log("hook: SimRail closed; waiting for it to start again.");
            }
        });
        Ok(me)
    }
}

// `simrail-hook.exe inject --wait`, its output logged; true if it succeeded.
fn run_injector(injector: &Path, slot: &Mutex<Option<Child>>, stop: &AtomicBool, log: &Log) -> bool {
    let spawned = Command::new(injector)
        .args(["inject", "--wait"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // In a console (headless serve) it shares it, so Ctrl+C ends it too; else no console window.
        .creation_flags(if unsafe { GetConsoleWindow() }.is_null() { CREATE_NO_WINDOW } else { 0 })
        .spawn();
    let mut child = match spawned {
        Ok(c) => c,
        Err(e) => {
            log(&format!("hook: {e}"));
            return false;
        }
    };
    let pipes: [Box<dyn Read + Send>; 2] = [Box::new(child.stdout.take().unwrap()), Box::new(child.stderr.take().unwrap())];
    let readers: Vec<_> = pipes
        .into_iter()
        .map(|p| {
            let log = log.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(p).lines().map_while(Result::ok).filter(|l| !l.trim().is_empty()) {
                    log(&format!("hook: {}", line.trim_end().trim_start_matches("simrail-hook: ")));
                }
            })
        })
        .collect();
    *slot.lock().unwrap() = Some(child);
    // Polled, so that Drop can kill it meanwhile; a stop that came before it was stored kills it here.
    let code = loop {
        let mut slot = slot.lock().unwrap();
        let Some(c) = slot.as_mut() else { break None };
        if stop.load(Ordering::Relaxed) {
            let _ = c.kill();
        }
        if let Ok(Some(status)) = c.try_wait() {
            *slot = None;
            break status.code();
        }
        drop(slot);
        std::thread::sleep(Duration::from_millis(200));
    };
    readers.into_iter().for_each(|r| drop(r.join()));
    code == Some(0)
}

impl Drop for InjectLoop {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        // shortcut: a killed app (not closed) leaves a waiting injector behind; a job object would end it too.
        if let Some(mut c) = self.child.lock().unwrap().take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn library_paths_reads_every_library() {
        let vdf = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"C:\\\\Program Files (x86)\\\\Steam\"\n\t}\n\t\"1\"\n\t{\n\t\t\"path\"\t\t\"E:\\\\SteamLibrary\"\n\t}\n}";
        assert_eq!(library_paths(vdf), [r"C:\Program Files (x86)\Steam", r"E:\SteamLibrary"]);
    }

    #[test]
    fn install_keeps_the_original_uninstall_puts_it_back() {
        let dir = std::env::temp_dir().join(format!("cabview-hook-{}", std::process::id()));
        let game = dir.join("SimRail");
        let plugins = plugins_dir(&game);
        std::fs::create_dir_all(&plugins).unwrap();
        let (dll, orig, proxy) = (plugins.join(DLL), plugins.join(ORIG), dir.join("proxy.dll"));
        std::fs::write(&dll, "original").unwrap();
        std::fs::write(&proxy, "proxy -> libsimrailwasmruntime_orig.dll").unwrap();
        let read = |p: &Path| std::fs::read_to_string(p).unwrap();

        assert!(install(&game, &proxy, true).unwrap_err().contains("running"));
        assert!(install(&game, &dir.join("missing.dll"), false).unwrap_err().contains("missing"));
        assert_eq!(read(&dll), "original");

        assert!(!proxy_installed(&game));
        install(&game, &proxy, false).unwrap();
        assert!(proxy_installed(&game)); // then the app doesn't inject
        assert_eq!(read(&orig), "original");
        install(&game, &proxy, false).unwrap(); // again: the backup stays the original
        assert_eq!(read(&orig), "original");

        assert_eq!(uninstall(&game, false), Ok(true));
        assert_eq!(read(&dll), "original");
        assert!(!orig.exists());
        assert_eq!(uninstall(&game, false), Ok(false));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn inject_loop_refuses_a_missing_injector() {
        let log: Log = Arc::new(|_| {});
        assert!(InjectLoop::start(std::env::temp_dir().join("no-such-simrail-hook.exe"), log).err().unwrap().contains("missing"));
    }
}

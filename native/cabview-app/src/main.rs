// simrail-cabview.exe: the window users start (docs/release.md "The app").
// It runs simrail-cabview-cli.exe (the Node server and hook injector,
// release/cli.mjs) as `start --no-open`, shows its output as a log, reads
// the status from it, and keeps the two settings in
// %APPDATA%\simrail-cabview\settings.json. The server and its children run in
// a job object: stopping, restarting or closing the window ends them all.
//
// CABVIEW_SERVER_ARGS (dev/tests): extra arguments for `start`, e.g.
// "--port 18090 --capture <session> --no-attach"; the window also opens
// without taking the focus then.
#![windows_subsystem = "windows"]

use eframe::egui;
use std::io::{BufRead, BufReader, Read};
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use windows_sys::Win32::Foundation::{CloseHandle, ERROR_ALREADY_EXISTS, GetLastError, HANDLE};
use windows_sys::Win32::System::JobObjects::*;
use windows_sys::Win32::System::Threading::{CREATE_NO_WINDOW, CreateMutexW};
use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowW, SW_RESTORE, SetForegroundWindow, ShowWindow};

const TITLE: &str = "simrail-cabview";
const MAX_LINES: usize = 3000;
const WAITING: &str = "waiting for SimRail";

#[derive(Default, serde::Serialize, serde::Deserialize)]
#[serde(default)]
struct Settings {
    inject: bool,
    lan: bool,
    // Not in the window: only for an install the Steam lookup misses.
    #[serde(skip_serializing_if = "Option::is_none")]
    game: Option<String>,
}

fn settings_path() -> PathBuf {
    PathBuf::from(std::env::var_os("APPDATA").unwrap_or_default()).join("simrail-cabview").join("settings.json")
}

impl Settings {
    fn load() -> Self {
        std::fs::read(settings_path()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }
    fn save(&self) -> std::io::Result<()> {
        let path = settings_path();
        std::fs::create_dir_all(path.parent().unwrap())?;
        std::fs::write(path, serde_json::to_string_pretty(self).unwrap())
    }
}

// What the server's output says; fed one line at a time by the reader threads.
#[derive(Default)]
struct Status {
    log: String,
    lines: usize,
    run: u32, // which start the server's lines belong to
    running: bool,
    url: Option<String>,
    lan_urls: Vec<String>,
    game: &'static str,
}

impl Status {
    fn push(&mut self, line: &str) {
        if let Some(u) = line.strip_prefix("On this PC: ") {
            self.url = Some(u.trim().into());
        } else if let Some(u) = line.strip_prefix("On a tablet (same network): ") {
            self.lan_urls.push(u.trim().into());
        } else if line.starts_with("hook: connected to") {
            self.game = "hooked: the screens follow the game";
        } else if line.starts_with("hook: injected") || line.starts_with("hook: already loaded") {
            self.game = "SimRail found, hook attached; waiting for its stream";
        } else if line.starts_with("hook: connection closed") || line.starts_with("hook: SimRail closed") {
            self.game = WAITING;
        } else if line.starts_with("The hook is installed in SimRail as a file") {
            self.game = "the hook is installed as a game file";
        }
        self.log.push_str(line);
        self.log.push('\n');
        self.lines += 1;
        if self.lines > MAX_LINES {
            let keep = MAX_LINES / 2;
            let cut = self.log.match_indices('\n').nth(self.lines - keep - 1).map_or(0, |(i, _)| i + 1);
            self.log.drain(..cut);
            self.lines = keep;
        }
    }
}

// The running server: its job object. Dropping it ends the server and every
// process it started (the injector included).
struct Server(HANDLE);

impl Drop for Server {
    fn drop(&mut self) {
        unsafe {
            TerminateJobObject(self.0, 1);
            CloseHandle(self.0);
        }
    }
}

fn cli() -> Command {
    let dir = std::env::current_exe().unwrap().parent().unwrap().to_path_buf();
    let exe = dir.join("simrail-cabview-cli.exe");
    if exe.exists() {
        return Command::new(exe);
    }
    // In a checkout (cargo run): the same CLI from source.
    let mut c = Command::new("node");
    c.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/../../release/cli.mjs"));
    c
}

fn start(status: &Arc<Mutex<Status>>, settings: &Settings, ctx: &egui::Context) -> Result<Server, String> {
    let mut cmd = cli();
    cmd.args(["start", "--no-open"]);
    if settings.inject {
        cmd.arg("--inject");
    }
    if settings.lan {
        cmd.arg("--lan");
    }
    if let Some(g) = &settings.game {
        cmd.args(["--game", g]);
    }
    if let Ok(extra) = std::env::var("CABVIEW_SERVER_ARGS") {
        cmd.args(extra.split_whitespace());
    }
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).creation_flags(CREATE_NO_WINDOW);

    let job = unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, (&raw const info).cast(), size_of_val(&info) as u32);
        Server(job)
    };
    let mut child = cmd.spawn().map_err(|e| format!("could not start the server: {e}"))?;
    // shortcut: assigned right after spawn, not suspended; Node starts no child in that time.
    unsafe { AssignProcessToJobObject(job.0, child.as_raw_handle() as HANDLE) };

    let run = {
        let mut s = status.lock().unwrap();
        s.run += 1;
        s.running = true;
        s.url = None;
        s.lan_urls.clear();
        s.game = WAITING;
        s.run
    };
    let pipes: [Box<dyn Read + Send>; 2] = [Box::new(child.stdout.take().unwrap()), Box::new(child.stderr.take().unwrap())];
    for pipe in pipes {
        let (status, ctx) = (status.clone(), ctx.clone());
        std::thread::spawn(move || {
            let (mut r, mut buf) = (BufReader::new(pipe), Vec::new());
            while r.read_until(b'\n', &mut buf).unwrap_or(0) > 0 {
                let line = String::from_utf8_lossy(&buf);
                status.lock().unwrap().push(line.trim_end());
                buf.clear();
                ctx.request_repaint();
            }
        });
    }
    let (status, ctx) = (status.clone(), ctx.clone());
    std::thread::spawn(move || {
        let code = child.wait().ok().and_then(|c| c.code());
        let mut s = status.lock().unwrap();
        if s.run == run {
            s.running = false;
            s.push(&format!("-- server stopped (exit code {})", code.map_or("?".into(), |c| c.to_string())));
        }
        ctx.request_repaint();
    });
    Ok(job)
}

struct App {
    settings: Settings,
    status: Arc<Mutex<Status>>,
    server: Option<Server>,
}

impl App {
    fn start(&mut self, ctx: &egui::Context) {
        let mut s = self.status.lock().unwrap();
        if s.running {
            s.push("-- restarting the server");
        }
        drop(s);
        self.server = None;
        match start(&self.status, &self.settings, ctx) {
            Ok(s) => self.server = Some(s),
            Err(e) => self.status.lock().unwrap().push(&e),
        }
    }
    fn stop(&mut self) {
        let mut s = self.status.lock().unwrap();
        s.run += 1; // the old server's exit is not news
        s.running = false;
        s.push("-- server stopped");
        drop(s);
        self.server = None;
    }
}

impl eframe::App for App {
    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let ctx = &ui.ctx().clone();
        let (mut toggle, mut changed) = (false, false);
        egui::CentralPanel::default().show(ui, |ui| {
            let s = self.status.lock().unwrap();
            ui.horizontal(|ui| {
                toggle = ui.button(if s.running { "Stop" } else { "Start" }).clicked();
                ui.label(match (s.running, &s.url) {
                    (false, _) => "Server stopped",
                    (true, None) => "Server starting…",
                    (true, Some(_)) => "Server running",
                });
            });
            ui.add_space(4.0);
            egui::Grid::new("status").num_columns(2).spacing([12.0, 6.0]).show(ui, |ui| {
                if let (true, Some(url)) = (s.running, &s.url) {
                    ui.label("On this PC");
                    ui.horizontal(|ui| {
                        ui.hyperlink(url);
                        if ui.button("Open in browser").clicked() {
                            ctx.open_url(egui::OpenUrl::new_tab(url));
                        }
                    });
                    ui.end_row();
                    for u in &s.lan_urls {
                        ui.label("On a tablet");
                        ui.hyperlink(u);
                        ui.end_row();
                    }
                }
                if s.running {
                    ui.label("SimRail");
                    ui.label(s.game);
                    ui.end_row();
                }
            });
            ui.separator();
            changed |= ui.checkbox(&mut self.settings.lan, "LAN: serve to tablets on this network (no password: trusted networks only)").changed();
            changed |= ui.checkbox(&mut self.settings.inject, "Inject: taps on the browser's ETCS and Impuls 2 screens act in the game (experimental)").changed();
            ui.separator();
            ui.horizontal(|ui| {
                ui.strong("Log");
                if ui.small_button("Copy all").clicked() {
                    ctx.copy_text(s.log.clone());
                }
            });
            egui::ScrollArea::vertical().stick_to_bottom(true).auto_shrink(false).show(ui, |ui| {
                // Read-only (a &str), but selectable and copyable.
                ui.add(egui::TextEdit::multiline(&mut s.log.as_str()).font(egui::TextStyle::Monospace).desired_width(f32::INFINITY));
            });
        });
        let running = self.status.lock().unwrap().running;
        if changed {
            if let Err(e) = self.settings.save() {
                self.status.lock().unwrap().push(&format!("could not save {}: {e}", settings_path().display()));
            }
            if running {
                self.start(ctx);
            }
        }
        if toggle {
            if running { self.stop() } else { self.start(ctx) }
        }
    }

    fn on_exit(&mut self, _gl: Option<&eframe::glow::Context>) {
        self.server = None;
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

fn main() -> eframe::Result {
    // One window: a second start brings the first one forward.
    unsafe {
        CreateMutexW(std::ptr::null(), 0, wide("Local\\simrail-cabview-app").as_ptr());
        if GetLastError() == ERROR_ALREADY_EXISTS {
            let w = FindWindowW(std::ptr::null(), wide(TITLE).as_ptr());
            if !w.is_null() {
                ShowWindow(w, SW_RESTORE);
                SetForegroundWindow(w);
            }
            return Ok(());
        }
    }
    let quiet = std::env::var_os("CABVIEW_SERVER_ARGS").is_some();
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default().with_title(TITLE).with_inner_size([680.0, 460.0]).with_min_inner_size([420.0, 300.0]).with_active(!quiet),
        ..Default::default()
    };
    eframe::run_native(
        TITLE,
        options,
        Box::new(|cc| {
            let mut app = App { settings: Settings::load(), status: Default::default(), server: None };
            app.start(&cc.egui_ctx);
            Ok(Box::new(app))
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_from_server_lines() {
        let mut s = Status { game: WAITING, ..Default::default() };
        s.push("On this PC: http://127.0.0.1:8081/");
        s.push("On a tablet (same network): http://192.168.1.5:8081/");
        assert_eq!(s.url.as_deref(), Some("http://127.0.0.1:8081/"));
        assert_eq!(s.lan_urls, ["http://192.168.1.5:8081/"]);
        s.push("hook: injected C:\\x\\simrail_hook.dll into 1234");
        s.push("hook: connected to 127.0.0.1:8765");
        assert_eq!(s.game, "hooked: the screens follow the game");
        s.push("hook: connection closed; waiting for the game");
        assert_eq!(s.game, WAITING);
    }

    #[test]
    fn log_keeps_the_last_lines() {
        let mut s = Status::default();
        for i in 0..=MAX_LINES {
            s.push(&i.to_string());
        }
        assert_eq!(s.lines, MAX_LINES / 2);
        assert_eq!(s.log.lines().count(), MAX_LINES / 2);
        assert!(s.log.ends_with(&format!("\n{MAX_LINES}\n")));
    }
}

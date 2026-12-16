// The window users start (docs/release.md "The app window"): Start/Stop, the
// addresses, SimRail's state, two settings kept in
// %APPDATA%\simrail-cabview\settings.json, and the log. The server runs in
// this process (app::start); the window reads its state directly.
use crate::app::{self, Options, Running};
use crate::hook::Log;
use eframe::egui;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use windows_sys::Win32::Foundation::{ERROR_ALREADY_EXISTS, GetLastError};
use windows_sys::Win32::System::Threading::CreateMutexW;
use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowW, SW_RESTORE, SetForegroundWindow, ShowWindow};

const TITLE: &str = "simrail-cabview";
const MAX_LINES: usize = 3000;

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

// The log: the last MAX_LINES / 2 to MAX_LINES lines.
#[derive(Default)]
struct LogBuf {
    text: String,
    lines: usize,
}

impl LogBuf {
    fn push(&mut self, line: &str) {
        self.text.push_str(line);
        self.text.push('\n');
        self.lines += 1;
        if self.lines > MAX_LINES {
            let keep = MAX_LINES / 2;
            let cut = self.text.match_indices('\n').nth(self.lines - keep - 1).map_or(0, |(i, _)| i + 1);
            self.text.drain(..cut);
            self.lines = keep;
        }
    }
}

struct App {
    settings: Settings,
    log: Arc<Mutex<LogBuf>>,
    running: Option<Running>,
}

impl App {
    fn logger(&self, ctx: &egui::Context) -> Log {
        let (buf, ctx) = (self.log.clone(), ctx.clone());
        Arc::new(move |line| {
            buf.lock().unwrap().push(line);
            ctx.request_repaint();
        })
    }

    fn start(&mut self, ctx: &egui::Context) {
        let log = self.logger(ctx);
        if self.running.take().is_some() {
            log("-- restarting the server");
        }
        let o = Options { lan: self.settings.lan, inject: self.settings.inject, game: self.settings.game.clone(), ..Default::default() };
        match app::start(&o, log.clone()) {
            Ok(r) => self.running = Some(r),
            Err(e) => log(&format!("Error: {e}")),
        }
    }

    fn stop(&mut self) {
        self.running = None;
        self.log.lock().unwrap().push("-- server stopped");
    }
}

impl eframe::App for App {
    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let ctx = &ui.ctx().clone();
        ctx.request_repaint_after(Duration::from_secs(1)); // SimRail's state changes without a log line too
        let (mut toggle, mut changed) = (false, false);
        egui::CentralPanel::default().show(ui, |ui| {
            let running = self.running.as_ref();
            ui.horizontal(|ui| {
                toggle = ui.button(if running.is_some() { "Stop" } else { "Start" }).clicked();
                ui.label(if running.is_some() { "Server running" } else { "Server stopped" });
            });
            ui.add_space(4.0);
            if let Some(r) = running {
                egui::Grid::new("status").num_columns(2).spacing([12.0, 6.0]).show(ui, |ui| {
                    ui.label("On this PC");
                    ui.horizontal(|ui| {
                        ui.hyperlink(&r.urls[0]);
                        if ui.button("Open in browser").clicked() {
                            ctx.open_url(egui::OpenUrl::new_tab(&r.urls[0]));
                        }
                    });
                    ui.end_row();
                    for u in &r.urls[1..] {
                        ui.label("On a tablet");
                        ui.hyperlink(u);
                        ui.end_row();
                    }
                    ui.label("SimRail");
                    ui.label(r.game_state());
                    ui.end_row();
                });
            }
            ui.separator();
            changed |= ui.checkbox(&mut self.settings.lan, "LAN: serve to tablets on this network (no password: trusted networks only)").changed();
            changed |=
                ui.checkbox(&mut self.settings.inject, "Inject: taps on the browser's ETCS and Impuls 2 screens act in the game (experimental)").changed();
            ui.separator();
            let log = self.log.lock().unwrap();
            ui.horizontal(|ui| {
                ui.strong("Log");
                if ui.small_button("Copy all").clicked() {
                    ctx.copy_text(log.text.clone());
                }
            });
            egui::ScrollArea::vertical().stick_to_bottom(true).auto_shrink(false).show(ui, |ui| {
                // Read-only (a &str), but selectable and copyable.
                ui.add(egui::TextEdit::multiline(&mut log.text.as_str()).font(egui::TextStyle::Monospace).desired_width(f32::INFINITY));
            });
        });
        if changed {
            if let Err(e) = self.settings.save() {
                self.log.lock().unwrap().push(&format!("could not save {}: {e}", settings_path().display()));
            }
            if self.running.is_some() {
                self.start(ctx);
            }
        }
        if toggle {
            if self.running.is_some() { self.stop() } else { self.start(ctx) }
        }
    }

    fn on_exit(&mut self, _gl: Option<&eframe::glow::Context>) {
        self.running = None;
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

pub fn run() -> eframe::Result {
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
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default().with_title(TITLE).with_inner_size([680.0, 460.0]).with_min_inner_size([420.0, 300.0]),
        ..Default::default()
    };
    eframe::run_native(
        TITLE,
        options,
        Box::new(|cc| {
            let mut app = App { settings: Settings::load(), log: Default::default(), running: None };
            app.start(&cc.egui_ctx);
            Ok(Box::new(app))
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn log_keeps_the_last_lines() {
        let mut s = LogBuf::default();
        for i in 0..=MAX_LINES {
            s.push(&i.to_string());
        }
        assert_eq!(s.lines, MAX_LINES / 2);
        assert_eq!(s.text.lines().count(), MAX_LINES / 2);
        assert!(s.text.ends_with(&format!("\n{MAX_LINES}\n")));
    }
}

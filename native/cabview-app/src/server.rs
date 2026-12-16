// The browser view's server (docs/browser-view.md "How it fits together"):
// the pages (web/) and shared host code (src/), embedded; the game's modules
// and files, read-only from the install; and the hook relay's feed.
//
// Binds to 127.0.0.1; `lan` binds to all interfaces so a tablet on the same
// network can connect: there is no authentication, so only on a trusted
// network. A busy port: the next 9, then any free port.
use crate::hook::{Hook, Log};
use crate::http::{self, Next, Request};
use crate::relay::loaded_modules;
use crate::tap::Record;
use serde_json::json;
use std::io::{self, BufReader};
use std::net::{IpAddr, Ipv4Addr, TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::thread::JoinHandle;
use std::time::Duration;

include!(concat!(env!("OUT_DIR"), "/static_files.rs"));

pub struct Config {
    pub port: u16,
    pub lan: bool,
    pub inject: bool, // POST /hook/cmd forwards commands to the DLL
    pub screens: PathBuf,
}

struct Ctx {
    cfg: Config,
    hook: Arc<Hook>,
    log: Log,
    stop: AtomicBool,
    conns: AtomicUsize, // open connections, each on its own thread
}

const MAX_CONNS: usize = 256;

// The running server; dropping it stops it and the hook connection.
pub struct Server {
    pub port: u16,
    pub hook: Arc<Hook>,
    ctx: Arc<Ctx>,
    accept: Option<JoinHandle<()>>,
}

// Binds `port`, else one of the next tries - 1, else any free port.
pub fn listen_from(port: u16, ip: IpAddr, tries: u16) -> io::Result<TcpListener> {
    for i in 0..tries {
        match TcpListener::bind((ip, port.saturating_add(i))) {
            Ok(l) => return Ok(l),
            Err(e) if matches!(e.kind(), io::ErrorKind::AddrInUse | io::ErrorKind::PermissionDenied) => {}
            Err(e) => return Err(e),
        }
    }
    TcpListener::bind((ip, 0))
}

pub fn start(cfg: Config, hook: Arc<Hook>, log: Log) -> io::Result<Server> {
    let ip = if cfg.lan { Ipv4Addr::UNSPECIFIED } else { Ipv4Addr::LOCALHOST };
    let listener = listen_from(cfg.port, ip.into(), 10)?;
    let port = listener.local_addr()?.port();
    let ctx = Arc::new(Ctx { cfg, hook: hook.clone(), log, stop: AtomicBool::new(false), conns: AtomicUsize::new(0) });
    let c = ctx.clone();
    let accept = std::thread::spawn(move || {
        for conn in listener.incoming() {
            if c.stop.load(Ordering::Relaxed) {
                break;
            }
            match conn {
                // Over the cap the connection is closed at once; a page retries.
                Ok(s) if c.conns.fetch_add(1, Ordering::Relaxed) < MAX_CONNS => {
                    let c = c.clone();
                    std::thread::spawn(move || {
                        serve(&c, s);
                        c.conns.fetch_sub(1, Ordering::Relaxed);
                    });
                }
                Ok(_) => drop(c.conns.fetch_sub(1, Ordering::Relaxed)),
                Err(_) => std::thread::sleep(Duration::from_millis(100)), // out of sockets: don't spin
            }
        }
    });
    Ok(Server { port, hook, ctx, accept: Some(accept) })
}

impl Drop for Server {
    fn drop(&mut self) {
        self.ctx.stop.store(true, Ordering::Relaxed);
        self.hook.stop();
        let _ = TcpStream::connect((Ipv4Addr::LOCALHOST, self.port)); // wakes accept()
        if let Some(t) = self.accept.take() {
            let _ = t.join(); // the port is free again
        }
    }
}

fn serve(ctx: &Ctx, s: TcpStream) {
    let remote = s.peer_addr().map(|a| a.ip()).unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
    let _ = s.set_nodelay(true);
    let _ = s.set_read_timeout(Some(Duration::from_secs(60))); // idle keep-alive
    let _ = s.set_write_timeout(Some(Duration::from_secs(30))); // a stalled client
    let (Ok(r), mut w) = (s.try_clone(), s) else { return };
    let mut r = BufReader::new(r);
    while !ctx.stop.load(Ordering::Relaxed) {
        let keep = match http::read_request(&mut r) {
            Next::Request(req) => handle(ctx, &req, remote, &mut w),
            Next::TooLarge => text(&mut w, 413, "too long", false).map(|_| false),
            Next::Invalid => text(&mut w, 400, "bad request", false).map(|_| false),
            Next::Closed => return,
        };
        if !keep.unwrap_or(false) {
            return;
        }
    }
}

const NO_CACHE: (&str, &str) = ("Cache-Control", "no-cache");
const NOSNIFF: (&str, &str) = ("X-Content-Type-Options", "nosniff");

fn reply(w: &mut TcpStream, status: u16, ctype: &str, body: &[u8], head: bool) -> io::Result<bool> {
    http::respond(w, status, &[("Content-Type", ctype), NO_CACHE, NOSNIFF], body, head).map(|_| true)
}

fn text(w: &mut TcpStream, status: u16, body: &str, head: bool) -> io::Result<bool> {
    reply(w, status, "text/plain; charset=utf-8", body.as_bytes(), head)
}

fn json(w: &mut TcpStream, v: serde_json::Value, head: bool) -> io::Result<bool> {
    reply(w, 200, "application/json", v.to_string().as_bytes(), head)
}

fn content_type(path: &str) -> &'static str {
    let ext = path.rsplit_once('.').map_or("", |(_, e)| e).to_ascii_lowercase();
    match ext.as_str() {
        "html" => "text/html; charset=utf-8",
        "mjs" | "js" => "text/javascript",
        "css" => "text/css",
        "json" => "application/json",
        "wasm" => "application/wasm",
        "png" => "image/png",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        _ => "application/octet-stream",
    }
}

// `rel` under `root`, or None if it would leave it.
fn inside(root: &Path, rel: &str) -> Option<PathBuf> {
    let rel = Path::new(rel);
    let ok = rel.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir));
    (ok && rel.components().next().is_some()).then(|| root.join(rel))
}

fn module_name(name: &str) -> bool {
    !name.is_empty() && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

// Returns whether the connection may serve another request.
fn handle(ctx: &Ctx, req: &Request, remote: IpAddr, w: &mut TcpStream) -> io::Result<bool> {
    let (path, params) = req.url();
    let param = |k: &str| params.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str());
    if req.method == "POST" && path == "/hook/cmd" {
        return hook_command(ctx, req, remote, w);
    }
    let head = req.method == "HEAD";
    if !head && req.method != "GET" {
        return text(w, 405, "method not allowed", false);
    }
    if path == "/" {
        let query = req.target.split_once('?').map_or(String::new(), |(_, q)| format!("?{q}"));
        return http::respond(w, 302, &[("Location", &format!("/web/view.html{query}"))], b"", head).map(|_| true);
    }
    if let Some(name) = path.strip_prefix("/game/module/").and_then(|n| n.strip_suffix(".wasm")) {
        let bytes = module_name(name).then(|| std::fs::read(ctx.cfg.screens.join(format!("{name}.wasm"))).ok()).flatten();
        return match bytes {
            Some(b) => reply(w, 200, "application/wasm", &b, head),
            None => text(w, 404, "no such module", head),
        };
    }
    if let Some((name, file)) = path.strip_prefix("/game/file/").and_then(|p| p.split_once('/')) {
        // The game gives each module a file root: cab screens use res/, the ETCS pair (dmi, evc) etcs/.
        let roots = if name.starts_with("dmi") || name.starts_with("evc") { ["etcs", "res"] } else { ["res", "etcs"] };
        let bytes = module_name(name).then(|| roots.iter().find_map(|r| inside(&ctx.cfg.screens.join(r), file).and_then(|f| std::fs::read(f).ok()))).flatten();
        return match bytes {
            Some(b) => reply(w, 200, content_type(file), &b, head),
            None => text(w, 404, "no such file", head),
        };
    }
    let now = ctx.hook.now();
    match path.as_str() {
        // inject: taps on the view go to the game (POST /hook/cmd accepts them).
        "/feed/default" => return json(w, json!({ "feed": "live", "live": true, "capture": false, "inject": ctx.cfg.inject }), head),
        "/feed/live/loaded" => {
            // known = the DLL named at least one module; late = it attached after the cab loaded and has seen no module made since.
            let st = ctx.hook.lock();
            let modules = loaded_modules(&st.relay, now);
            let list: Vec<_> = modules
                .iter()
                .map(|m| {
                    let channels: Vec<_> = m.channels.iter().map(|(id, name, active)| json!({ "id": id, "name": name, "active": active })).collect();
                    json!({ "instance": m.instance, "module": m.module, "env": format!("0x{:x}", m.env), "active": m.active, "channels": channels })
                })
                .collect();
            let body =
                json!({ "hook": true, "connected": st.relay.connected, "known": !list.is_empty(), "late": st.relay.late && list.is_empty(), "modules": list });
            drop(st);
            return json(w, body, head);
        }
        "/feed/live" | "/feed/live/blocks" => {}
        _ => {
            let file = path.strip_prefix('/').and_then(|p| FILES.iter().find(|(f, _)| *f == p));
            return match file {
                Some((f, bytes)) => reply(w, 200, content_type(f), bytes, head),
                None => text(w, 404, "not found", head),
            };
        }
    }
    let (module, block) = (param("module"), param("block"));
    let st = ctx.hook.lock();
    let pick = st.relay.connected.then(|| st.relay.pick(module.unwrap_or(""), block, now)).flatten();
    if path.ends_with("/blocks") {
        let channels: Vec<_> = st
            .relay
            .channels
            .values()
            .map(|c| {
                let env = (c.env != 0).then(|| format!("0x{:x}", c.env));
                json!({ "id": c.id, "name": c.name, "unnamed": c.unnamed, "env": env, "seq": c.seq, "count": c.count, "active": c.activity(now), "bytes": c.kept() })
            })
            .collect();
        let body = json!({ "hook": st.addr, "connected": st.relay.connected, "pick": pick.as_ref().map(|p| p.ids()), "channels": channels });
        drop(st);
        return json(w, body, head);
    }
    let Some(pick) = pick else {
        let why = if st.relay.connected {
            format!("waiting for game: no channel for {} yet", module.unwrap_or("undefined"))
        } else {
            format!("waiting for game: hook {} not reachable", st.addr)
        };
        drop(st);
        return text(w, 404, &why, head);
    };
    drop(st);
    http::start_chunked(w, &[("Content-Type", "application/octet-stream"), ("Cache-Control", "no-store"), NOSNIFF])?;
    if head {
        return Ok(false);
    }
    let mut buf = Vec::new();
    ctx.hook.stream(&pick, module.unwrap_or(""), block, &mut |batch: &[Record]| {
        if batch.is_empty() {
            return http::check_open(w);
        }
        buf.clear();
        batch.iter().for_each(|r| r.encode(&mut buf));
        http::chunk(w, &buf)
    })?;
    http::chunk(w, b"")?;
    Ok(false)
}

// POST /hook/cmd: command lines (join/send/leave/input/tap, docs/bus-hook.md)
// for the DLL, logged. Needs `inject`; from other hosts only with `lan`. The
// custom header makes a cross-site page's request need a preflight, which fails.
fn hook_command(ctx: &Ctx, req: &Request, remote: IpAddr, w: &mut TcpStream) -> io::Result<bool> {
    if !ctx.cfg.inject {
        return text(w, 403, "server started without --inject", false);
    }
    let local = remote.is_loopback() || matches!(remote, IpAddr::V6(v6) if v6.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback()));
    if !local && !ctx.cfg.lan {
        return text(w, 403, "commands only from this computer (or --lan)", false);
    }
    if req.header("x-cabview").is_none() {
        return text(w, 403, "missing X-Cabview header", false);
    }
    if !same_origin(req) {
        return text(w, 403, "commands only from this server's own pages", false);
    }
    let body = String::from_utf8_lossy(&req.body);
    let lines: Vec<&str> = body.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).filter(|l| !l.is_empty()).collect();
    if let Some(bad) = lines.iter().find(|l| !is_command(l)).copied().or(lines.is_empty().then_some("(empty)")) {
        return text(w, 400, &format!("not a command: {bad}"), false);
    }
    if !lines.iter().all(|l| ctx.hook.command(l)) {
        return text(w, 503, "waiting for game: hook not connected", false);
    }
    (ctx.log)(&format!("hook cmd: {}", lines.join(" | ")));
    text(w, 202, &format!("queued {}", lines.len()), false)
}

// Against DNS rebinding: the page reached this server by an IP address or
// localhost (a rebound name is neither), and an Origin, if sent, is that host.
fn same_origin(req: &Request) -> bool {
    let Some(host) = req.header("host") else { return false };
    let name = match host.strip_prefix('[') {
        Some(v6) => v6.split(']').next().unwrap_or(""),
        None => host.split(':').next().unwrap_or(""),
    };
    let by_address = name.eq_ignore_ascii_case("localhost") || name.parse::<IpAddr>().is_ok();
    by_address && req.header("origin").is_none_or(|o| o.eq_ignore_ascii_case(&format!("http://{host}")))
}

// join/send/leave/input <printable ASCII>, or tap <module|instance> <x> <y> [hold ms, at most 5000].
pub fn is_command(line: &str) -> bool {
    let printable = |s: &str| s.bytes().all(|b| (0x20..=0x7e).contains(&b));
    if let Some((cmd, rest)) = line.split_once(' ')
        && ["join", "send", "leave", "input"].contains(&cmd)
    {
        return !rest.is_empty() && printable(rest);
    }
    let number = |s: &str| {
        let digits = s.strip_prefix('-').unwrap_or(s);
        !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit() || b == b'.')
    };
    let hold = |s: &str| {
        (1..=4).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit()) && (s.len() < 4 || (b'1'..=b'4').contains(&s.as_bytes()[0]) || s == "5000")
    };
    match line.split(' ').collect::<Vec<_>>()[..] {
        ["tap", target, x, y, ref ms @ ..] => {
            !target.is_empty()
                && printable(target)
                && number(x)
                && number(y)
                && match ms {
                    [] => true,
                    [ms] => hold(ms),
                    _ => false,
                }
        }
        _ => false,
    }
}

#[cfg(test)]
#[path = "server_tests.rs"]
mod tests;

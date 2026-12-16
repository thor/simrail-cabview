// The browser contract end to end: the server and relay against a fake hook
// stream, spoken to over HTTP as a page does.
use super::*;
use crate::relay::Relay;
use crate::tap::{LIVE_EDGE, MSG, OPEN, Parser, peer, tag};
use std::io::{BufRead, Read, Write};
use std::net::TcpListener;
use std::sync::Mutex;
use std::sync::mpsc;

fn record(sock: u8, kind: u8, peer: u64, data: &[u8]) -> Vec<u8> {
    let mut out = vec![];
    Record { sock, kind, timer: 1, peer, data: data.to_vec() }.encode(&mut out);
    out
}
fn json_to_dmi(text: &str) -> Vec<u8> {
    let data = [&tag("DMI_").to_le_bytes()[..], text.as_bytes()].concat();
    record(0, 7, peer(tag("EVC_"), 5), &data)
}

// A hook: greets, announces evc_dmi and a dmi instance, sends one message; then
// sends what the test passes on `live`, and collects the command lines it gets.
type Commands = Arc<Mutex<Vec<String>>>;

fn fake_hook() -> (u16, mpsc::Sender<Vec<u8>>, Commands) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    let got = Arc::new(Mutex::new(vec![]));
    let lines = got.clone();
    std::thread::spawn(move || {
        let (mut c, _) = l.accept().unwrap();
        let first = [record(255, OPEN, 1, b"hook"), record(0, OPEN, 2, b"evc_dmi"), record(255, OPEN, 7, b"instance dmi 0x2"), json_to_dmi("json(a)")];
        c.write_all(&first.concat()).unwrap();
        let r = c.try_clone().unwrap();
        std::thread::spawn(move || {
            for line in BufReader::new(r).lines().map_while(Result::ok) {
                lines.lock().unwrap().push(line);
            }
        });
        for bytes in rx {
            c.write_all(&bytes).unwrap();
        }
    });
    (port, tx, got)
}

struct Resp {
    status: u16,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Resp {
    fn header(&self, name: &str) -> &str {
        self.headers.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map_or("", |(_, v)| v)
    }
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
    fn json(&self) -> serde_json::Value {
        serde_json::from_slice(&self.body).unwrap()
    }
}

fn read_head(r: &mut impl BufRead) -> (u16, Vec<(String, String)>) {
    let mut lines = vec![];
    loop {
        let mut line = String::new();
        r.read_line(&mut line).unwrap();
        let line = line.trim_end().to_string();
        if line.is_empty() {
            break;
        }
        lines.push(line);
    }
    let status = lines[0].split(' ').nth(1).unwrap().parse().unwrap();
    (status, lines[1..].iter().filter_map(|l| l.split_once(": ")).map(|(n, v)| (n.into(), v.into())).collect())
}

fn read_chunk(r: &mut impl BufRead) -> Vec<u8> {
    let mut size = String::new();
    r.read_line(&mut size).unwrap();
    let mut data = vec![0; usize::from_str_radix(size.trim(), 16).unwrap() + 2];
    r.read_exact(&mut data).unwrap();
    data.truncate(data.len() - 2);
    data
}

// One request on a connection (kept alive: the next one may reuse it).
fn ask(c: &mut BufReader<TcpStream>, method: &str, target: &str, headers: &[&str], body: &str) -> Resp {
    let host = if headers.iter().any(|h| h.starts_with("Host:")) { "" } else { "Host: 127.0.0.1:8080\r\n" };
    let mut req = format!("{method} {target} HTTP/1.1\r\n{host}Content-Length: {}\r\n", body.len());
    headers.iter().for_each(|h| req += &format!("{h}\r\n"));
    c.get_mut().write_all(format!("{req}\r\n{body}").as_bytes()).unwrap();
    let (status, headers) = read_head(c);
    let len = headers.iter().find(|(n, _)| n == "Content-Length").map_or(0, |(_, v)| v.parse().unwrap());
    let mut body = vec![0; if method == "HEAD" { 0 } else { len }];
    c.read_exact(&mut body).unwrap();
    Resp { status, headers, body }
}

fn connect(port: u16) -> BufReader<TcpStream> {
    BufReader::new(TcpStream::connect(("127.0.0.1", port)).unwrap())
}

#[test]
fn the_browser_contract_against_a_fake_hook() {
    let (hook_port, live, commands) = fake_hook();
    let screens = std::env::temp_dir().join(format!("cabview-screens-{}", std::process::id()));
    std::fs::create_dir_all(screens.join("etcs")).unwrap();
    std::fs::write(screens.join("dmi.wasm"), b"\0asm").unwrap();
    std::fs::write(screens.join("etcs").join("a.json"), b"{}").unwrap();
    let logs = Arc::new(Mutex::new(Vec::<String>::new()));
    let l = logs.clone();
    let log: Log = Arc::new(move |line| l.lock().unwrap().push(line.into()));
    let hook = Hook::new(Relay::default(), log.clone(), Arc::new(crate::hook::epoch_ms));
    hook.connect(Some(format!("127.0.0.1:{hook_port}")));
    let server = start(Config { port: 0, lan: false, inject: true, screens: screens.clone() }, hook, log).unwrap();
    let mut c = connect(server.port);

    let mut loaded = serde_json::Value::Null;
    for _ in 0..100 {
        loaded = ask(&mut c, "GET", "/feed/live/loaded", &[], "").json();
        if loaded["known"] == true {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!((&loaded["hook"], &loaded["connected"], &loaded["late"]), (&json!(true), &json!(true), &json!(false)));
    assert_eq!((&loaded["modules"][0]["module"], &loaded["modules"][0]["env"]), (&json!("dmi"), &json!("0x2")));
    assert_eq!(loaded["modules"][0]["channels"][0]["name"], "evc_dmi");

    // Pages, embedded; the game's files, read-only and confined.
    let r = ask(&mut c, "GET", "/?screens=dmi:dmi", &[], "");
    assert_eq!((r.status, r.header("Location")), (302, "/web/view.html?screens=dmi:dmi"));
    let r = ask(&mut c, "GET", "/web/view.html", &[], "");
    assert_eq!((r.status, r.header("Content-Type")), (200, "text/html; charset=utf-8"));
    assert!(r.text().contains("<html"));
    assert_eq!(ask(&mut c, "GET", "/src/tap.mjs", &[], "").header("Content-Type"), "text/javascript");
    assert_eq!(ask(&mut c, "HEAD", "/src/tap.mjs", &[], "").status, 200);
    assert_eq!(ask(&mut c, "GET", "/web/screens.test.mjs", &[], "").status, 404);
    assert_eq!(ask(&mut c, "GET", "/Cargo.toml", &[], "").status, 404);
    assert_eq!(ask(&mut c, "GET", "/game/module/dmi.wasm", &[], "").body, b"\0asm");
    assert_eq!(ask(&mut c, "GET", "/game/module/..%2Fdmi.wasm", &[], "").status, 404);
    assert_eq!(ask(&mut c, "GET", "/game/file/dmi/a.json", &[], "").text(), "{}");
    assert_eq!(ask(&mut c, "GET", "/game/file/dmi/..%2Fdmi.wasm", &[], "").status, 404);
    assert_eq!(ask(&mut c, "GET", "/game/file/dmi/C:%5Cx", &[], "").status, 404);
    assert_eq!(ask(&mut c, "POST", "/feed/default", &[], "").status, 405);
    assert_eq!(ask(&mut c, "GET", "/feed/default", &[], "").json(), json!({ "feed": "live", "live": true, "capture": false, "inject": true }));

    // The relay's view.
    let blocks = ask(&mut c, "GET", "/feed/live/blocks?module=dmi", &[], "").json();
    assert_eq!((&blocks["pick"], &blocks["hook"]), (&json!("0"), &json!(format!("127.0.0.1:{hook_port}"))));
    assert_eq!(blocks["channels"][0]["count"], 1);
    let r = ask(&mut c, "GET", "/feed/live?module=koliber", &[], "");
    assert_eq!((r.status, r.text().as_str()), (404, "waiting for game: no channel for koliber yet"));

    // A page's stream: history, the live edge, then live records.
    let mut s = connect(server.port);
    s.get_mut().write_all(b"GET /feed/live?module=dmi&block=0 HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
    let (status, headers) = read_head(&mut s);
    assert_eq!(status, 200);
    assert!(headers.contains(&("Transfer-Encoding".into(), "chunked".into())));
    let mut parser = Parser::default();
    let mut recs = vec![];
    while !recs.iter().any(|r: &Record| r.kind == LIVE_EDGE) {
        recs.extend(parser.push(&read_chunk(&mut s)));
    }
    assert_eq!(recs.iter().map(|r| r.kind).collect::<Vec<_>>(), [1, MSG, LIVE_EDGE]); // a join for the EVC, its message
    assert_eq!((recs[1].sock, &recs[1].data[..]), (1, &b"json(a)"[..]));
    live.send(json_to_dmi("json(b)")).unwrap();
    let next = parser.push(&read_chunk(&mut s));
    assert_eq!((next[0].kind, &next[0].data[..]), (MSG, &b"json(b)"[..]));

    // Commands into the game.
    let cmd = |body: &str, headers: &[&str]| ask(&mut connect(server.port), "POST", "/hook/cmd", headers, body).status;
    assert_eq!(cmd("tap dmi 0.8126 0.0769", &["X-Cabview: 1"]), 202);
    assert_eq!(cmd("tap dmi 0.4 0.5 2100", &["X-Cabview: 1"]), 202); // a long press
    assert_eq!(cmd("bogus dmi 1", &["X-Cabview: 1"]), 400);
    assert_eq!(cmd("tap dmi 0.4 0.5 5001", &["X-Cabview: 1"]), 400); // longer than the cap
    assert_eq!(cmd("", &["X-Cabview: 1"]), 400);
    assert_eq!(cmd("tap dmi 0.4 0.5", &[]), 403);
    // DNS rebinding: a name that isn't localhost, or another site's Origin.
    assert_eq!(cmd("tap dmi 0.4 0.5", &["X-Cabview: 1", "Host: evil.example:8080"]), 403);
    assert_eq!(cmd("tap dmi 0.4 0.5", &["X-Cabview: 1", "Origin: http://evil.example"]), 403);
    assert_eq!(cmd("tap dmi 0.4 0.5", &["X-Cabview: 1", "Host: [::1]:8080", "Origin: http://[::1]:8080"]), 202);
    // A body that can't be delimited: refused, not read as the next request.
    let mut bad = connect(server.port);
    bad.get_mut().write_all(b"POST /hook/cmd HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: x\r\n\r\n").unwrap();
    assert_eq!(read_head(&mut bad).0, 400);
    for _ in 0..100 {
        if commands.lock().unwrap().len() == 3 {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(*commands.lock().unwrap(), ["tap dmi 0.8126 0.0769", "tap dmi 0.4 0.5 2100", "tap dmi 0.4 0.5"]);
    assert!(logs.lock().unwrap().contains(&"hook cmd: tap dmi 0.4 0.5 2100".to_string()));

    // A reopened channel ends the stream (the page reconnects).
    live.send(record(0, OPEN, 2, b"evc_dmi")).unwrap();
    assert!(read_chunk(&mut s).is_empty());
    drop(server);
    std::fs::remove_dir_all(screens).unwrap();
}

#[test]
fn commands_are_checked_like_the_node_server_did() {
    for ok in [
        "join evc_dmi DMI_",
        "send evc_dmi EVC_ 6869",
        "leave evc_dmi",
        "input dmi 0 0.5 0.5",
        "tap dmi 0.5 0.5",
        "tap 13 -1 .5 0",
        "tap dmi 1 1 4999",
        "tap dmi 1 1 5000",
        "tap dmi 1 1 05",
    ] {
        assert!(is_command(ok), "{ok}");
    }
    for bad in [
        "join",
        "join ",
        "bogus x",
        "tap dmi 0.5",
        "tap dmi x 0.5",
        "tap dmi 0.5 0.5 5001",
        "tap dmi 0.5 0.5 0999",
        "tap dmi 0.5 0.5 12345",
        "tap  0.5 0.5",
        "tap dmi 0.5 0.5 1 2",
        "send x\u{1}",
    ] {
        assert!(!is_command(bad), "{bad}");
    }
}

#[test]
fn a_restart_gets_the_same_port_while_a_page_is_still_connected() {
    let start_on = |port| {
        let hook = Hook::new(Relay::default(), Arc::new(|_| {}), Arc::new(|| 0i64));
        start(Config { port, lan: false, inject: false, screens: std::env::temp_dir() }, hook, Arc::new(|_| {})).unwrap()
    };
    let first = start_on(0);
    let port = first.port;
    let mut page = connect(port);
    assert_eq!(ask(&mut page, "GET", "/feed/default", &[], "").status, 200); // kept alive
    drop(first);
    assert_eq!(start_on(port).port, port); // the window's restart on a settings change
}

#[test]
fn listen_from_moves_on_from_a_busy_port() {
    let busy = listen_from(0, Ipv4Addr::LOCALHOST.into(), 10).unwrap();
    let port = busy.local_addr().unwrap().port();
    let got = listen_from(port, Ipv4Addr::LOCALHOST.into(), 10).unwrap().local_addr().unwrap().port();
    assert_ne!(got, port);
    assert!(listen_from(port, Ipv4Addr::LOCALHOST.into(), 0).unwrap().local_addr().unwrap().port() > 0); // no tries left: any free port
}

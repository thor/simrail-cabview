// Offline check of the proxy without the game:
//   cargo run --release --example harness -- <dir>
// <dir> holds libsimrailwasmruntime.dll (the proxy), libsimrailwasmruntime_orig.dll
// and wasmtime.dll. Checks that every export resolves, then drives a real bus
// through the exports, like Unity does, and prints what a receiving socket gets.
use std::ffi::c_void;

include!(concat!(env!("OUT_DIR"), "/names.rs"));

type P = *mut c_void;
extern "system" {
    fn LoadLibraryW(name: *const u16) -> P;
    fn LoadLibraryExW(name: *const u16, file: P, flags: u32) -> P;
    fn GetProcAddress(m: P, name: *const u8) -> usize;
}

fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain([0]).collect() }
fn tag(s: &[u8; 4]) -> u32 { u32::from_be_bytes(*s) }

unsafe fn proc(m: P, name: &str) -> usize {
    let p = GetProcAddress(m, format!("{name}\0").as_ptr());
    assert!(p != 0, "missing export {name}");
    p
}

macro_rules! f {
    ($m:expr, $name:literal, fn($($a:ty),*) $(-> $r:ty)?) => {
        std::mem::transmute::<usize, unsafe extern "system" fn($($a),*) $(-> $r)?>(proc($m, concat!("SimrailWasmRuntime_", $name)))
    };
}

extern "system" fn on_event(ctx: P, kind: u32, tag: u32, index: u32, data: *const u8, len: usize) {
    let bytes = if data.is_null() { &[][..] } else { unsafe { std::slice::from_raw_parts(data, len) } };
    println!("  recv[{}] kind={kind} from={}:{index} {:?}", ctx as usize, String::from_utf8_lossy(&tag.to_be_bytes()), String::from_utf8_lossy(bytes));
}
extern "system" fn on_other(ctx: P) { println!("  other[{}]", ctx as usize); }

// The port the hook in this process published (%TEMP%\simrail-hook-<pid>.json).
fn hook_port() -> Option<u16> {
    let f = std::fs::read_to_string(format!("{}\\simrail-hook-{}.json", std::env::var("TEMP").ok()?, std::process::id())).ok()?;
    f.split("\"port\":").nth(1)?.trim_matches(|c: char| !c.is_ascii_digit()).parse().ok()
}

// Connects to the proxy's server (the port it published) and prints every
// record from a reader thread. None if the proxy serves nothing.
fn connect(who: &'static str) -> Option<std::net::TcpStream> {
    for _ in 0..50 {
        if let Some(Ok(s)) = hook_port().map(|port| std::net::TcpStream::connect(("127.0.0.1", port))) {
            let mut r = s.try_clone().unwrap();
            std::thread::spawn(move || {
                use std::io::Read;
                let mut h = [0u8; 28];
                while r.read_exact(&mut h).is_ok() {
                    let mut data = vec![0u8; u32::from_le_bytes(h[24..28].try_into().unwrap()) as usize];
                    r.read_exact(&mut data).unwrap();
                    let peer = u64::from_le_bytes(h[16..24].try_into().unwrap());
                    println!("  {who} sock={} kind={} t={} peer={}:{} data={:?}", h[4], h[5], i64::from_le_bytes(h[8..16].try_into().unwrap()),
                        String::from_utf8_lossy(&(peer as u32).to_be_bytes()), peer >> 32, String::from_utf8_lossy(&data));
                }
            });
            std::thread::sleep(std::time::Duration::from_millis(100));
            return Some(s);
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    println!("no hook server");
    None
}

fn main() {
    let dir = std::env::args().nth(1).expect("usage: harness <dir> [--inject <simrail-hook.exe> [--early]]");
    // --inject: <dir> holds the original as libsimrailwasmruntime.dll; a bus
    // exists before the injector loads the hook into this process.
    // --early: inject before the runtime is loaded (the hook waits for it).
    let injector = std::env::args().skip_while(|a| a != "--inject").nth(1);
    let early = std::env::args().any(|a| a == "--early");
    let inject = |exe: &str| {
        let status = std::process::Command::new(exe).args(["inject", "--pid", &std::process::id().to_string()]).status().unwrap();
        assert!(status.success(), "injector failed");
    };
    if early {
        inject(injector.as_deref().expect("--early needs --inject"));
        // The injector doesn't wait for the start thread; in the game the runtime loads long after.
        std::thread::sleep(std::time::Duration::from_millis(300));
    }
    unsafe {
        // LOAD_WITH_ALTERED_SEARCH_PATH: the original's wasmtime.dll is in <dir>.
        let proxy = LoadLibraryExW(wide(&format!("{dir}\\libsimrailwasmruntime.dll")).as_ptr(), std::ptr::null_mut(), 8);
        assert!(!proxy.is_null(), "LoadLibrary proxy failed");
        if let Some(exe) = injector {
            // Early: the bus is made right after LoadLibrary, like Unity's first call.
            let env = f!(proxy, "ExecutionEnvironment__new", fn() -> P)();
            let ns = f!(proxy, "ExecutionEnvironment_createBusNamespace", fn(P) -> P)(env);
            let router = f!(proxy, "ExecutionEnvironment_createBus", fn(P) -> P)(env);
            f!(proxy, "BusNamespace_add", fn(P, *const u8, usize, P))(ns, b"early".as_ptr(), 5, router);
            let e = f!(proxy, "BusRouter_createSocket", fn(P, u32) -> P)(router, tag(b"EEEE"));
            if !early { inject(&exe); }
            let client = connect("tap");
            // Late: a channel named before the hook shows up under its router core.
            f!(proxy, "BusSocket_broadcast", fn(P, *const u8, usize))(e, b"early bird".as_ptr(), 10);
            return drive(proxy, client);
        }
        let orig = LoadLibraryW(wide(&format!("{dir}\\libsimrailwasmruntime_orig.dll")).as_ptr());
        let (mut thunks, mut own) = (0, 0);
        for name in NAMES {
            let p = proc(proxy, name);
            let o = proc(orig, name);
            // A thunk is `jmp [rip+disp]` landing on the original's address.
            let b = std::slice::from_raw_parts(p as *const u8, 6);
            if b[0] == 0xff && b[1] == 0x25 {
                let slot = (p + 6).wrapping_add_signed(i32::from_le_bytes(b[2..6].try_into().unwrap()) as isize);
                assert_eq!(*(slot as *const usize), o, "{name} jumps elsewhere");
                thunks += 1;
            } else {
                own += 1;
                println!("implemented: {name}");
            }
        }
        println!("exports: {} ({thunks} forwarded to the original, {own} implemented)", NAMES.len());
        drive(proxy, None);
    }
}

// A bus driven through the exports like Unity does, plus commands from a client.
unsafe fn drive(proxy: P, mut client: Option<std::net::TcpStream>) {
    {
        let env = f!(proxy, "ExecutionEnvironment__new", fn() -> P)();
        let ns = f!(proxy, "ExecutionEnvironment_createBusNamespace", fn(P) -> P)(env);
        let router = f!(proxy, "ExecutionEnvironment_createBus", fn(P) -> P)(env);
        let name = "test";
        f!(proxy, "BusNamespace_add", fn(P, *const u8, usize, P))(ns, name.as_ptr(), name.len(), router);
        let create = f!(proxy, "BusRouter_createSocket", fn(P, u32) -> P);
        let receive = f!(proxy, "BusSocket_receive", fn(P, extern "system" fn(P, u32, u32, u32, *const u8, usize), extern "system" fn(P), P));
        let run = f!(proxy, "ExecutionEnvironment_run", fn(P) -> usize);
        let a = create(router, tag(b"AAAA"));
        let b = create(router, tag(b"BBBB"));
        receive(a, on_event, on_other, 1 as P);
        receive(b, on_event, on_other, 2 as P);
        let broadcast = f!(proxy, "BusSocket_broadcast", fn(P, *const u8, usize));
        let tid = f!(proxy, "BusSocket_broadcastTid", fn(P, u32, *const u8, usize));
        let send_to = f!(proxy, "BusSocket_sendTo", fn(P, u32, *const u8, usize));
        println!("run -> {}", run(env));
        if client.is_none() { client = connect("tap"); }
        // HARNESS_MODULE=<path of a .wasm>: load it as the game does (by path;
        // the hook logs its name). Instantiating it fails offline: null with
        // createExports(engine, 0), an access violation with 2 or 4 (no renderer).
        if let Ok(path) = std::env::var("HARNESS_MODULE") {
            let engine = f!(proxy, "ExecutionEngine__new", fn() -> P)();
            let m = f!(proxy, "ExecutionEngine_createModule", fn(P, *const u8, usize) -> P)(engine, path.as_ptr(), path.len());
            println!("createModule({path}) -> {m:?}");
            if !m.is_null() {
                let exports = f!(proxy, "ExecutionEngine_createExports", fn(P, u32) -> P)(engine, 0);
                let options = f!(proxy, "ExecutionEnvironment_createInstanceOptions", fn(P) -> P)(env);
                let inst = f!(proxy, "ExecutionEnvironment_instantiate", fn(P, P, P, P, P) -> P)(env, m, exports, options, ns);
                println!("instantiate -> {inst:?}");
            }
        }
        broadcast(a, b"hello all".as_ptr(), 9);
        tid(a, tag(b"BBBB"), b"hello BBBB".as_ptr(), 10);
        send_to(b, 1, b"hello #1".as_ptr(), 8);
        println!("sent; run -> {}", run(env));
        // receive() drains the socket's queue into the callbacks (Unity polls it).
        receive(a, on_event, on_other, 1 as P);
        receive(b, on_event, on_other, 2 as P);
        // A client that connects after the sends: it gets AAAA's and BBBB's
        // joins and the three sends as history, between `history` and `live`.
        println!("late client:");
        let _late = connect("late");
        if let Some(c) = client.as_mut() {
            use std::io::Write;
            let cmds = "join test CCCC\nsend test 1 66726f6d2043434343\nsend test all 616c6c\nsend test BBBB 746964\ninput 0 1 0.5 0.5\ninput dmi 0 0.5 0.5\ninput dmi x 0.5 0.5\ntap 0 0.5 0.5\ntap dmi 0.5 0.5\ntap dmi x 0.5\ntap dmi 0.5\ntap dmi 0.5 0.5 300\ntap dmi 0.5 0.5 5001\nbogus\nleave test\n";
            c.write_all(cmds.as_bytes()).unwrap();
        }
        let wait: u64 = std::env::var("HARNESS_WAIT_MS").ok().and_then(|s| s.parse().ok()).unwrap_or(500);
        let end = std::time::Instant::now() + std::time::Duration::from_millis(wait);
        let mut i = 0;
        while std::time::Instant::now() < end {
            // A burst the proxy's own socket must drain (several per run).
            if i == 3 { for _ in 0..10 { broadcast(a, b"burst".as_ptr(), 5); } }
            i += 1;
            run(env);
            receive(a, on_event, on_other, 1 as P);
            receive(b, on_event, on_other, 2 as P);
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        // History is per socket: CCCC (joined, sent, left) is gone from it,
        // AAAA's burst is in it.
        println!("later client:");
        let _later = connect("later");
        std::thread::sleep(std::time::Duration::from_millis(200));
        println!("done");
    }
}

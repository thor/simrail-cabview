// Proxy libsimrailwasmruntime.dll: forwards every export to the original
// (libsimrailwasmruntime_orig.dll), taps all bus traffic by detouring the
// router's three send functions, and serves it on 127.0.0.1 together with an
// injection channel. Design and protocol: docs/bus-hook.md.
#![allow(non_snake_case, static_mut_refs)]
use std::ffi::c_void;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Mutex, Once, OnceLock};
use std::time::{Duration, Instant};

include!(concat!(env!("OUT_DIR"), "/names.rs"));

type P = *mut c_void;
extern "system" {
    fn GetModuleFileNameW(m: P, buf: *mut u16, n: u32) -> u32;
    fn LoadLibraryExW(name: *const u16, file: P, flags: u32) -> P;
    fn GetProcAddress(m: P, name: *const u8) -> usize;
    fn VirtualAlloc(addr: P, size: usize, kind: u32, protect: u32) -> P;
    fn VirtualProtect(addr: P, size: usize, protect: u32, old: *mut u32) -> i32;
    fn FlushInstructionCache(process: P, addr: P, size: usize) -> i32;
    fn GetCurrentProcess() -> P;
}

// ---- pass-through ----

// The original's export addresses, in NAMES order; the thunks jump through it.
static mut ORIG: [usize; NAMES.len()] = [0; NAMES.len()];
static mut ORIG_MODULE: usize = 0;

std::arch::global_asm!(include_str!(concat!(env!("OUT_DIR"), "/thunks.s")), orig = sym ORIG);
// The CRT calls DllMain by name; defined here so it is not exported.
std::arch::global_asm!(".globl DllMain", "DllMain:", " jmp {f}", f = sym dll_main);

// Load libsimrailwasmruntime_orig.dll from our own directory (its wasmtime.dll
// import resolves from there too) and resolve every export. Nothing else runs
// under the loader lock: hooks and the server start on the first bus call.
extern "system" fn dll_main(module: P, reason: u32, _: P) -> i32 {
    if reason != 1 { return 1; }
    let mut buf = [0u16; 1024];
    let n = unsafe { GetModuleFileNameW(module, buf.as_mut_ptr(), buf.len() as u32) } as usize;
    let path = String::from_utf16_lossy(&buf[..n]);
    let orig = format!("{}_orig.dll", &path[..path.rfind('.').unwrap_or(path.len())]);
    let w: Vec<u16> = orig.encode_utf16().chain([0]).collect();
    let m = unsafe { LoadLibraryExW(w.as_ptr(), std::ptr::null_mut(), 8 /* LOAD_WITH_ALTERED_SEARCH_PATH */) };
    if m.is_null() { return 0; }
    for (i, name) in NAMES.iter().enumerate() {
        let p = unsafe { GetProcAddress(m, format!("{name}\0").as_ptr()) };
        if p == 0 { return 0; }
        unsafe { ORIG[i] = p; }
    }
    unsafe { ORIG_MODULE = m as usize; }
    1
}

fn orig(name: &str) -> usize {
    let i = NAMES.iter().position(|n| n.strip_prefix("SimrailWasmRuntime_") == Some(name)).expect(name);
    unsafe { ORIG[i] }
}
macro_rules! call {
    ($name:literal, fn($($a:ty),*) $(-> $r:ty)?) => {
        unsafe { std::mem::transmute::<usize, extern "system" fn($($a),*) $(-> $r)?>(orig($name)) }
    };
}

// ---- state, log, records ----

struct Channel { name: String, core: usize, handle: usize, ours: usize }
struct State { channels: Vec<Channel>, instances: Vec<usize> }
static STATE: Mutex<State> = Mutex::new(State { channels: Vec::new(), instances: Vec::new() });
static CMDS: Mutex<Vec<String>> = Mutex::new(Vec::new());
static CLIENTS: Mutex<Vec<TcpStream>> = Mutex::new(Vec::new());
static TX: OnceLock<SyncSender<Vec<u8>>> = OnceLock::new();
static LOG: Mutex<Option<std::fs::File>> = Mutex::new(None);
static START: OnceLock<Instant> = OnceLock::new();
const INSTANCES: u8 = 255; // record socket id for instance announcements

fn ms() -> i64 { START.get_or_init(Instant::now).elapsed().as_millis() as i64 }

fn log(s: &str) {
    if let Some(f) = LOG.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        let _ = writeln!(f, "{:>9} {s}", ms());
    }
}

// SRTP record (src/tap.mjs): 'SRTP', u8 sock, u8 kind, u16 0, i64 ms, u64 peer, u32 len, data.
fn record(sock: u8, kind: u8, peer: u64, data: &[u8]) -> Vec<u8> {
    let mut r = Vec::with_capacity(28 + data.len());
    r.extend_from_slice(b"SRTP");
    r.extend_from_slice(&[sock, kind, 0, 0]);
    r.extend_from_slice(&ms().to_le_bytes());
    r.extend_from_slice(&peer.to_le_bytes());
    r.extend_from_slice(&(data.len() as u32).to_le_bytes());
    r.extend_from_slice(data);
    r
}

// Never blocks the caller: records are dropped while the queue is full.
fn emit(r: Vec<u8>) {
    if let Some(tx) = TX.get() { let _ = tx.try_send(r); }
}

fn channel_id(core: usize) -> Option<u8> {
    let st = STATE.lock().ok()?;
    st.channels.iter().position(|c| c.core == core).map(|i| i.min(254) as u8)
}

// What a newly connected client needs first: channel names and live instances.
fn snapshot() -> Vec<u8> {
    let st = STATE.lock().unwrap_or_else(|e| e.into_inner());
    let mut out = Vec::new();
    for (i, c) in st.channels.iter().enumerate() { out.extend(record(i.min(254) as u8, 8, 0, c.name.as_bytes())); }
    for (i, &h) in st.instances.iter().enumerate() { if h != 0 { out.extend(record(INSTANCES, 8, i as u64, b"instance")); } }
    out
}

// ---- server ----

fn serve() {
    let port = std::env::var("SIMRAIL_HOOK_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8765u16);
    let listener = match TcpListener::bind(("127.0.0.1", port)) {
        Ok(l) => l,
        Err(e) => return log(&format!("server: bind 127.0.0.1:{port} failed: {e}")),
    };
    log(&format!("server: listening on 127.0.0.1:{port}"));
    let (tx, rx) = sync_channel::<Vec<u8>>(65536);
    let _ = TX.set(tx);
    std::thread::spawn(move || {
        for r in rx {
            CLIENTS.lock().unwrap_or_else(|e| e.into_inner()).retain_mut(|c| c.write_all(&r).is_ok());
        }
    });
    for stream in listener.incoming().flatten() {
        let _ = stream.set_nodelay(true);
        let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
        let Ok(reader) = stream.try_clone() else { continue };
        let mut clients = CLIENTS.lock().unwrap_or_else(|e| e.into_inner());
        let mut s = stream;
        if s.write_all(&snapshot()).is_err() { continue; }
        clients.push(s);
        drop(clients);
        log("server: client connected");
        std::thread::spawn(move || {
            for line in BufReader::new(reader).lines().map_while(Result::ok) {
                let mut q = CMDS.lock().unwrap_or_else(|e| e.into_inner());
                if q.len() < 10000 { q.push(line); }
            }
        });
    }
}

// ---- router hooks ----

const PROLOGUE: [u8; 15] = [0x55, 0x41, 0x57, 0x41, 0x56, 0x41, 0x55, 0x41, 0x54, 0x56, 0x57, 0x53, 0x48, 0x81, 0xec];
const STOLEN: usize = 19; // the pushes + `sub rsp, imm32`: position-independent

static mut TRAMP: [usize; 3] = [0; 3]; // broadcast, broadcastTid, sendTo

fn image() -> (usize, usize) {
    unsafe {
        let base = ORIG_MODULE;
        let pe = base + *((base + 0x3c) as *const u32) as usize;
        (base, base + *((pe + 0x50) as *const u32) as usize) // SizeOfImage
    }
}

unsafe fn bytes<'a>(at: usize, n: usize) -> Option<&'a [u8]> {
    let (lo, hi) = image();
    (at >= lo && at + n <= hi).then(|| std::slice::from_raw_parts(at as *const u8, n))
}

// Targets of the `call rel32` instructions (E8 bytes, unvalidated) in [f, f+n).
unsafe fn calls(f: usize, n: usize) -> Vec<usize> {
    let Some(b) = bytes(f, n + 5) else { return vec![] };
    (0..n).filter(|&i| b[i] == 0xe8)
        .map(|i| (f + i + 5).wrapping_add_signed(i32::from_le_bytes(b[i + 1..i + 5].try_into().unwrap()) as isize))
        .filter(|&t| bytes(t, 1).is_some()).collect()
}

fn find(hay: &[u8], needle: &[u8]) -> bool { hay.windows(needle.len()).any(|w| w == needle) }

// Export -> locked dispatch (first call) -> socket wrapper (`mov rax,[rcx+8]`
// = router, `mov rdx,[rcx+0x18]` = sender peer) -> router core (prologue check).
unsafe fn locate(export: &str) -> Option<usize> {
    let mid = *calls(orig(export), 0x40).first()?;
    let wrapper = calls(mid, 0x200).into_iter().find(|&t| {
        bytes(t, 0x30).is_some_and(|b| b.starts_with(&[0x48, 0x83, 0xec, 0x38]) && find(b, &[0x48, 0x8b, 0x41, 0x08]) && find(b, &[0x48, 0x8b, 0x51, 0x18]))
    })?;
    calls(wrapper, 0x40).into_iter().find(|&t| bytes(t, PROLOGUE.len()) == Some(&PROLOGUE[..]))
}

unsafe fn detour(target: usize, hook: usize) -> Option<usize> {
    let tramp = VirtualAlloc(std::ptr::null_mut(), 64, 0x3000, 0x40) as *mut u8; // commit|reserve, RWX
    if tramp.is_null() { return None; }
    std::ptr::copy_nonoverlapping(target as *const u8, tramp, STOLEN);
    let mut jmp_back = vec![0xff, 0x25, 0, 0, 0, 0];
    jmp_back.extend_from_slice(&(target + STOLEN).to_le_bytes());
    std::ptr::copy_nonoverlapping(jmp_back.as_ptr(), tramp.add(STOLEN), jmp_back.len());
    let mut patch = vec![0xff, 0x25, 0, 0, 0, 0]; // jmp [rip+0]; dq hook
    patch.extend_from_slice(&hook.to_le_bytes());
    patch.resize(STOLEN, 0x90);
    let mut old = 0;
    if VirtualProtect(target as P, STOLEN, 0x40, &mut old) == 0 { return None; }
    std::ptr::copy_nonoverlapping(patch.as_ptr(), target as *mut u8, STOLEN);
    VirtualProtect(target as P, STOLEN, old, &mut old);
    FlushInstructionCache(GetCurrentProcess(), target as P, STOLEN);
    Some(tramp as usize)
}

unsafe fn install_hooks() {
    let names = ["BusSocket_broadcast", "BusSocket_broadcastTid", "BusSocket_sendTo"];
    let found: Vec<Option<usize>> = names.iter().map(|n| locate(n)).collect();
    let (base, _) = image();
    for (n, f) in names.iter().zip(&found) {
        log(&format!("hooks: {n} core at {}", f.map_or("not found".into(), |a| format!("rva {:#x}", a - base))));
    }
    let [Some(b), Some(t), Some(s)] = found[..] else { return log("hooks: pattern mismatch, staying pass-through") };
    if b == t || t == s || b == s { return log("hooks: cores not distinct, staying pass-through"); }
    let hooks = [hook_broadcast as *const () as usize, hook_broadcast_tid as *const () as usize, hook_send_to as *const () as usize];
    for (i, (&core, hook)) in [b, t, s].iter().zip(hooks).enumerate() {
        match detour(core, hook) {
            Some(tr) => TRAMP[i] = tr,
            None => return log("hooks: patching failed"),
        }
    }
    log("hooks: installed");
}

#[repr(C)]
struct Span { ptr: *const u8, len: usize }

// One record per message: sock = channel id, peer = sender {tag, index},
// data = u32 target (index for send_to, tag for broadcast_tid, 0) + payload.
fn tap(kind: u8, router: usize, sender: u64, target: u32, span: *const Span) {
    let _ = catch_unwind(AssertUnwindSafe(|| unsafe {
        if TX.get().is_none() || span.is_null() || (*span).len > 1 << 24 { return; }
        let payload = if (*span).len == 0 { &[][..] } else { std::slice::from_raw_parts((*span).ptr, (*span).len) };
        let mut data = target.to_le_bytes().to_vec();
        data.extend_from_slice(payload);
        emit(record(channel_id(router).unwrap_or(254), kind, sender, &data));
    }));
}

unsafe extern "system" fn hook_broadcast(router: usize, sender: u64, span: *const Span) -> usize {
    tap(6, router, sender, 0, span);
    std::mem::transmute::<usize, unsafe extern "system" fn(usize, u64, *const Span) -> usize>(TRAMP[0])(router, sender, span)
}
unsafe extern "system" fn hook_broadcast_tid(router: usize, sender: u64, tag: u32, span: *const Span) -> usize {
    tap(7, router, sender, tag, span);
    std::mem::transmute::<usize, unsafe extern "system" fn(usize, u64, u32, *const Span) -> usize>(TRAMP[1])(router, sender, tag, span)
}
unsafe extern "system" fn hook_send_to(router: usize, sender: u64, index: u32, span: *const Span) -> usize {
    tap(5, router, sender, index, span);
    std::mem::transmute::<usize, unsafe extern "system" fn(usize, u64, u32, *const Span) -> usize>(TRAMP[2])(router, sender, index, span)
}

// ---- implemented exports ----

fn init() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let _ = catch_unwind(|| {
            let path = std::env::var("SIMRAIL_HOOK_LOG")
                .unwrap_or_else(|_| format!("{}\\simrail-hook.log", std::env::var("TEMP").unwrap_or(".".into())));
            *LOG.lock().unwrap() = std::fs::OpenOptions::new().create(true).append(true).open(path).ok();
            log("proxy: first bus call");
            unsafe { install_hooks() };
            std::thread::spawn(serve);
        });
    });
}

// Observe after the original ran; a panic here never reaches the game.
fn observe(f: impl FnOnce()) { let _ = catch_unwind(AssertUnwindSafe(f)); }

fn tag_name(t: u32) -> String { String::from_utf8_lossy(&t.to_be_bytes()).into_owned() }

#[no_mangle]
extern "system" fn SimrailWasmRuntime_ExecutionEnvironment_createBus(env: P) -> P {
    init();
    let r = call!("ExecutionEnvironment_createBus", fn(P) -> P)(env);
    observe(|| log(&format!("createBus env={env:?} -> router {r:?}")));
    r
}

#[no_mangle]
extern "system" fn SimrailWasmRuntime_BusNamespace_add(ns: P, name: *const u8, len: usize, router: P) {
    init();
    call!("BusNamespace_add", fn(P, *const u8, usize, P))(ns, name, len, router);
    // catch_unwind can't catch an access violation: check pointers first.
    if router.is_null() || name.is_null() { return; }
    observe(|| unsafe {
        let name = String::from_utf8_lossy(std::slice::from_raw_parts(name, len)).into_owned();
        let core = *((router as usize + 0x10) as *const usize); // router handle: {ctx, refcount, core}
        log(&format!("channel {name:?} router={router:?} core={core:#x}"));
        let mut st = STATE.lock().unwrap();
        let i = match st.channels.iter().position(|c| c.core == core) {
            Some(i) => { st.channels[i] = Channel { name: name.clone(), core, handle: router as usize, ours: 0 }; i }
            None => { st.channels.push(Channel { name: name.clone(), core, handle: router as usize, ours: 0 }); st.channels.len() - 1 }
        };
        drop(st);
        emit(record(i.min(254) as u8, 8, 0, name.as_bytes()));
    });
}

#[no_mangle]
extern "system" fn SimrailWasmRuntime_BusRouter__destroy(router: P) {
    observe(|| {
        let mut st = STATE.lock().unwrap();
        for c in st.channels.iter_mut().filter(|c| c.handle == router as usize) {
            c.handle = 0;
            log(&format!("channel {:?}: router handle destroyed", c.name));
        }
    });
    call!("BusRouter__destroy", fn(P))(router)
}

#[no_mangle]
extern "system" fn SimrailWasmRuntime_BusRouter_createSocket(router: P, tag: u32) -> P {
    init();
    let s = call!("BusRouter_createSocket", fn(P, u32) -> P)(router, tag);
    if s.is_null() { return s; }
    observe(|| unsafe {
        // socket handle: {ctx, refcount, socket}; socket +0x18 = peer {tag, index}
        let peer = *((*((s as usize + 0x10) as *const usize) + 0x18) as *const u64);
        log(&format!("unity socket {} index {} on router {router:?}", tag_name(tag), peer >> 32));
    });
    s
}

#[no_mangle]
extern "system" fn SimrailWasmRuntime_ExecutionEnvironment_instantiate(env: P, a: P, b: P, c: P, d: P) -> P {
    init();
    let inst = call!("ExecutionEnvironment_instantiate", fn(P, P, P, P, P) -> P)(env, a, b, c, d);
    observe(|| {
        let mut st = STATE.lock().unwrap();
        st.instances.push(inst as usize);
        let id = st.instances.len() - 1;
        drop(st);
        log(&format!("instance {id} = {inst:?}"));
        emit(record(INSTANCES, 8, id as u64, b"instance"));
    });
    inst
}

#[no_mangle]
extern "system" fn SimrailWasmRuntime_Instance__destroy(inst: P) {
    observe(|| {
        let mut st = STATE.lock().unwrap();
        if let Some(i) = st.instances.iter().position(|&h| h == inst as usize) {
            st.instances[i] = 0;
            drop(st);
            log(&format!("instance {i} destroyed"));
            emit(record(INSTANCES, 2, i as u64, b""));
        }
    });
    call!("Instance__destroy", fn(P))(inst)
}

// The game thread's drain point: queued commands run before the original.
#[no_mangle]
extern "system" fn SimrailWasmRuntime_ExecutionEnvironment_run(env: P) -> u64 {
    init();
    observe(|| {
        let cmds = std::mem::take(&mut *CMDS.lock().unwrap());
        for c in cmds {
            if let Err(e) = command(&c) { log(&format!("command {c:?}: {e}")); }
        }
        drain_ours();
    });
    call!("ExecutionEnvironment_run", fn(P) -> u64)(env)
}

// Our sockets get every broadcast too; nobody reads them (the tap already has
// the traffic), so empty their queues or they grow for the whole session.
// BusSocket_receive hands over at most one queued event per run() (a second
// call in the same frame delivers nothing; verified with the harness), and an
// unfulfilled call leaves a waiter that a later event completes, so the
// callbacks must stay valid forever: static no-ops.
// shortcut: one event per run() per socket; a channel that broadcasts faster
// than run() is called still grows our queue: `leave` frees it.
extern "system" fn on_event(_: P, _: u32, _: u32, _: u32, _: *const u8, _: usize) {}
extern "system" fn on_other(_: P) {}

fn drain_ours() {
    let ours: Vec<usize> = STATE.lock().unwrap().channels.iter().map(|c| c.ours).filter(|&s| s != 0).collect();
    for s in ours {
        call!("BusSocket_receive", fn(usize, extern "system" fn(P, u32, u32, u32, *const u8, usize), extern "system" fn(P), P))(s, on_event, on_other, std::ptr::null_mut());
    }
}

// ---- commands ----

fn parse_tag(s: &str) -> Result<u32, String> {
    match s.strip_prefix("0x") {
        Some(h) => u32::from_str_radix(h, 16).map_err(|e| e.to_string()),
        None if s.len() == 4 => Ok(u32::from_be_bytes(s.as_bytes().try_into().unwrap())),
        None => Err(format!("tag {s:?}: 4 chars or 0x hex")),
    }
}

fn hex(s: &str) -> Result<Vec<u8>, String> {
    if s.len() % 2 != 0 { return Err("odd hex length".into()); }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).map_err(|e| e.to_string())).collect()
}

//   join <channel> <tag>                  our socket on that channel
//   send <channel> <index|tag|all> <hex>  sendTo / broadcastTid / broadcast
//   leave <channel>                       drop our socket (BusSocket__destroy)
//   input <instance> <type> <x> <y>       Instance_injectInput
fn command(line: &str) -> Result<(), String> {
    let w: Vec<&str> = line.split_whitespace().collect();
    match w[..] {
        ["join", ch, tag] => {
            let tag = parse_tag(tag)?;
            let handle = {
                let st = STATE.lock().unwrap();
                let c = st.channels.iter().find(|c| c.name == ch).ok_or("no such channel")?;
                if c.ours != 0 { return Err("already joined".into()); }
                if c.handle == 0 { return Err("channel's router is gone".into()); }
                c.handle
            };
            let s = call!("BusRouter_createSocket", fn(P, u32) -> P)(handle as P, tag);
            let mut st = STATE.lock().unwrap();
            if let Some(c) = st.channels.iter_mut().find(|c| c.name == ch) { c.ours = s as usize; }
            log(&format!("joined {ch} as {}", tag_name(tag)));
            Ok(())
        }
        ["send", ch, target, data] => {
            let data = hex(data)?;
            let s = STATE.lock().unwrap().channels.iter().find(|c| c.name == ch && c.ours != 0).map(|c| c.ours).ok_or("join the channel first")?;
            if target == "all" {
                call!("BusSocket_broadcast", fn(usize, *const u8, usize))(s, data.as_ptr(), data.len());
            } else if let Ok(i) = target.parse::<u32>() {
                call!("BusSocket_sendTo", fn(usize, u32, *const u8, usize))(s, i, data.as_ptr(), data.len());
            } else {
                call!("BusSocket_broadcastTid", fn(usize, u32, *const u8, usize))(s, parse_tag(target)?, data.as_ptr(), data.len());
            }
            Ok(())
        }
        ["leave", ch] => {
            let s = {
                let mut st = STATE.lock().unwrap();
                let c = st.channels.iter_mut().find(|c| c.name == ch && c.ours != 0).ok_or("not joined")?;
                std::mem::take(&mut c.ours)
            };
            call!("BusSocket__destroy", fn(usize))(s);
            log(&format!("left {ch}"));
            Ok(())
        }
        ["input", id, kind, x, y] => {
            let id: usize = id.parse().map_err(|_| "instance id")?;
            let inst = STATE.lock().unwrap().instances.get(id).copied().filter(|&h| h != 0).ok_or("no such instance")?;
            let (kind, x, y) = (kind.parse::<u32>().map_err(|_| "type")?, x.parse::<f32>().map_err(|_| "x")?, y.parse::<f32>().map_err(|_| "y")?);
            call!("Instance_injectInput", fn(usize, u32, f32, f32))(inst, kind, x, y);
            Ok(())
        }
        _ => Err("unknown command".into()),
    }
}

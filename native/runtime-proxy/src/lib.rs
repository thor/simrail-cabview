// Proxy libsimrailwasmruntime.dll: forwards every export to the original
// (libsimrailwasmruntime_orig.dll), taps all bus traffic by detouring the
// router's three send functions, and serves it on 127.0.0.1 together with an
// injection channel. Design and protocol: docs/bus-hook.md.
// Injected mode: loaded under any other name (simrail-hook.exe copies it to
// simrail_hook.dll), it detours the loaded runtime's exports instead.
#![allow(non_snake_case, static_mut_refs)]
use std::ffi::c_void;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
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
    fn GetModuleHandleW(name: *const u16) -> P;
}

// ---- pass-through ----

// The original's export addresses, in NAMES order; the thunks jump through it.
// Injected mode: the 9 implemented exports' slots hold their trampolines.
static mut ORIG: [usize; NAMES.len()] = [0; NAMES.len()];
static mut ORIG_MODULE: usize = 0;
static mut INJECTED: bool = false;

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
    // Injected: simrail_hook_start (called by the injector) does the rest.
    if !path.rsplit('\\').next().unwrap_or("").eq_ignore_ascii_case("libsimrailwasmruntime.dll") {
        unsafe { INJECTED = true; }
        return 1;
    }
    let orig = format!("{}_orig.dll", &path[..path.rfind('.').unwrap_or(path.len())]);
    let m = unsafe { LoadLibraryExW(wide(&orig).as_ptr(), std::ptr::null_mut(), 8 /* LOAD_WITH_ALTERED_SEARCH_PATH */) };
    unsafe { resolve(m) as i32 }
}

fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain([0]).collect() }

unsafe fn resolve(m: P) -> bool {
    if m.is_null() { return false; }
    for (i, name) in NAMES.iter().enumerate() {
        let p = GetProcAddress(m, format!("{name}\0").as_ptr());
        if p == 0 { return false; }
        ORIG[i] = p;
    }
    ORIG_MODULE = m as usize;
    true
}

// Injected mode's entry, run by simrail-hook.exe in a thread of its own after
// LoadLibrary returned (so not under the loader lock). Hooks the runtime now
// if it is loaded, else from a loader notification when the game loads it:
// that runs inside the game's LoadLibrary, so before its first export call
// (Mono binds a DllImport on first use and calls it at once, faster than any
// polling).
#[no_mangle]
extern "system" fn simrail_hook_start(_: P) -> u32 {
    if unsafe { !INJECTED || ORIG_MODULE != 0 } { return 1; }
    // The injector calls start on every inject, also when the DLL was already
    // loaded (an injector killed between LoadLibraryW and start left it idle).
    static STARTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if STARTED.swap(true, std::sync::atomic::Ordering::SeqCst) { return 0; }
    open_log();
    let reg = unsafe { GetProcAddress(GetModuleHandleW(wide("ntdll.dll").as_ptr()), c"LdrRegisterDllNotification".as_ptr().cast()) };
    let mut cookie = std::ptr::null_mut();
    // Registered first, then checked: a load in between is seen by one or both (HOOKED).
    let registered = reg != 0 && unsafe {
        std::mem::transmute::<usize, extern "system" fn(u32, unsafe extern "system" fn(u32, *const DllNotification, P), P, *mut P) -> i32>(reg)(0, on_dll_load, std::ptr::null_mut(), &mut cookie)
    } == 0;
    let m = unsafe { GetModuleHandleW(wide(RUNTIME).as_ptr()) };
    // Already loaded: the game made its first buses, instances and start-up
    // messages (schema, setSerie) without us; the hello says so.
    if !m.is_null() { LATE.store(true, std::sync::atomic::Ordering::SeqCst); return hook_runtime(m); }
    if !registered { log("injected: LdrRegisterDllNotification failed, not hooking"); return 3; }
    log("injected: waiting for libsimrailwasmruntime.dll");
    0
}

const RUNTIME: &str = "libsimrailwasmruntime.dll";
static HOOKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static LATE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[repr(C)]
struct UnicodeString { len: u16, max: u16, buf: *const u16 }
#[repr(C)]
struct DllNotification { flags: u32, full_name: *const UnicodeString, base_name: *const UnicodeString, base: P, size: u32 }

// Under the loader lock, on the game thread loading the DLL, after it is mapped.
unsafe extern "system" fn on_dll_load(reason: u32, data: *const DllNotification, _: P) {
    if reason != 1 || data.is_null() { return; } // 1 = loaded
    let _ = catch_unwind(|| {
        let s = &*(*data).base_name;
        if String::from_utf16_lossy(std::slice::from_raw_parts(s.buf, s.len as usize / 2)).eq_ignore_ascii_case(RUNTIME) {
            hook_runtime((*data).base);
        }
    });
}

fn hook_runtime(m: P) -> u32 {
    if HOOKED.swap(true, std::sync::atomic::Ordering::SeqCst) { return 0; }
    if !unsafe { resolve(m) } { log("injected: runtime lacks an export, not hooking"); return 2; }
    log(&format!("injected: runtime at {m:?}"));
    init();
    0
}

fn index(name: &str) -> usize {
    NAMES.iter().position(|n| n.strip_prefix("SimrailWasmRuntime_") == Some(name)).expect(name)
}
fn orig(name: &str) -> usize { unsafe { ORIG[index(name)] } }
macro_rules! call {
    ($name:literal, fn($($a:ty),*) $(-> $r:ty)?) => {
        unsafe { std::mem::transmute::<usize, extern "system" fn($($a),*) $(-> $r)?>(orig($name)) }
    };
}

// ---- state, log, records ----

// env: the ExecutionEnvironment that created the router (0 if unknown), the
// open record's peer. buses: router handle -> env, from createBus.
struct Channel { name: String, core: usize, handle: usize, ours: usize, env: usize }
// An instance: its handle (0 once destroyed), module name ("?" if its module
// was made before we attached) and ExecutionEnvironment; frame: FRAMES at its
// latest Instance_requestFrame (0: none yet).
struct Instance { handle: usize, module: String, env: usize, frame: u64 }
static FRAMES: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
// modules: module handle -> name, from createModule.
struct State { channels: Vec<Channel>, instances: Vec<Instance>, buses: Vec<(usize, usize)>, modules: Vec<(usize, String)> }
static STATE: Mutex<State> = Mutex::new(State { channels: Vec::new(), instances: Vec::new(), buses: Vec::new(), modules: Vec::new() });
static CMDS: Mutex<Vec<String>> = Mutex::new(Vec::new());
// `tap` commands, one at a time (tap_step); runs: run() calls of its environment
// so far; hold: ms to hold the press (0: TAP_HOLD runs); pressed: ms() at the press.
struct Tap { handle: usize, env: usize, x: f32, y: f32, hold: i64, runs: u32, pressed: i64 }
static TAPS: Mutex<std::collections::VecDeque<Tap>> = Mutex::new(std::collections::VecDeque::new());
// To the writer thread: records in order, and new clients at their place among them.
enum Out { Rec(Vec<u8>), Client(TcpStream) }
static TX: OnceLock<SyncSender<Out>> = OnceLock::new();
static LOG: Mutex<Option<std::fs::File>> = Mutex::new(None);
static START: OnceLock<Instant> = OnceLock::new();
const INSTANCES: u8 = 255; // record socket id for instance announcements
const JOINED: u8 = 10; // a socket joined a channel (peer = its {tag, index})
const LEFT: u8 = 11;
// Send records kept per sending socket for late clients (schema, start-up
// commands): 36wed's io schema alone is a 64 KiB message, its snapshots 8 KiB.
const SOCKET_HEAD: usize = 128 << 10;
const HISTORY: usize = 32 << 20; // all sockets together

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
    if let Some(tx) = TX.get() { let _ = tx.try_send(Out::Rec(r)); }
}

fn channel_id(core: usize) -> u8 {
    let mut st = STATE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(i) = st.channels.iter().position(|c| c.core == core) { return i.min(254) as u8; }
    // Named before we attached (injected late): called by its router core
    // until a BusNamespace_add names it; no handle, so no `join`.
    let name = format!("?{core:#x}");
    st.channels.push(Channel { name: name.clone(), core, handle: 0, ours: 0, env: 0 });
    let i = (st.channels.len() - 1).min(254) as u8;
    drop(st);
    emit(record(i, 8, 0, name.as_bytes()));
    i
}

// What a newly connected client needs first: a hello (instance socket, data
// "hook", or "hook late" if injected after the runtime was loaded; peer = our
// pid: clients check they reached a hook), channel names and live instances.
fn snapshot() -> Vec<u8> {
    let st = STATE.lock().unwrap_or_else(|e| e.into_inner());
    let hello: &[u8] = if LATE.load(std::sync::atomic::Ordering::SeqCst) { b"hook late" } else { b"hook" };
    let mut out = record(INSTANCES, 8, std::process::id() as u64, hello);
    for (i, c) in st.channels.iter().enumerate() { out.extend(record(i.min(254) as u8, 8, c.env as u64, c.name.as_bytes())); }
    for (i, inst) in st.instances.iter().enumerate() { if inst.handle != 0 { out.extend(instance_record(i, inst)); } }
    out
}

// `instance <module> 0x<env>` (older DLLs: just `instance`).
fn instance_record(id: usize, i: &Instance) -> Vec<u8> {
    record(INSTANCES, 8, id as u64, format!("instance {} {:#x}", i.module, i.env).as_bytes())
}

// The module's name from the path createModule got: its file name without `.wasm`.
fn module_name(path: &str) -> String {
    let file = path.rsplit(['/', '\\']).next().unwrap_or(path);
    file.strip_suffix(".wasm").unwrap_or(file).to_string()
}

// ---- server ----

// The preferred port (SIMRAIL_HOOK_PORT, 8765), the next 9, then any free one;
// the chosen port is published in %TEMP%\simrail-hook-<pid>.json for clients
// (src/node/hook_discovery.mjs).
fn serve() {
    let pref = std::env::var("SIMRAIL_HOOK_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8765u16);
    let Some(listener) = (0..10).map(|i| pref.saturating_add(i)).chain([0]).find_map(|p| {
        TcpListener::bind(("127.0.0.1", p)).map_err(|e| log(&format!("server: bind 127.0.0.1:{p} failed: {e}"))).ok()
    }) else { return log("server: no port to listen on, not serving") };
    let port = listener.local_addr().map_or(0, |a| a.port());
    let pid = std::process::id();
    let file = format!("{}\\simrail-hook-{pid}.json", std::env::var("TEMP").unwrap_or(".".into()));
    let published = std::fs::write(&file, format!("{{\"pid\":{pid},\"port\":{port}}}"));
    log(&format!("server: listening on 127.0.0.1:{port}, {}", published.map_or_else(|e| format!("not published: {file}: {e}"), |_| format!("published in {file}"))));
    let Some(tx) = TX.get() else { return };
    for stream in listener.incoming().flatten() {
        let _ = stream.set_nodelay(true);
        let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
        let Ok(reader) = stream.try_clone() else { continue };
        if tx.send(Out::Client(stream)).is_err() { break; }
        std::thread::spawn(move || {
            for line in BufReader::new(reader).lines().map_while(Result::ok) {
                let mut q = CMDS.lock().unwrap_or_else(|e| e.into_inner());
                if q.len() < 10000 { q.push(line); }
            }
        });
    }
}

// Sends every record to every client, and keeps per channel what a late
// client missed: the join records of the sockets on it now and the first
// SOCKET_HEAD bytes of each sending socket's sends (also of one whose join
// came before we attached), dropped at its leave, in arrival order. A new
// client gets the snapshot, then that history between `history` and `live`
// markers (original timers), then live records; being on this thread,
// nothing is missed or sent twice in between.
fn write_loop(rx: Receiver<Out>) {
    let mut clients: Vec<TcpStream> = Vec::new();
    let mut hist = vec![Vec::<(u64, Vec<u8>)>::new(); 255]; // (peer, record)
    let mut kept = std::collections::HashMap::<(usize, u64), usize>::new(); // send bytes per socket
    let mut total = 0;
    for m in rx {
        match m {
            Out::Client(mut s) => {
                let mut out = snapshot();
                out.extend(record(INSTANCES, 8, 0, b"history"));
                for (_, r) in hist.iter().flatten() { out.extend(r); }
                out.extend(record(INSTANCES, 8, 0, b"live"));
                if s.write_all(&out).is_ok() { clients.push(s); log("server: client connected"); }
            }
            Out::Rec(r) => {
                let ch = r[4] as usize;
                let peer = u64::from_le_bytes(r[16..24].try_into().unwrap());
                if ch < 255 {
                    match r[5] {
                        // A new router at a reused id: sends start over; members leave on their own.
                        8 => {
                            hist[ch].retain(|(_, j)| j[5] == JOINED);
                            kept.retain(|k, n| if k.0 == ch { total -= *n; false } else { true });
                        }
                        5..=7 => {
                            let n = kept.entry((ch, peer)).or_default();
                            if *n + r.len() <= SOCKET_HEAD && total + r.len() <= HISTORY {
                                *n += r.len();
                                total += r.len();
                                hist[ch].push((peer, r.clone()));
                            }
                        }
                        JOINED => hist[ch].push((peer, r.clone())),
                        LEFT => {
                            hist[ch].retain(|(p, _)| *p != peer);
                            total -= kept.remove(&(ch, peer)).unwrap_or(0);
                        }
                        _ => {}
                    }
                }
                clients.retain_mut(|c| c.write_all(&r).is_ok());
            }
        }
    }
}

// ---- router hooks ----

const PROLOGUE: [u8; 15] = [0x55, 0x41, 0x57, 0x41, 0x56, 0x41, 0x55, 0x41, 0x54, 0x56, 0x57, 0x53, 0x48, 0x81, 0xec];

static mut TRAMP: [usize; 5] = [0; 5]; // broadcast, broadcastTid, sendTo, join, leave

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

// Length of one instruction, and the offset of its rip-relative disp32 if any.
// Only the forms the runtime's prologues use; anything else: don't hook.
fn insn(b: &[u8]) -> Option<(usize, Option<usize>)> {
    Some(match b {
        [0x50..=0x57, ..] => (1, None),                                    // push r
        [0x41, 0x50..=0x57, ..] => (2, None),                              // push r8-r15
        [0x48, 0x83, 0xec, ..] => (4, None),                               // sub rsp, imm8
        [0x48, 0x81, 0xec, ..] => (7, None),                               // sub rsp, imm32
        [0x48 | 0x4c, 0x8b, m, ..] if m & 0xc7 == 0x05 => (7, Some(3)),    // mov r64, [rip+d32]
        [0x48 | 0x4c, 0x89, m, 0x24, ..] if m & 0xc7 == 0x44 => (5, None), // mov [rsp+d8], r64 (createModule)
        [0x48 | 0x49 | 0x4c | 0x4d, 0x89 | 0x8b, m, ..] if m >> 6 == 3 => (3, None), // mov r64, r64
        _ => return None,
    })
}

fn jmp_abs(to: usize) -> Vec<u8> { [&[0xff, 0x25, 0, 0, 0, 0][..], &to.to_le_bytes()].concat() } // jmp [rip+0]; dq to

// Code memory within rel32 reach of the runtime: our stubs and trampolines.
static mut NEAR: (usize, usize) = (0, 0); // next free, end
unsafe fn near(n: usize) -> Option<usize> {
    if NEAR.0 == 0 || NEAR.0 + n > NEAR.1 {
        let (base, _) = image();
        let mut a = base & !0xffff;
        loop {
            a = a.checked_sub(0x10000)?;
            if base - a > 0x7000_0000 { return None; }
            let p = VirtualAlloc(a as P, 0x1000, 0x3000, 0x40) as usize; // commit|reserve, RWX
            if p != 0 { NEAR = (p, p + 0x1000); break; }
        }
    }
    NEAR.0 += n;
    Some(NEAR.0 - n)
}

// Patch `jmp rel32` at target to a stub `jmp hook`. The original stays callable
// through the trampoline (the stolen instructions, then back), stored in
// *slot before the patch, so a hook that runs at once can call it.
// shortcut: the 5-byte write isn't atomic against a thread executing those
// bytes; inject before the runtime loads (`--wait`) to rule that out.
unsafe fn detour(target: usize, hook: usize, slot: *mut usize) -> bool {
    let Some(code) = bytes(target, 32) else { return false };
    let Some(stub) = near(64) else { return false };
    let tramp = stub + 14;
    let (mut t, mut n) = (Vec::new(), 0);
    if code[0] == 0xe9 {
        // The export is a jmp: the original is its target.
        n = 5;
        t = jmp_abs((target + 5).wrapping_add_signed(i32::from_le_bytes(code[1..5].try_into().unwrap()) as isize));
    } else {
        while n < 5 {
            let Some((len, rip)) = insn(&code[n..]) else { return false };
            let mut i = code[n..n + len].to_vec();
            if let Some(o) = rip {
                let abs = (target + n + len) as i64 + i32::from_le_bytes(i[o..o + 4].try_into().unwrap()) as i64;
                let Ok(d) = i32::try_from(abs - (tramp + t.len() + len) as i64) else { return false };
                i[o..o + 4].copy_from_slice(&d.to_le_bytes());
            }
            t.extend(i);
            n += len;
        }
        t.extend(jmp_abs(target + n));
    }
    let code = [jmp_abs(hook), t].concat();
    std::ptr::copy_nonoverlapping(code.as_ptr(), stub as *mut u8, code.len());
    *slot = tramp;
    let mut patch = vec![0xe9];
    patch.extend_from_slice(&((stub as i64 - (target + 5) as i64) as i32).to_le_bytes());
    patch.resize(n, 0x90);
    let mut old = 0;
    if VirtualProtect(target as P, n, 0x40, &mut old) == 0 { return false; }
    std::ptr::copy_nonoverlapping(patch.as_ptr(), target as *mut u8, n);
    VirtualProtect(target as P, n, old, &mut old);
    FlushInstructionCache(GetCurrentProcess(), target as P, n);
    true
}

// Injected mode: Unity calls the runtime's exports directly, so detour the 9
// we implement; our bodies call the originals through their trampolines.
unsafe fn hook_exports() {
    let ours: [(&str, usize); 9] = [
        ("Instance_requestFrame", SimrailWasmRuntime_Instance_requestFrame as *const () as usize),
        ("ExecutionEngine_createModule", SimrailWasmRuntime_ExecutionEngine_createModule as *const () as usize),
        ("ExecutionEnvironment_createBus", SimrailWasmRuntime_ExecutionEnvironment_createBus as *const () as usize),
        ("BusNamespace_add", SimrailWasmRuntime_BusNamespace_add as *const () as usize),
        ("BusRouter__destroy", SimrailWasmRuntime_BusRouter__destroy as *const () as usize),
        ("BusRouter_createSocket", SimrailWasmRuntime_BusRouter_createSocket as *const () as usize),
        ("ExecutionEnvironment_instantiate", SimrailWasmRuntime_ExecutionEnvironment_instantiate as *const () as usize),
        ("Instance__destroy", SimrailWasmRuntime_Instance__destroy as *const () as usize),
        ("ExecutionEnvironment_run", SimrailWasmRuntime_ExecutionEnvironment_run as *const () as usize),
    ];
    for (name, f) in ours {
        let slot = std::ptr::addr_of_mut!(ORIG[index(name)]);
        if !detour(*slot, f, slot) { log(&format!("exports: {name}: unknown prologue, not hooked")); }
    }
    log("exports: hooked");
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
        if !detour(core, hook, std::ptr::addr_of_mut!(TRAMP[i])) { return log("hooks: patching failed"); }
    }
    log("hooks: installed");
    // Joins and leaves of every socket, Unity's and the modules': the router
    // core's join, from BusRouter_createSocket (its locked dispatch's call with
    // the core prologue; the modules' socket import calls it too), and its
    // leave, from BusSocket__destroy (release -> socket destructor, `mov
    // rcx,[rcx+8]; mov rdx,[rsi+0x18]; call leave`; the virtual destructor too).
    let join = calls(orig("BusRouter_createSocket"), 0x40).first()
        .and_then(|&mid| calls(mid, 0x200).into_iter().find(|&t| bytes(t, PROLOGUE.len()) == Some(&PROLOGUE[..])));
    let leave = calls(orig("BusSocket__destroy"), 0x40).first().and_then(|&rel| calls(rel, 0x80).into_iter().find_map(|t| {
        let b = bytes(t, 0x30)?;
        let i = b.windows(9).position(|w| w == [0x48, 0x8b, 0x49, 0x08, 0x48, 0x8b, 0x56, 0x18, 0xe8])?;
        calls(t + i + 8, 1).first().copied()
    }));
    for (n, f) in [("join", join), ("leave", leave)] {
        log(&format!("hooks: {n} core at {}", f.map_or("not found".into(), |a| format!("rva {:#x}", a - base))));
    }
    let (Some(j), Some(l)) = (join, leave) else { return log("hooks: no join/leave records") };
    if [b, t, s].contains(&j) || [b, t, s].contains(&l) || j == l { return log("hooks: join/leave cores not distinct, no join/leave records"); }
    if !detour(j, hook_join as *const () as usize, std::ptr::addr_of_mut!(TRAMP[3]))
        || !detour(l, hook_leave as *const () as usize, std::ptr::addr_of_mut!(TRAMP[4])) {
        return log("hooks: join/leave patching failed");
    }
    log("hooks: join/leave installed");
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
        emit(record(channel_id(router), kind, sender, &data));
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

// One record per join / leave: sock = channel id, peer = the socket's {tag, index}, no data.
fn member(kind: u8, router: usize, peer: u64) {
    let _ = catch_unwind(|| if TX.get().is_some() { emit(record(channel_id(router), kind, peer, &[])) });
}
// RE: join(core, out: *socket, tag) gives the new socket (+0x18 = peer);
// leave(core, peer). Extra registers are passed through unread.
unsafe extern "system" fn hook_join(router: usize, out: *const usize, tag: u32, r9: usize) -> usize {
    let r = std::mem::transmute::<usize, unsafe extern "system" fn(usize, *const usize, u32, usize) -> usize>(TRAMP[3])(router, out, tag, r9);
    if !out.is_null() && *out != 0 { member(JOINED, router, *((*out + 0x18) as *const u64)); }
    r
}
unsafe extern "system" fn hook_leave(router: usize, peer: u64, r8: usize, r9: usize) -> usize {
    member(LEFT, router, peer);
    std::mem::transmute::<usize, unsafe extern "system" fn(usize, u64, usize, usize) -> usize>(TRAMP[4])(router, peer, r8, r9)
}

// ---- implemented exports ----

fn init() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let _ = catch_unwind(|| {
            open_log();
            log(if unsafe { INJECTED } { "injected: hooking" } else { "proxy: first bus call" });
            // The queue exists before the hooks, so joins made while the
            // server binds its port are kept for clients.
            let (tx, rx) = sync_channel::<Out>(65536);
            let _ = TX.set(tx);
            std::thread::spawn(move || write_loop(rx));
            unsafe { install_hooks() };
            if unsafe { INJECTED } { unsafe { hook_exports() }; }
            std::thread::spawn(serve);
        });
    });
}

fn open_log() {
    let mut f = LOG.lock().unwrap_or_else(|e| e.into_inner());
    if f.is_some() { return; }
    let path = std::env::var("SIMRAIL_HOOK_LOG")
        .unwrap_or_else(|_| format!("{}\\simrail-hook.log", std::env::var("TEMP").unwrap_or(".".into())));
    *f = std::fs::OpenOptions::new().create(true).append(true).open(path).ok();
}

// Observe after the original ran; a panic here never reaches the game.
fn observe(f: impl FnOnce()) { let _ = catch_unwind(AssertUnwindSafe(f)); }

fn tag_name(t: u32) -> String { String::from_utf8_lossy(&t.to_be_bytes()).into_owned() }

#[no_mangle]
extern "system" fn SimrailWasmRuntime_ExecutionEnvironment_createBus(env: P) -> P {
    init();
    let r = call!("ExecutionEnvironment_createBus", fn(P) -> P)(env);
    observe(|| {
        log(&format!("createBus env={env:?} -> router {r:?}"));
        STATE.lock().unwrap().buses.push((r as usize, env as usize));
    });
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
        let env = st.buses.iter().find(|b| b.0 == router as usize).map_or(0, |b| b.1);
        let ch = Channel { name: name.clone(), core, handle: router as usize, ours: 0, env };
        let i = match st.channels.iter().position(|c| c.core == core) {
            Some(i) => { st.channels[i] = ch; i }
            None => { st.channels.push(ch); st.channels.len() - 1 }
        };
        drop(st);
        emit(record(i.min(254) as u8, 8, env as u64, name.as_bytes()));
    });
}

#[no_mangle]
extern "system" fn SimrailWasmRuntime_BusRouter__destroy(router: P) {
    observe(|| {
        let mut st = STATE.lock().unwrap();
        st.buses.retain(|b| b.0 != router as usize);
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

// RE: createModule(engine, path, len) loads `<path>.dll` (precompiled) if it
// exists, else reads the file at `path` and compiles it: the runtime reads the
// game's wasm itself, by path.
#[no_mangle]
extern "system" fn SimrailWasmRuntime_ExecutionEngine_createModule(engine: P, path: *const u8, len: usize) -> P {
    init();
    let m = call!("ExecutionEngine_createModule", fn(P, *const u8, usize) -> P)(engine, path, len);
    if m.is_null() || path.is_null() { return m; }
    observe(|| unsafe {
        let path = String::from_utf8_lossy(std::slice::from_raw_parts(path, len)).into_owned();
        let name = module_name(&path);
        log(&format!("module {name} = {m:?} ({path})"));
        let mut st = STATE.lock().unwrap();
        st.modules.retain(|x| x.0 != m as usize); // a freed handle reused
        st.modules.push((m as usize, name));
    });
    m
}

#[no_mangle]
extern "system" fn SimrailWasmRuntime_ExecutionEnvironment_instantiate(env: P, module: P, b: P, c: P, d: P) -> P {
    init();
    let inst = call!("ExecutionEnvironment_instantiate", fn(P, P, P, P, P) -> P)(env, module, b, c, d);
    if inst.is_null() { return inst; }
    observe(|| {
        let mut st = STATE.lock().unwrap();
        let name = st.modules.iter().find(|x| x.0 == module as usize).map_or("?".into(), |x| x.1.clone());
        let i = Instance { handle: inst as usize, module: name, env: env as usize, frame: 0 };
        let r = instance_record(st.instances.len(), &i);
        log(&format!("instance {} = {inst:?}: module {}, env {env:?}", st.instances.len(), i.module));
        st.instances.push(i);
        drop(st);
        emit(r);
    });
    inst
}

#[no_mangle]
extern "system" fn SimrailWasmRuntime_Instance__destroy(inst: P) {
    observe(|| {
        let mut st = STATE.lock().unwrap();
        if let Some(i) = st.instances.iter().position(|x| x.handle == inst as usize) {
            st.instances[i].handle = 0;
            drop(st);
            log(&format!("instance {i} destroyed"));
            emit(record(INSTANCES, 2, i as u64, b""));
        }
    });
    call!("Instance__destroy", fn(P))(inst)
}

// RE: requestFrame fulfils the instance's on_present_request futures, so the
// game calls it for the screens it draws: the active cab's, not the other
// cab end's (whose DMI never sends, protocol-etcs.md). `input <module>` picks
// the instance of that module with the latest frame.
#[no_mangle]
extern "system" fn SimrailWasmRuntime_Instance_requestFrame(inst: P) -> usize {
    observe(|| {
        let n = FRAMES.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
        if let Some(i) = STATE.lock().unwrap().instances.iter_mut().find(|x| x.handle == inst as usize) { i.frame = n; }
    });
    call!("Instance_requestFrame", fn(P) -> usize)(inst)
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
        let ev = {
            let mut q = TAPS.lock().unwrap();
            if let Some(t) = q.front() {
                if !STATE.lock().unwrap().instances.iter().any(|i| i.handle == t.handle) {
                    log("tap dropped: its instance was destroyed");
                    q.pop_front();
                }
            }
            tap_step(&mut q, env as usize, ms())
        };
        if let Some((inst, kind, x, y)) = ev { call!("Instance_injectInput", fn(usize, u32, f32, f32))(inst, kind, x, y); }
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
//   input <instance|module> <type> <x> <y>  Instance_injectInput (RE: passes
//     type and x, y unchanged to the module's on_input_event: 0 press, 2 move,
//     1 release, normalized, y up)
//   tap <instance|module> <x> <y> [ms]    press, and the release TAP_HOLD runs (or,
//     a long press, ms, at most TAP_MAX_MS) later (tap_step)
fn command(line: &str) -> Result<(), String> {
    let w: Vec<&str> = line.split_whitespace().collect();
    match w[..] {
        ["join", ch, tag] => {
            let tag = parse_tag(tag)?;
            let handle = {
                let st = STATE.lock().unwrap();
                let c = st.channels.iter().find(|c| c.name == ch).ok_or("no such channel")?;
                if c.ours != 0 { return Err("already joined".into()); }
                if c.handle == 0 { return Err("no router handle (destroyed, or named before we attached)".into()); }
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
            let (kind, x, y) = (kind.parse::<u32>().map_err(|_| "type")?, x.parse::<f32>().map_err(|_| "x")?, y.parse::<f32>().map_err(|_| "y")?);
            let (inst, _) = pick(id, line)?;
            call!("Instance_injectInput", fn(usize, u32, f32, f32))(inst, kind, x, y);
            Ok(())
        }
        ["tap", id, x, y, ref hold @ ..] if hold.len() <= 1 => {
            let (x, y) = (x.parse::<f32>().map_err(|_| "x")?, y.parse::<f32>().map_err(|_| "y")?);
            let hold = hold.first().map_or(Ok(0), |h| h.parse::<i64>()).map_err(|_| "hold")?;
            if !(0..=TAP_MAX_MS).contains(&hold) { return Err(format!("hold: 0 to {TAP_MAX_MS} ms")); }
            let (handle, env) = pick(id, line)?;
            let mut q = TAPS.lock().unwrap();
            if q.len() >= TAP_QUEUE { return Err("tap queue full".into()); }
            q.push_back(Tap { handle, env, x, y, hold, runs: 0, pressed: 0 });
            Ok(())
        }
        _ => Err("unknown command".into()),
    }
}

// The instance (handle, env) an input command names: its number, or a module
// name for that module's instance with the latest frame (the active cab's
// screen), logged with `line`.
fn pick(id: &str, line: &str) -> Result<(usize, usize), String> {
    let st = STATE.lock().unwrap();
    let live = st.instances.iter().enumerate().filter(|(_, i)| i.handle != 0);
    if let Ok(n) = id.parse::<usize>() {
        return live.filter(|&(k, _)| k == n).map(|(_, i)| (i.handle, i.env)).next().ok_or("no such instance".into());
    }
    let all: Vec<(usize, &Instance)> = live.filter(|(_, i)| i.module == id).collect();
    let (n, i) = all.iter().filter(|(_, i)| i.frame != 0).max_by_key(|(_, i)| i.frame).ok_or("no instance of that module got a frame")?;
    let now = FRAMES.load(std::sync::atomic::Ordering::Relaxed);
    let ages: Vec<String> = all.iter().map(|(k, i)| format!("{k}: {}", if i.frame == 0 { "none".into() } else { (now - i.frame).to_string() })).collect();
    log(&format!("{line} -> instance {n} (frames ago: {})", ages.join(", ")));
    Ok((i.handle, i.env))
}

// Taps run one at a time, counted in run() calls of the tapped instance's
// environment (any run() if unknown): press at the first, release TAP_HOLD
// runs later (~100 ms at 60 fps: a tap, short of the DMI keypad's
// auto-repeat), the next tap TAP_GAP runs after that release. So the page's
// request timing can't stretch a hold or interleave two taps. A long press
// (hold ms) is released at the first run() at least TAP_HOLD runs and hold ms
// after its press (the DMI's delay-type buttons need 2000 ms).
const TAP_HOLD: u32 = 6;
const TAP_GAP: u32 = 3;
const TAP_QUEUE: usize = 32;
const TAP_MAX_MS: i64 = 5000;
// One run() of `env` at `now` ms: the (instance, type, x, y) to inject now, if any.
fn tap_step(q: &mut std::collections::VecDeque<Tap>, env: usize, now: i64) -> Option<(usize, u32, f32, f32)> {
    let t = q.front_mut()?;
    if t.env != 0 && t.env != env { return None; }
    if t.runs == 0 { t.pressed = now; }
    if t.runs == TAP_HOLD && now - t.pressed < t.hold { return None; } // still held
    let ev = match t.runs { 0 => Some(0), TAP_HOLD => Some(1), _ => None }.map(|kind| (t.handle, kind, t.x, t.y));
    t.runs += 1;
    if t.runs >= TAP_HOLD + TAP_GAP { q.pop_front(); }
    ev
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn taps_are_serialized_press_then_release() {
        let mut q = std::collections::VecDeque::new();
        q.push_back(Tap { handle: 1, env: 7, x: 0.25, y: 0.5, hold: 0, runs: 0, pressed: 0 });
        q.push_back(Tap { handle: 2, env: 0, x: 0.75, y: 0.5, hold: 0, runs: 0, pressed: 0 });
        assert_eq!(tap_step(&mut q, 9, 0), None); // another environment's run
        let mut evs = vec![];
        for run in 0..30 { if let Some(e) = tap_step(&mut q, 7, run * 16) { evs.push((run, e)); } }
        assert_eq!(evs, vec![
            (0, (1, 0, 0.25, 0.5)), (6, (1, 1, 0.25, 0.5)),
            (9, (2, 0, 0.75, 0.5)), (15, (2, 1, 0.75, 0.5)),
        ]);
        assert!(q.is_empty());
    }
    #[test]
    fn a_long_press_is_released_after_its_hold_then_the_next_tap() {
        let mut q = std::collections::VecDeque::new();
        q.push_back(Tap { handle: 1, env: 7, x: 0.25, y: 0.5, hold: 2000, runs: 0, pressed: 0 });
        q.push_back(Tap { handle: 2, env: 7, x: 0.75, y: 0.5, hold: 0, runs: 0, pressed: 0 });
        let mut evs = vec![];
        // 60 fps from 1000 ms: press at 1000, release at the first run() >= 3000.
        for run in 0..200 { let now = 1000 + run * 50 / 3; if let Some(e) = tap_step(&mut q, 7, now) { evs.push((now, e.0, e.1)); } }
        assert_eq!(evs, vec![(1000, 1, 0), (3000, 1, 1), (3050, 2, 0), (3150, 2, 1)]);
        assert!(q.is_empty());
    }
}

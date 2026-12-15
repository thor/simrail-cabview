// Loads the hook DLL into a running SimRail without touching a game file
// (docs/bus-hook.md, "Injected mode"):
//   simrail-hook inject [--wait] [--pid N] [--dll path]
// The DLL is this crate's libsimrailwasmruntime.dll, copied to simrail_hook.dll
// next to this exe: under that name it runs in injected mode.
#![allow(non_snake_case)]
use std::ffi::c_void;
use std::time::Duration;

type P = *mut c_void;

#[repr(C)]
struct ProcessEntry { size: u32, usage: u32, pid: u32, heap: usize, module: u32, threads: u32, parent: u32, prio: i32, flags: u32, exe: [u16; 260] }
#[repr(C)]
struct ModuleEntry { size: u32, module: u32, pid: u32, glbl: u32, proc_: u32, base: usize, base_size: u32, handle: P, name: [u16; 256], path: [u16; 260] }

extern "system" {
    fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> P;
    fn Process32FirstW(snap: P, e: *mut ProcessEntry) -> i32;
    fn Process32NextW(snap: P, e: *mut ProcessEntry) -> i32;
    fn Module32FirstW(snap: P, e: *mut ModuleEntry) -> i32;
    fn Module32NextW(snap: P, e: *mut ModuleEntry) -> i32;
    fn CloseHandle(h: P) -> i32;
    fn OpenProcess(access: u32, inherit: i32, pid: u32) -> P;
    fn VirtualAllocEx(h: P, addr: P, size: usize, kind: u32, protect: u32) -> P;
    fn WriteProcessMemory(h: P, addr: P, buf: *const c_void, size: usize, written: *mut usize) -> i32;
    fn CreateRemoteThread(h: P, attr: P, stack: usize, start: usize, param: P, flags: u32, tid: *mut u32) -> P;
    fn WaitForSingleObject(h: P, ms: u32) -> u32;
    fn GetExitCodeThread(h: P, code: *mut u32) -> i32;
    fn GetModuleHandleW(name: *const u16) -> P;
    fn GetProcAddress(m: P, name: *const u8) -> usize;
    fn LoadLibraryExW(name: *const u16, file: P, flags: u32) -> P;
    fn GetLastError() -> u32;
}

fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain([0]).collect() }
fn str16(s: &[u16]) -> String { String::from_utf16_lossy(&s[..s.iter().position(|&c| c == 0).unwrap_or(s.len())]) }
const BAD: P = usize::MAX as P; // INVALID_HANDLE_VALUE

fn find_process(exe: &str) -> Option<u32> {
    unsafe {
        let snap = CreateToolhelp32Snapshot(2 /* PROCESS */, 0);
        if snap == BAD { return None; }
        let mut e: ProcessEntry = std::mem::zeroed();
        e.size = std::mem::size_of::<ProcessEntry>() as u32;
        let mut found = None;
        let mut ok = Process32FirstW(snap, &mut e);
        while ok != 0 {
            if str16(&e.exe).eq_ignore_ascii_case(exe) { found = Some(e.pid); break; }
            ok = Process32NextW(snap, &mut e);
        }
        CloseHandle(snap);
        found
    }
}

// (lowercase file name, base) of every module loaded in pid.
fn modules(pid: u32) -> Vec<(String, usize)> {
    unsafe {
        let snap = CreateToolhelp32Snapshot(8 /* MODULE */, pid);
        if snap == BAD { return vec![]; }
        let mut e: ModuleEntry = std::mem::zeroed();
        e.size = std::mem::size_of::<ModuleEntry>() as u32;
        let mut out = vec![];
        let mut ok = Module32FirstW(snap, &mut e);
        while ok != 0 {
            out.push((str16(&e.name).to_lowercase(), e.base));
            ok = Module32NextW(snap, &mut e);
        }
        CloseHandle(snap);
        out
    }
}

fn base_of(pid: u32, name: &str) -> Option<usize> { modules(pid).into_iter().find(|(n, _)| n == name).map(|(_, b)| b) }

// Run `start(param)` in the target and wait for it; its exit code.
unsafe fn remote_call(h: P, start: usize, param: P) -> Result<u32, String> {
    let t = CreateRemoteThread(h, std::ptr::null_mut(), 0, start, param, 0, std::ptr::null_mut());
    if t.is_null() { return Err(format!("CreateRemoteThread failed ({})", GetLastError())); }
    WaitForSingleObject(t, 10_000);
    let mut code = 0;
    GetExitCodeThread(t, &mut code);
    CloseHandle(t);
    Ok(code)
}

fn inject(pid: u32, dll: &std::path::Path) -> Result<(), String> {
    let file = dll.file_name().unwrap().to_string_lossy().to_lowercase();
    let loaded = base_of(pid, &file);
    let path = wide(&dll.to_string_lossy());
    unsafe {
        // create thread | vm operation | vm read | vm write | query information
        let h = OpenProcess(0x2 | 0x8 | 0x10 | 0x20 | 0x400, 0, pid);
        if h.is_null() { return Err(format!("OpenProcess({pid}) failed ({})", GetLastError())); }
        // Already loaded: start it anyway (a no-op if it runs; an injector
        // killed between LoadLibraryW and start left it loaded but idle).
        let base = match loaded {
            Some(b) => { println!("already loaded into {pid}: starting it (no-op if it runs)"); b }
            None => {
                let mem = VirtualAllocEx(h, std::ptr::null_mut(), path.len() * 2, 0x3000, 0x04);
                if mem.is_null() || WriteProcessMemory(h, mem, path.as_ptr().cast(), path.len() * 2, std::ptr::null_mut()) == 0 {
                    CloseHandle(h);
                    return Err(format!("writing the DLL path failed ({})", GetLastError()));
                }
                // kernel32 sits at the same address in every process of a boot.
                let load = GetProcAddress(GetModuleHandleW(wide("kernel32.dll").as_ptr()), c"LoadLibraryW".as_ptr().cast());
                remote_call(h, load, mem)?;
                base_of(pid, &file).ok_or("LoadLibraryW failed in the target (see %TEMP%\\simrail-hook.log)")?
            }
        };
        // simrail_hook_start's RVA, from a copy mapped here without running it.
        let local = LoadLibraryExW(path.as_ptr(), std::ptr::null_mut(), 1 /* DONT_RESOLVE_DLL_REFERENCES */);
        let start = GetProcAddress(local, c"simrail_hook_start".as_ptr().cast());
        if start == 0 { CloseHandle(h); return Err("no simrail_hook_start export".into()); }
        // The start thread waits for the runtime, so don't wait for it here.
        let t = CreateRemoteThread(h, std::ptr::null_mut(), 0, base + (start - local as usize), std::ptr::null_mut(), 0, std::ptr::null_mut());
        if t.is_null() { CloseHandle(h); return Err(format!("CreateRemoteThread failed ({})", GetLastError())); }
        CloseHandle(t);
        CloseHandle(h);
    }
    println!("injected {} into {pid}", dll.display());
    Ok(())
}

// simrail_hook.dll next to the exe, refreshed from the build's
// libsimrailwasmruntime.dll when that differs.
fn default_dll() -> Result<std::path::PathBuf, String> {
    let dir = std::env::current_exe().map_err(|e| e.to_string())?.parent().unwrap().to_path_buf();
    let (dll, built) = (dir.join("simrail_hook.dll"), dir.join("libsimrailwasmruntime.dll"));
    if let Ok(b) = std::fs::read(&built) {
        if std::fs::read(&dll).ok().as_ref() != Some(&b) {
            std::fs::write(&dll, b).map_err(|e| format!("{}: {e} (still loaded in a process?)", dll.display()))?;
        }
    }
    if dll.exists() { Ok(dll) } else { Err(format!("no {}", dll.display())) }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let opt = |k: &str| args.iter().position(|a| a == k).and_then(|i| args.get(i + 1)).cloned();
    if args.first().map(String::as_str) != Some("inject") {
        eprintln!("usage: simrail-hook inject [--wait] [--pid N] [--dll path]");
        std::process::exit(2);
    }
    let result = (|| {
        let dll = match opt("--dll") {
            Some(p) => std::fs::canonicalize(p).map_err(|e| e.to_string())?,
            None => default_dll()?,
        };
        let pid = match opt("--pid") {
            Some(p) => p.parse::<u32>().map_err(|_| "--pid: a number")?,
            None => loop {
                // Inject once the exe's static imports are in (UnityPlayer.dll).
                if let Some(pid) = find_process("SimRail.exe") {
                    if base_of(pid, "unityplayer.dll").is_some() { break pid; }
                } else if !args.iter().any(|a| a == "--wait") {
                    return Err("SimRail.exe is not running (--wait to wait for it)".to_string());
                }
                std::thread::sleep(Duration::from_millis(200));
            },
        };
        inject(pid, &dll)
    })();
    if let Err(e) = result { eprintln!("simrail-hook: {e}"); std::process::exit(1); }
}

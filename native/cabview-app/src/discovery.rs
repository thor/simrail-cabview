// Where the hook DLL listens (src/node/hook_discovery.mjs): it takes
// SIMRAIL_HOOK_PORT (8765) or the next free port and publishes it in
// %TEMP%\simrail-hook-<pid>.json as {"pid", "port"} (docs/bus-hook.md).
use std::collections::HashMap;
use std::path::Path;
use std::time::SystemTime;
use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
use windows_sys::Win32::System::Diagnostics::ToolHelp::*;

const HOSTS: [&str; 2] = ["simrail.exe", "harness.exe"]; // processes a hook lives in, preferred first

pub fn preferred_port() -> u16 {
    std::env::var("SIMRAIL_HOOK_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8765)
}

// pid -> image name of every running process; None if Windows didn't list them.
pub fn processes() -> Option<HashMap<u32, String>> {
    let mut out = HashMap::new();
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return None;
        }
        let mut e: PROCESSENTRY32W = std::mem::zeroed();
        e.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut ok = Process32FirstW(snap, &mut e) != 0;
        let listed = ok;
        while ok {
            let len = e.szExeFile.iter().position(|c| *c == 0).unwrap_or(e.szExeFile.len());
            out.insert(e.th32ProcessID, String::from_utf16_lossy(&e.szExeFile[..len]));
            ok = Process32NextW(snap, &mut e) != 0;
        }
        CloseHandle(snap);
        listed.then_some(out)
    }
}

pub struct Published {
    pub pid: u32,
    pub port: u16,
    pub mtime: SystemTime,
}

// The hook to use among the published ones, given the running processes:
// SimRail's first, newest first.
pub fn pick_hook<'a>(hooks: &'a [Published], images: &HashMap<u32, String>) -> Option<&'a Published> {
    let rank = |h: &Published| images.get(&h.pid).and_then(|n| HOSTS.iter().position(|x| n.eq_ignore_ascii_case(x)));
    hooks.iter().filter(|h| rank(h).is_some()).min_by(|a, b| rank(a).cmp(&rank(b)).then(b.mtime.cmp(&a.mtime)))
}

// The port of the live hook in `dir`, else the preferred port. Removes the
// files of processes that are gone.
pub fn find_hook_in(dir: &Path) -> u16 {
    let mut hooks = vec![];
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let (name, path) = (e.file_name().to_string_lossy().into_owned(), e.path());
        let pid = name.strip_prefix("simrail-hook-").and_then(|n| n.strip_suffix(".json"));
        if !pid.is_some_and(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())) {
            continue;
        }
        let json: Option<serde_json::Value> = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok());
        let field = |k: &str| json.as_ref().and_then(|j| j[k].as_u64());
        if let (Some(pid), Some(port), Ok(mtime)) = (field("pid"), field("port"), e.metadata().and_then(|m| m.modified())) {
            hooks.push((path, Published { pid: pid as u32, port: port as u16, mtime }));
        }
    }
    if hooks.is_empty() {
        return preferred_port();
    }
    // Without a process list nothing is known dead: keep the files, try the preferred port this time.
    let Some(images) = processes() else { return preferred_port() };
    for (path, h) in &hooks {
        if !images.contains_key(&h.pid) {
            let _ = std::fs::remove_file(path);
        }
    }
    let hooks: Vec<Published> = hooks.into_iter().map(|(_, h)| h).collect();
    pick_hook(&hooks, &images).map_or_else(preferred_port, |h| h.port)
}

pub fn find_hook() -> u16 {
    find_hook_in(&std::env::temp_dir())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn pick_hook_simrail_before_the_harness_newest_first() {
        let images = HashMap::from([(1, "SimRail.exe".into()), (2, "harness.exe".into()), (3, "node.exe".into()), (4, "SimRail.exe".into())]);
        let at = |s| SystemTime::UNIX_EPOCH + Duration::from_secs(s);
        let hooks = [(2, 9), (1, 1), (3, 9), (4, 2), (5, 9)].map(|(pid, t)| Published { pid, port: pid as u16, mtime: at(t) });
        assert_eq!(pick_hook(&hooks, &images).unwrap().port, 4);
        assert_eq!(pick_hook(&hooks[..1], &images).unwrap().port, 2);
        assert!(pick_hook(&[hooks.into_iter().nth(2).unwrap()], &images).is_none());
    }

    #[test]
    fn find_hook_falls_back_and_removes_files_of_dead_pids() {
        let dir = std::env::temp_dir().join(format!("hookdisc-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let me = dir.join(format!("simrail-hook-{}.json", std::process::id())); // a test exe, not a hook host
        let dead = dir.join("simrail-hook-4294967.json");
        std::fs::write(&me, format!(r#"{{"pid":{},"port":1}}"#, std::process::id())).unwrap();
        std::fs::write(&dead, r#"{"pid":4294967,"port":2}"#).unwrap();
        assert_eq!(find_hook_in(&dir), preferred_port());
        assert!(me.exists());
        assert!(!dead.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}

// The connection to the hook DLL (docs/bus-hook.md "Stream and commands"),
// kept up: retried every 2 s while the game isn't running and after it goes
// away. Connected means the peer's first bytes were SRTP records (the DLL
// greets with one); a listener that sends anything else, or nothing for 5 s,
// is dropped (logged once per address). Records go into the shared `Relay`
// and to the subscribed page streams.
use crate::discovery::find_hook;
use crate::relay::{Pick, Rec, Relay, Translator, catch_up};
use crate::tap::{OPEN, Parser, Record};
use std::io::{self, Read, Write};
use std::net::{Shutdown, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, SystemTime};

pub type Log = Arc<dyn Fn(&str) + Send + Sync>;
pub type Clock = Arc<dyn Fn() -> i64 + Send + Sync>;

// Shorter in tests (the connection tests wait for them).
const RETRY: Duration = Duration::from_millis(if cfg!(test) { 20 } else { 2000 });
const VERIFY: Duration = Duration::from_millis(if cfg!(test) { 200 } else { 5000 });
const IDLE: i64 = 3000;
const BATCH: usize = 2000;

pub fn epoch_ms() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap().as_millis() as i64
}

pub struct State {
    pub relay: Relay,
    pub addr: String, // the address tried last
    socket: Option<TcpStream>,
    subs: Vec<(Vec<u8>, Sender<Rec>)>, // channel ids, the page stream's queue
}

pub struct Hook {
    state: Mutex<State>,
    stop: AtomicBool,
    log: Log,
    clock: Clock,
}

impl Hook {
    pub fn new(relay: Relay, log: Log, clock: Clock) -> Arc<Self> {
        let state = State { relay, addr: String::new(), socket: None, subs: vec![] };
        Arc::new(Hook { state: Mutex::new(state), stop: AtomicBool::new(false), log, clock })
    }

    // Connects to `target` (host:port), or to the hook the DLL published, looked
    // up again before every attempt (a restarted game may get another port).
    pub fn connect(self: &Arc<Self>, target: Option<String>) {
        match target {
            Some(at) => self.connect_with(move || at.clone()),
            None => self.connect_with(|| format!("127.0.0.1:{}", find_hook())),
        }
    }

    // `resolve` gives the host:port for each attempt.
    pub fn connect_with(self: &Arc<Self>, resolve: impl Fn() -> String + Send + 'static) {
        let hook = self.clone();
        std::thread::spawn(move || {
            let mut rejected = None;
            while !hook.stop.load(Ordering::Relaxed) {
                let at = resolve();
                hook.lock().addr = at.clone();
                let addr = at.to_socket_addrs().ok().and_then(|mut a| a.next());
                if let Some(s) = addr.and_then(|a| TcpStream::connect_timeout(&a, RETRY).ok()) {
                    hook.session(s, &at, &mut rejected);
                }
                let until = std::time::Instant::now() + RETRY;
                while !hook.stop.load(Ordering::Relaxed) && std::time::Instant::now() < until {
                    std::thread::sleep(Duration::from_millis(50));
                }
            }
        });
    }

    fn session(&self, mut s: TcpStream, at: &str, rejected: &mut Option<String>) {
        let reject = |why: &str, rejected: &mut Option<String>| {
            if rejected.as_deref() != Some(at) {
                (self.log)(&format!("hook: {at} is not the hook ({why}); retrying"));
            }
            *rejected = Some(at.into());
        };
        let _ = s.set_read_timeout(Some(VERIFY));
        let _ = s.set_write_timeout(Some(VERIFY)); // commands to a DLL that stopped reading fail
        self.lock().socket = s.try_clone().ok();
        let (mut parser, mut buf, mut connected) = (Parser::default(), vec![0u8; 1 << 16], false);
        while !self.stop.load(Ordering::Relaxed) {
            let n = match s.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => n,
                Err(e) if !connected && matches!(e.kind(), io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock) => {
                    reject("no records", rejected);
                    break;
                }
                Err(_) => break,
            };
            let recs = parser.push(&buf[..n]);
            if !connected {
                if parser.skipped > 0 {
                    reject("not SRTP", rejected);
                    break;
                }
                if recs.is_empty() {
                    continue;
                }
                connected = true;
                *rejected = None;
                let _ = s.set_read_timeout(None);
                self.lock().relay.connected = true;
                (self.log)(&format!("hook: connected to {at}"));
            }
            for line in self.add(recs) {
                (self.log)(&line);
            }
        }
        if connected {
            (self.log)("hook: connection closed; waiting for the game");
        }
        let mut st = self.lock();
        st.relay.reset();
        st.subs.clear(); // ends every page stream
        st.socket = None;
    }

    // Records from the DLL: into the relay, then to the streams of their channels.
    pub fn add(&self, recs: Vec<Record>) -> Vec<String> {
        let now = (self.clock)();
        let mut st = self.lock();
        let mut logs = vec![];
        for r in recs.into_iter().map(Arc::new) {
            logs.extend(st.relay.add(&r, now));
            st.subs.retain(|(socks, tx)| !socks.contains(&r.sock) || tx.send(r.clone()).is_ok());
        }
        logs
    }

    pub fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap()
    }

    pub fn now(&self) -> i64 {
        (self.clock)()
    }

    // One command line to the DLL (join/send/leave/input/tap); false if not connected.
    pub fn command(&self, line: &str) -> bool {
        // Written outside the lock: a DLL that stops reading must not stall the relay.
        let socket = {
            let st = self.lock();
            st.relay.connected.then(|| st.socket.as_ref().and_then(|s| s.try_clone().ok())).flatten()
        };
        socket.is_some_and(|mut s| s.write_all(format!("{line}\n").as_bytes()).is_ok())
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(s) = &self.lock().socket {
            let _ = s.shutdown(Shutdown::Both);
        }
    }

    // One module's received records, to `out` in batches (an empty one each idle
    // second, to notice a client that went away): the translated history
    // (relay::catch_up), the live edge, then live records. Returns when the
    // connection drops, one of its channels is reopened, its own has been quiet
    // for 3 s and another would be picked (cab reloaded, cab end changed; a
    // channel with traffic is never left, so two busy ones don't flap), or `out` fails.
    pub fn stream(&self, pick: &Pick, module: &str, block: Option<&str>, out: &mut dyn FnMut(&[Record]) -> io::Result<()>) -> io::Result<()> {
        let ids: Vec<u8> = pick.socks.iter().map(|(id, _)| *id).collect();
        let (history, codes, rx) = {
            let mut st = self.lock();
            if st.relay.pick(module, block, self.now()).as_ref() != Some(pick) {
                return Ok(()); // reopened, reconnected or gone since the pick; the page asks again
            }
            let history: Vec<Rec> = ids.iter().flat_map(|id| st.relay.history(*id)).collect();
            let codes: Vec<Rec> = ids.iter().flat_map(|id| st.relay.codes(*id)).collect();
            let (tx, rx) = mpsc::channel();
            st.subs.push((ids, tx));
            (history, codes, rx)
        };
        let mut t = Translator::new(pick);
        for batch in catch_up(&mut t, history, &codes).chunks(BATCH) {
            out(batch)?;
        }
        let mut asked = 0;
        loop {
            // shortcut: the queue is unbounded; a stalled client grows it until its socket errors.
            let mut recs = match rx.recv_timeout(Duration::from_secs(1)) {
                Ok(r) => vec![r],
                Err(RecvTimeoutError::Timeout) => {
                    out(&[])?; // an empty batch: is the client still there?
                    vec![]
                }
                Err(RecvTimeoutError::Disconnected) => return Ok(()),
            };
            recs.extend(rx.try_iter());
            let reopened = recs.iter().position(|r| r.kind == OPEN);
            let live: Vec<Record> = recs[..reopened.unwrap_or(recs.len())].iter().flat_map(|r| t.push(r)).collect();
            if !live.is_empty() {
                out(&live)?;
            }
            if reopened.is_some() {
                return Ok(());
            }
            let now = self.now();
            let st = self.lock();
            let Some(main) = st.relay.channels.get(&pick.main) else { return Ok(()) };
            if now - main.last > IDLE && now - asked > 1000 {
                asked = now;
                if st.relay.pick(module, block, now).map(|p| p.main) != Some(pick.main) {
                    return Ok(());
                }
            }
        }
    }
}

// The hook relay's state and logic, without sockets or clocks (docs/browser-view.md
// "From the proxy DLL"). The DLL records every bus message once, at its send
// (kind 5/6/7, sock = channel id, peer = sender, data = u32 target + payload);
// a page wants one module's received events on the socket handles its fresh
// guest will have (kind 1 join, 2 leave, 3 message), as memtap delivered them.
// `Relay` keeps the channels, instances and a bounded history per channel for
// late joins; `pick_channels` chooses a module's channels; `Translator` does the
// conversion; `catch_up` builds a late page's history.
use crate::tap::*;
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::sync::Arc;

#[cfg(test)]
#[path = "relay_tests.rs"]
mod tests;

pub type Rec = Arc<Record>;

const INSTANCES: u8 = 255;
const WINDOW: i64 = 5000;
const HISTORY_CHANNELS: [&str; 3] = ["pyscreen", "io", "evc_dmi"];
// 36wed's cab messages: Unity raises an id (negative: removed) in this io field
// for a few messages only (docs/protocol-pyscreen.md, io), so the relay keeps
// the io messages that carry one apart from the tail, for late pages.
const ERROR_CODE: &str = "Physics_Output_General@error_code";
const MAX_CODES: usize = 256;

// [channel, own tag] per socket, in the order the module opens them: the fresh
// guest's handles are 1, 2, ... in that order (BaseAbi.open), as in the game.
// Modules not listed are pyscreen-only screens (docs/architecture.md).
pub fn sockets_of(module: &str) -> Vec<(&'static str, u32)> {
    let (py, io) = (("pyscreen", tag("DIS_")), ("io", tag("PNL_")));
    match module {
        "dmi" => vec![("evc_dmi", tag("DMI_"))],
        "traxx_renderer" | "36wed" | "dragon2" => vec![py, io],
        _ => vec![py],
    }
}

// A channel named before the hook attached (`?0x<core>`) gets its name from
// the first message whose sender tag, or broadcast_tid target, is one of these
// (Unity's own tags are SRC_ on pyscreen, SIM_ on io and evc_sim, so SIM_ alone says nothing).
fn guess_name(tags: &[u32]) -> Option<&'static str> {
    [("evc_dmi", &["DMI_"][..]), ("evc_sim", &["SRV_"]), ("pyscreen", &["DIS_", "SRC_"]), ("io", &["PNL_"])]
        .into_iter()
        .find(|(_, names)| names.iter().any(|n| tags.contains(&tag(n))))
        .map(|(name, _)| name)
}

// The float index of `name` in an io schema body (after the type: u32 16, 0, 0, 0,
// then name offsets from the body, ended by 0).
pub fn io_index(body: &[u8], name: &str) -> Option<usize> {
    let want = [name.as_bytes(), b"\0"].concat();
    (16..).step_by(4).take_while(|at| at + 4 <= body.len()).enumerate().find_map(|(i, at)| {
        let o = u32_at(body, at) as usize;
        if o == 0 {
            return Some(None);
        }
        body.get(o..o + want.len()).filter(|b| *b == want).map(|_| Some(i))
    })?
}

pub fn is_snapshot(r: &Record) -> bool {
    r.kind == MSG && r.data.len() >= 4 && u32_at(&r.data, 0) == 2
}

#[derive(Default)]
struct Head {
    recs: Vec<Rec>,
    bytes: usize,
}

#[derive(Default)]
pub struct Channel {
    pub id: u8,
    pub name: String,
    pub unnamed: Option<String>,
    pub env: u64,
    pub seq: u64,
    pub count: u64,
    pub last: i64,
    t0: i64,
    n: u64,
    prev: u64,
    // Per sending socket (in arrival order), its join and first head_bytes of sends.
    heads: Vec<(u64, Head)>,
    tail: VecDeque<Rec>,
    tail_bytes: usize,
    codes: Vec<(f32, Rec)>,
    code_at: Option<usize>,
}

impl Channel {
    // Messages in the current and previous WINDOW ms.
    pub fn activity(&self, now: i64) -> u64 {
        match now - self.t0 {
            d if d >= 2 * WINDOW => 0,
            d if d >= WINDOW => self.n,
            _ => self.n + self.prev,
        }
    }

    // Bytes kept for late joins.
    pub fn kept(&self) -> usize {
        self.heads.iter().map(|(_, h)| h.bytes).sum::<usize>() + self.tail_bytes
    }

    fn clear_history(&mut self) {
        self.heads.clear();
        self.tail.clear();
        self.tail_bytes = 0;
        self.codes.clear();
    }

    // A socket that left (or was replaced) takes its records with it.
    fn gone(&mut self, p: u64) {
        self.heads.retain(|(q, _)| *q != p);
        self.tail.retain(|x| x.peer != p);
        self.tail_bytes = self.tail.iter().map(|x| x.data.len()).sum();
        self.codes.retain(|(_, x)| x.peer != p);
    }
}

pub struct Instance {
    pub id: u64,
    pub module: Option<String>, // None: older DLL, or made before the hook attached
    pub env: u64,
}

// The relay's view of the hook stream (HookRelay without the socket): per
// channel its name, open order, environment, activity and kept records:
// `heads` (schema, start-up commands; dropped at the socket's leave, or, from a
// DLL without join/leave records, when a new socket with the same tag shows up:
// the EVC's new socket per cab activation), `tail` (the rest, the last
// tail_bytes) and on io `codes` (the last message per cab message id). The
// DLL's history for a new client lands here too, without counting as activity.
pub struct Relay {
    pub channels: BTreeMap<u8, Channel>,
    pub instances: BTreeMap<u64, Instance>,
    pub connected: bool,
    replaying: bool, // between the DLL's `history` and `live` records
    members: bool,   // the DLL sends joins and leaves
    // The DLL attached after the game loaded its runtime (hello `hook late`) and
    // has seen no module made since: the cab's start-up is lost until a reload.
    pub late: bool,
    seq: u64,
    head_bytes: usize,
    tail_bytes: usize,
}

impl Default for Relay {
    fn default() -> Self {
        Relay::new(128 << 10, 32 << 20)
    }
}

impl Relay {
    pub fn new(head_bytes: usize, tail_bytes: usize) -> Self {
        Relay {
            channels: BTreeMap::new(),
            instances: BTreeMap::new(),
            connected: false,
            replaying: false,
            members: false,
            late: false,
            seq: 0,
            head_bytes,
            tail_bytes,
        }
    }

    // Channel ids belong to one connection: a reconnect starts from the DLL's snapshot again.
    pub fn reset(&mut self) {
        *self = Relay { seq: self.seq, ..Relay::new(self.head_bytes, self.tail_bytes) };
    }

    // A record from the DLL at `now` (ms); returns a line to log, if any.
    pub fn add(&mut self, r: &Rec, now: i64) -> Option<String> {
        if r.sock == INSTANCES {
            self.instance(r);
            return None;
        }
        if r.kind == OPEN {
            // A new channel, or a new router at a reused id: its history starts over.
            self.seq += 1;
            let name = String::from_utf8_lossy(&r.data).into_owned();
            self.channels.insert(r.sock, Channel { id: r.sock, name, env: r.peer, seq: self.seq, ..Default::default() });
            return None;
        }
        let c = self.channels.get_mut(&r.sock)?;
        // Activity: live messages only (history from the DLL is old, joins aren't traffic).
        if r.is_send() && !self.replaying {
            c.count += 1;
            c.last = now;
            if now - c.t0 >= WINDOW {
                c.prev = if now - c.t0 < 2 * WINDOW { c.n } else { 0 };
                c.n = 0;
                c.t0 = now;
            }
            c.n += 1;
        }
        let mut log = None;
        if c.name.starts_with('?') && r.is_send() && r.data.len() >= 4 {
            let mut tags = vec![tag_of(r.peer)];
            if r.kind == BROADCAST_TID {
                tags.push(u32_at(&r.data, 0));
            }
            if let Some(name) = guess_name(&tags) {
                log = Some(format!("hook: channel {} {} is {name} (by its tags)", c.id, c.name));
                c.unnamed = Some(std::mem::replace(&mut c.name, name.into()));
                if !HISTORY_CHANNELS.contains(&name) {
                    c.clear_history();
                }
            }
        }
        if HISTORY_CHANNELS.contains(&c.name.as_str()) || c.name.starts_with('?') {
            if matches!(r.kind, JOINED | LEFT) {
                self.members = true;
            }
            keep(c, r, self.members, self.head_bytes, self.tail_bytes);
        }
        log
    }

    // Sock 255: kind 8 `instance <module> 0x<env>` (older DLLs: `instance`), `hook [late]`
    // (the hello), `history` ... `live` (the DLL's history for a new client); kind 2 destroyed.
    fn instance(&mut self, r: &Record) {
        let text = String::from_utf8_lossy(&r.data);
        let mut words = text.split(' ');
        let (what, module, env) = (words.next().unwrap_or(""), words.next(), words.next());
        match (r.kind, what) {
            (OPEN, "history" | "live") => self.replaying = what == "history",
            (OPEN, "hook") => self.late = module == Some("late"),
            (LEAVE, _) => {
                self.instances.remove(&r.peer);
            }
            (OPEN, "instance") => {
                let module = module.filter(|m| *m != "?").map(String::from);
                if module.is_some() {
                    self.late = false; // the hook saw a module made: the game (re)loaded a cab since
                }
                let env = env.and_then(|e| e.strip_prefix("0x")).and_then(|h| u64::from_str_radix(h, 16).ok()).unwrap_or(0);
                self.instances.insert(r.peer, Instance { id: r.peer, module, env });
            }
            _ => {}
        }
    }

    // A channel's kept records: the heads, then the tail (sort by timer).
    pub fn history(&self, id: u8) -> Vec<Rec> {
        let c = &self.channels[&id];
        c.heads.iter().flat_map(|(_, h)| h.recs.iter()).chain(&c.tail).cloned().collect()
    }

    // A channel's kept io messages that raised or removed a cab message, in time order.
    pub fn codes(&self, id: u8) -> Vec<Rec> {
        self.channels[&id].codes.iter().map(|(_, r)| r.clone()).collect()
    }

    // Environments of the module's instances (for pick_channels).
    pub fn envs_of(&self, module: &str) -> HashSet<u64> {
        self.instances.values().filter(|i| i.module.as_deref() == Some(module) && i.env != 0).map(|i| i.env).collect()
    }

    pub fn pick(&self, module: &str, block: Option<&str>, now: i64) -> Option<Pick> {
        pick_channels(&self.channels, module, block, now, &self.envs_of(module))
    }
}

fn keep(c: &mut Channel, r: &Rec, members: bool, head_bytes: usize, tail_bytes: usize) {
    if r.kind == LEFT {
        return c.gone(r.peer);
    }
    if (c.name == "io" || c.name.starts_with('?')) && r.is_send() && r.data.len() >= 8 {
        match u32_at(&r.data, 4) {
            1 => c.code_at = io_index(&r.data[8..], ERROR_CODE),
            2 => {
                if let Some(at) = c.code_at.filter(|at| r.data.len() >= 12 + 4 * at) {
                    let code = f32::from_le_bytes(r.data[8 + 4 * at..12 + 4 * at].try_into().unwrap());
                    // Only the latest event per message id matters (raise, then maybe remove); the cap guards against junk ids.
                    if code != 0.0 && !code.is_nan() {
                        c.codes.retain(|(x, _)| x.abs() != code.abs());
                        c.codes.push((code, r.clone()));
                        if c.codes.len() > MAX_CODES {
                            c.codes.remove(0);
                        }
                    }
                }
            }
            _ => {}
        }
    }
    let mut h = c.heads.iter().position(|(p, _)| *p == r.peer);
    if h.is_none() && (r.kind == JOINED || r.is_send()) {
        if !members {
            let same: Vec<u64> = c.heads.iter().map(|(p, _)| *p).filter(|p| tag_of(*p) == tag_of(r.peer)).collect();
            same.into_iter().for_each(|p| c.gone(p));
        }
        c.heads.push((r.peer, Head::default()));
        h = Some(c.heads.len() - 1);
    }
    if let Some(head) = h.map(|i| &mut c.heads[i].1).filter(|head| head.bytes + r.data.len() <= head_bytes) {
        head.recs.push(r.clone());
        head.bytes += r.data.len();
        return;
    }
    c.tail_bytes += r.data.len();
    c.tail.push_back(r.clone());
    while c.tail_bytes > tail_bytes {
        c.tail_bytes -= c.tail.pop_front().unwrap().data.len();
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sock {
    pub sock: u8, // the guest's socket handle
    pub tag: u32, // the module's own tag on that channel
}

#[derive(Clone, Debug, PartialEq)]
pub struct Pick {
    pub socks: Vec<(u8, Sock)>, // channel id -> socket, the module's first channel first
    pub index: Option<u32>,
    pub main: u8,
    pub main_seq: u64,
}

impl Pick {
    pub fn ids(&self) -> String {
        self.socks.iter().map(|(id, _)| id.to_string()).collect::<Vec<_>>().join(",")
    }
}

// Channels for a module, or None if its first channel isn't there. `block`
// (the page's parameter) pins it: `<id>` or `<id>:<index>`. Otherwise the
// busiest channel of that name in the last 5-10 s, then the one with the latest
// message, then the newest (each cab end and radio has its own pyscreen; only
// the active one has traffic), among those in `envs` (the module's instances'
// environments) if any is there. Further channels (io) take the one of their
// name in the same environment (open record peer, 0 = unknown), else the first
// opened after the first one, else the newest.
pub fn pick_channels(channels: &BTreeMap<u8, Channel>, module: &str, block: Option<&str>, now: i64, envs: &HashSet<u64>) -> Option<Pick> {
    let mut parts = block.unwrap_or("").split(':');
    let (pin, index) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let named = |name: &str| {
        let mut all: Vec<&Channel> = channels.values().filter(|c| c.name == name).collect();
        all.sort_by_key(|c| c.seq);
        all
    };
    let sockets = sockets_of(module);
    let (first, first_tag) = sockets[0];
    let firsts = named(first);
    let own: Vec<&Channel> = firsts.iter().copied().filter(|c| c.env != 0 && envs.contains(&c.env)).collect();
    let main = if !pin.is_empty() {
        pin.parse().ok().and_then(|id| channels.get(&id))
    } else {
        let candidates = if own.is_empty() { &firsts } else { &own };
        candidates.iter().copied().max_by_key(|c| (c.activity(now), c.last, c.seq))
    }
    .filter(|c| c.name == first)?;
    let mut socks = vec![(main.id, Sock { sock: 1, tag: first_tag })];
    for (i, (name, tag)) in sockets[1..].iter().enumerate() {
        let all = named(name);
        let c = if main.env != 0 { all.iter().find(|c| c.env == main.env) } else { all.iter().find(|c| c.seq > main.seq).or(all.last()) };
        if let Some(c) = c {
            socks.push((c.id, Sock { sock: i as u8 + 2, tag: *tag }));
        }
    }
    Some(Pick { socks, index: index.parse().ok(), main: main.id, main_seq: main.seq })
}

pub struct Loaded {
    pub instance: u64,
    pub module: String,
    pub env: u64,
    pub active: bool,
    pub channels: Vec<(u8, String, u64)>, // id, name, activity
}

// What the game has loaded (/feed/live/loaded): one entry per instance whose
// module the DLL named, with its channels (those of its environment, else the
// ones pick_channels would give it) and whether any had traffic in the last
// 5-10 s; active ones first (the other cab end's screens are idle).
pub fn loaded_modules(relay: &Relay, now: i64) -> Vec<Loaded> {
    let mut out: Vec<Loaded> = relay
        .instances
        .values()
        .filter_map(|i| {
            let module = i.module.clone()?;
            let own: Vec<&Channel> = if i.env != 0 { relay.channels.values().filter(|c| c.env == i.env).collect() } else { vec![] };
            let channels = if own.is_empty() {
                let pick = pick_channels(&relay.channels, &module, None, now, &HashSet::from([i.env]));
                pick.map_or(vec![], |p| p.socks.iter().map(|(id, _)| &relay.channels[id]).collect())
            } else {
                own
            };
            Some(Loaded {
                instance: i.id,
                env: i.env,
                active: channels.iter().any(|c| c.activity(now) > 0),
                channels: channels.iter().map(|c| (c.id, c.name.clone(), c.activity(now))).collect(),
                module,
            })
        })
        .collect();
    out.sort_by_key(|l| !l.active);
    out
}

#[derive(Default)]
struct SockState {
    index: Option<u32>,        // the module's own index on this channel
    joined: HashSet<u64>,      // peers the module has seen join
    others: HashSet<u32>,      // indices with another tag
    by_tag: HashMap<u32, u64>, // foreign tag -> its current peer
}

// One module's view of the hook stream. Per hook record, push() returns the
// received records the module would get: the DLL's joins and leaves (kind
// 10/11) as join/leave of the other peers (one with the own tag only once the
// own index is known: until then it may be the module itself; Unity's DMI_ on
// evc_dmi never sends), a synthesized join for a sender not seen joining (older
// DLLs send no joins; the DMI only accepts an EVC_ peer that joined), then the
// message if it reaches the module: a broadcast from another peer, a
// broadcast_tid to its tag, a send_to its index. The index on the first channel
// is learned from the first message sent with the own tag there; while it is
// unknown, a send_to any index that hasn't sent or joined with another tag
// counts as ours (with two DMIs on one channel, both get the EVC's join burst).
pub struct Translator {
    socks: Vec<(u8, Sock, SockState)>,
}

impl Translator {
    pub fn new(pick: &Pick) -> Self {
        let socks = pick
            .socks
            .iter()
            .enumerate()
            .map(|(i, (id, s))| (*id, *s, SockState { index: if i == 0 { pick.index } else { None }, ..Default::default() }))
            .collect();
        Translator { socks }
    }

    pub fn push(&mut self, r: &Record) -> Vec<Record> {
        let Some((_, s, st)) = self.socks.iter_mut().find(|(id, _, _)| *id == r.sock) else { return vec![] };
        let (tag, index, key) = (tag_of(r.peer), index_of(r.peer), r.peer);
        let event = |kind, peer| Record { sock: s.sock, kind, timer: r.timer, peer, data: vec![] };
        // One peer per foreign tag: a new one (the EVC opens a new socket when the
        // other cab end is activated) replaces the last, which leaves first, as in
        // the game. Covers DLLs without leave records and history that lost them.
        let join = |st: &mut SockState| {
            st.joined.insert(key);
            let mut out = vec![];
            if tag != s.tag
                && let Some(prev) = st.by_tag.insert(tag, key).filter(|p| *p != key)
                && st.joined.remove(&prev)
            {
                out.push(event(LEAVE, prev));
            }
            out.push(event(JOIN, key));
            out
        };
        if matches!(r.kind, JOINED | LEFT) {
            if tag == s.tag && st.index.is_none_or(|mine| index == mine) {
                return vec![];
            }
            if tag != s.tag {
                st.others.insert(index);
            }
            if r.kind == JOINED {
                return if st.joined.contains(&key) { vec![] } else { join(st) };
            }
            return if st.joined.remove(&key) { vec![event(LEAVE, key)] } else { vec![] };
        }
        if !r.is_send() || r.data.len() < 4 {
            return vec![];
        }
        let target = u32_at(&r.data, 0);
        if tag == s.tag {
            let mine = *st.index.get_or_insert(index);
            if index == mine {
                return vec![];
            }
        } else {
            st.others.insert(index);
        }
        let mut out = if st.joined.contains(&key) { vec![] } else { join(st) };
        let reaches = match r.kind {
            BROADCAST => true,
            BROADCAST_TID => target == s.tag,
            _ => st.index.map_or(!st.others.contains(&target), |mine| target == mine),
        };
        if reaches {
            out.push(Record { sock: s.sock, kind: MSG, timer: r.timer, peer: r.peer, data: r.data[4..].to_vec() });
        }
        out
    }
}

// A late page's history: the channels' kept records in time order, translated,
// with only the last snapshot (type 2) per socket; the snapshots last and by
// socket (pyscreen first: 36wed ignores io codes until it has a pyscreen
// state), each after its socket's kept io code messages; then the live edge.
pub fn catch_up(t: &mut Translator, history: Vec<Rec>, codes: &[Rec]) -> Vec<Record> {
    let code_ptrs: HashSet<*const Record> = codes.iter().map(Arc::as_ptr).collect();
    let mut seen = HashSet::new();
    let mut raw: Vec<(Rec, bool)> = (history.into_iter().chain(codes.iter().cloned()))
        .filter(|r| seen.insert(Arc::as_ptr(r)))
        .map(|r| {
            let code = code_ptrs.contains(&Arc::as_ptr(&r));
            (r, code)
        })
        .collect();
    raw.sort_by_key(|(r, _)| r.timer); // stable
    let past: Vec<(Record, bool)> = raw.iter().flat_map(|(r, code)| t.push(r).into_iter().map(move |x| (x, *code))).collect();
    let mut last: Vec<usize> = Vec::new(); // per socket, its last snapshot
    for (i, (r, _)) in past.iter().enumerate().filter(|(_, (r, _))| is_snapshot(r)) {
        match last.iter_mut().find(|j| past[**j].0.sock == r.sock) {
            Some(j) => *j = i,
            None => last.push(i),
        }
    }
    last.sort_by_key(|i| past[*i].0.sock);
    let mut out: Vec<Record> = past.iter().filter(|(r, _)| !is_snapshot(r)).map(|(r, _)| r.clone()).collect();
    for &l in &last {
        let sock = past[l].0.sock;
        let events = past.iter().enumerate().filter(|(i, (r, code))| *code && r.sock == sock && is_snapshot(r) && !last.contains(i));
        out.extend(events.map(|(_, (r, _))| r.clone()));
        out.push(past[l].0.clone());
    }
    let timer = out.last().map_or(0, |r| r.timer);
    out.push(Record { sock: 0, kind: LIVE_EDGE, timer, peer: 0, data: vec![] });
    out
}

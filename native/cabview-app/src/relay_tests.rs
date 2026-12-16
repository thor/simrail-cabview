// Ported from the Node relay's tests (server/hook-stream.test.mjs).
use super::*;
use crate::hook::Hook;
use std::sync::Mutex;
use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};

fn rec(sock: u8, kind: u8, timer: i64, peer: u64, data: Vec<u8>) -> Rec {
    Arc::new(Record { sock, kind, timer, peer, data })
}
// A hook record: kind 5 send_to / 6 broadcast / 7 broadcast_tid on channel `sock`.
fn send(sock: u8, kind: u8, (t, i): (&str, u32), target: u32, payload: &[u8], timer: i64) -> Rec {
    rec(sock, kind, timer, peer(tag(t), i), [&target.to_le_bytes()[..], payload].concat())
}
fn open(sock: u8, name: &str, env: u64) -> Rec {
    rec(sock, OPEN, 0, env, name.into())
}
fn member(sock: u8, kind: u8, (t, i): (&str, u32), timer: i64) -> Rec {
    rec(sock, kind, timer, peer(tag(t), i), vec![])
}
fn inst(id: u64, text: &str, kind: u8) -> Rec {
    rec(255, kind, 0, id, text.into())
}
fn name(peer: u64) -> String {
    format!("{}{}", String::from_utf8_lossy(&tag_of(peer).to_be_bytes()), index_of(peer))
}
fn show(recs: &[Record]) -> Vec<String> {
    recs.iter()
        .filter(|r| r.kind != LIVE_EDGE)
        .map(|r| match r.kind {
            JOIN => format!("{} join {}", r.sock, name(r.peer)),
            LEAVE => format!("{} leave {}", r.sock, name(r.peer)),
            _ => format!("{} {}: {}", r.sock, name(r.peer), String::from_utf8_lossy(&r.data)),
        })
        .collect()
}
fn dmi(index: Option<u32>) -> Translator {
    Translator::new(&Pick { socks: vec![(4, Sock { sock: 1, tag: tag("DMI_") })], index, main: 4, main_seq: 0 })
}
fn translate(t: &mut Translator, recs: &[Rec]) -> Vec<Record> {
    recs.iter().flat_map(|r| t.push(r)).collect()
}
fn ids(p: Option<Pick>) -> String {
    p.map_or("none".into(), |p| p.ids())
}
const EVC5: (&str, u32) = ("EVC_", 5);

#[test]
fn translation_what_a_dmi_receives_after_a_synthesized_join() {
    let (dmi_, evc) = (tag("DMI_"), tag("EVC_"));
    let out = translate(
        &mut dmi(None),
        &[
            send(4, 7, EVC5, dmi_, b"json(a)", 0), // broadcast_tid DMI_: ours
            send(4, 7, EVC5, evc, b"nope", 0),     // to another tag
            send(9, 7, EVC5, dmi_, b"other channel", 0),
            send(4, 7, ("DMI_", 6), evc, b"Start()", 0), // our own send: learns index 6
            send(4, 5, EVC5, 6, b"setSerie(x)", 0),      // send_to us
            send(4, 5, EVC5, 7, b"to the other DMI", 0),
            send(4, 6, ("DMI_", 7), 0, b"bcast", 0), // another DMI's broadcast
            send(4, 6, ("DMI_", 6), 0, b"own bcast", 0),
        ],
    );
    assert_eq!(show(&out), ["1 join EVC_5", "1 EVC_5: json(a)", "1 EVC_5: setSerie(x)", "1 join DMI_7", "1 DMI_7: bcast"]);
}

#[test]
fn translation_while_the_own_index_is_unknown() {
    let out = translate(
        &mut dmi(None),
        &[
            send(4, 7, EVC5, tag("DMI_"), b"json", 0),
            send(4, 5, EVC5, 12, b"to 12", 0),
            send(4, 5, ("DMI_", 12), 5, b"to the EVC", 0), // learns 12
            send(4, 5, EVC5, 13, b"to 13", 0),
        ],
    );
    assert_eq!(show(&out), ["1 join EVC_5", "1 EVC_5: json", "1 EVC_5: to 12"]);
    assert_eq!(show(&dmi(Some(13)).push(&send(4, 5, EVC5, 12, b"x", 0))), ["1 join EVC_5"]);
}

#[test]
fn translation_joins_and_leaves_own_tag_once_the_index_is_known() {
    let out = translate(
        &mut dmi(None),
        &[
            member(4, JOINED, ("DMI_", 1), 0), // Unity's DMI_: maybe us, not passed on yet
            member(4, JOINED, EVC5, 0),
            member(4, JOINED, ("DMI_", 6), 0),                   // us
            send(4, 5, EVC5, 6, b"setSerie(x)", 0),              // no second join
            send(4, 7, ("DMI_", 6), tag("EVC_"), b"Start()", 0), // learns 6
            member(4, JOINED, ("DMI_", 7), 0),                   // another DMI: passed on
            send(4, 5, EVC5, 1, b"to Unity", 0),                 // index 1 isn't ours
            member(4, LEFT, EVC5, 0),
            member(4, LEFT, EVC5, 0),          // only once
            member(4, LEFT, ("DMI_", 6), 0),   // our own leave
            member(9, JOINED, ("EVC_", 8), 0), // another channel
        ],
    );
    assert_eq!(show(&out), ["1 join EVC_5", "1 EVC_5: setSerie(x)", "1 join DMI_7", "1 leave EVC_5"]);
}

#[test]
fn translation_a_new_evc_replaces_the_last_one() {
    let (dmi_, evc) = (tag("DMI_"), tag("EVC_"));
    let out = translate(
        &mut dmi(None),
        &[
            send(4, 7, ("EVC_", 4), dmi_, b"json(cab A)", 0),
            send(4, 7, EVC5, dmi_, b"json(cab B)", 0), // no leave of EVC_4 from an older DLL
            member(4, LEFT, ("EVC_", 4), 0),           // a late one changes nothing
            member(4, JOINED, ("EVC_", 6), 0),         // a DLL join replaces too
            send(4, 7, ("DMI_", 3), evc, b"ack", 0),   // own tag: no replacing
            send(4, 7, ("DMI_", 7), evc, b"other DMI", 0),
        ],
    );
    let want =
        ["1 join EVC_4", "1 EVC_4: json(cab A)", "1 leave EVC_4", "1 join EVC_5", "1 EVC_5: json(cab B)", "1 leave EVC_5", "1 join EVC_6", "1 join DMI_7"];
    assert_eq!(show(&out), want);
}

// A Hook on a clock the test moves, fed by the test instead of a socket.
fn hook(relay: Relay) -> (Arc<Hook>, Arc<AtomicI64>) {
    let clock = Arc::new(AtomicI64::new(100000));
    let c = clock.clone();
    (Hook::new(relay, Arc::new(|_| {}), Arc::new(move || c.load(Ordering::Relaxed))), clock)
}
fn add(h: &Hook, recs: &[Rec]) {
    h.add(recs.iter().map(|r| (**r).clone()).collect());
}
// A page's stream: every record up to its end; `on` sees each batch first.
fn stream(h: &Arc<Hook>, module: &str, block: Option<&str>, mut on: impl FnMut(&[Record])) -> Vec<Record> {
    let pick = h.lock().relay.pick(module, block, h.now()).expect("a pick");
    let mut seen = vec![];
    h.stream(&pick, module, block, &mut |b| {
        if b.is_empty() {
            return Ok(()); // the idle check that the client is still there
        }
        seen.extend_from_slice(b);
        on(b);
        Ok(())
    })
    .unwrap();
    seen
}
fn edge(b: &[Record]) -> bool {
    b.last().is_some_and(|r| r.kind == LIVE_EDGE)
}
// The stream until its channel `id` is reopened right after the live edge.
fn history(h: &Arc<Hook>, module: &str, block: Option<&str>, id: u8, name: &str) -> Vec<Record> {
    stream(h, module, block, |b| {
        if edge(b) {
            add(h, &[open(id, name, 0)]);
        }
    })
}

#[test]
fn stream_serves_the_dlls_history_without_counting_it_as_activity() {
    let (h, clock) = hook(Relay::default());
    add(&h, &[inst(0, "hook", OPEN), open(0, "evc_dmi", 0), open(1, "evc_dmi", 0), inst(0, "history", OPEN)]);
    add(&h, &[member(0, JOINED, EVC5, 3), send(0, 5, EVC5, 6, b"setSerie(x)", 4), inst(0, "live", OPEN)]);
    assert_eq!(h.lock().relay.channels[&0].count, 0);
    add(&h, &[send(1, 6, ("EVC_", 9), 0, b"live elsewhere", 50)]);
    assert_eq!(ids(h.lock().relay.pick("dmi", None, clock.load(Ordering::Relaxed))), "1");
    assert_eq!(show(&history(&h, "dmi", Some("0"), 0, "evc_dmi")), ["1 join EVC_5", "1 EVC_5: setSerie(x)"]);
}

#[test]
fn stream_history_per_sending_socket_dropped_at_its_leave_kept_past_the_tail() {
    let (h, _) = hook(Relay::new(20, 30));
    add(&h, &[open(0, "evc_dmi", 0), member(0, JOINED, EVC5, 1), send(0, 5, EVC5, 3, b"setSerie(a)", 2)]);
    for i in 0..10 {
        add(&h, &[send(0, 7, EVC5, tag("DMI_"), format!("json({i})").as_bytes(), 3 + i)]);
    }
    add(&h, &[member(0, LEFT, EVC5, 20), member(0, JOINED, ("EVC_", 6), 21), send(0, 5, ("EVC_", 6), 3, b"setSerie(b)", 22)]);
    for i in 0..10 {
        add(&h, &[send(0, 7, ("EVC_", 6), tag("DMI_"), format!("json({i})").as_bytes(), 23 + i)]);
    }
    assert_eq!(show(&history(&h, "dmi", Some("0"), 0, "evc_dmi")), ["1 join EVC_6", "1 EVC_6: setSerie(b)", "1 EVC_6: json(8)", "1 EVC_6: json(9)"]);
}

#[test]
fn stream_without_joins_a_new_socket_with_the_same_tag_replaces_the_last_ones_history() {
    let (h, _) = hook(Relay::new(20, 30));
    add(&h, &[open(0, "evc_dmi", 0), send(0, 5, EVC5, 3, b"setSerie(a)", 2), send(0, 7, ("DMI_", 3), tag("EVC_"), b"ack", 3)]);
    add(&h, &[send(0, 5, ("EVC_", 6), 3, b"setSerie(b)", 22)]);
    for i in 0..10 {
        add(&h, &[send(0, 7, ("EVC_", 6), tag("DMI_"), format!("json({i})").as_bytes(), 23 + i)]);
    }
    let heads: Vec<String> = h.lock().relay.channels[&0].heads.iter().map(|(p, _)| name(*p)).collect();
    assert_eq!(heads, ["DMI_3", "EVC_6"]);
    assert_eq!(show(&history(&h, "dmi", Some("0"), 0, "evc_dmi")), ["1 join EVC_6", "1 EVC_6: setSerie(b)", "1 EVC_6: json(8)", "1 EVC_6: json(9)"]);
}

#[test]
fn pick_channels_socket_order_newest_channel_io_after_its_pyscreen_block_pin() {
    let mut r = Relay::default();
    for (id, name) in [(0, "pyscreen"), (1, "io"), (2, "evc_dmi"), (3, "pyscreen"), (4, "io"), (5, "evc_dmi")] {
        r.add(&open(id, name, 0), 0);
    }
    let socks = |p: Pick| p.socks.iter().map(|(id, s)| format!("{id}->{}:{}", s.sock, String::from_utf8_lossy(&s.tag.to_be_bytes()))).collect::<Vec<_>>();
    assert_eq!(socks(r.pick("36wed", None, 0).unwrap()), ["3->1:DIS_", "4->2:PNL_"]);
    assert_eq!(socks(r.pick("koliber", None, 0).unwrap()), ["3->1:DIS_"]);
    assert_eq!(socks(r.pick("dmi", None, 0).unwrap()), ["5->1:DMI_"]);
    assert_eq!(socks(r.pick("36wed", Some("0"), 0).unwrap()), ["0->1:DIS_", "1->2:PNL_"]);
    assert_eq!(r.pick("dmi", Some("2:13"), 0).unwrap().index, Some(13));
    assert_eq!(r.pick("dmi", Some("0"), 0), None);
    assert_eq!(Relay::default().pick("dmi", None, 0), None);
}

#[test]
fn stream_last_snapshot_only_live_edge_live_records_end_on_reopen() {
    let (h, _) = hook(Relay::new(12, 32 << 20));
    let snap = |n: u8| [2, 0, 0, 0, n, 0, 0, 0]; // pyscreen type 2
    let py = |payload: &[u8], timer| send(0, 7, ("SRC_", 1), tag("DIS_"), payload, timer);
    add(&h, &[open(0, "pyscreen", 0), py(&[1, 0, 0, 0], 1)]); // schema (head)
    for i in 0..3 {
        add(&h, &[py(&snap(i), 2 + i as i64)]);
    }
    let seen = stream(&h, "36wed", None, |b| {
        if edge(b) {
            add(&h, &[py(&snap(9), 9), open(0, "pyscreen", 0)]);
        }
    });
    let seen: Vec<String> = seen
        .iter()
        .map(|x| match x.kind {
            LIVE_EDGE => "edge".into(),
            JOIN => "join".into(),
            _ => format!("{}/{}", x.data[0], x.data.get(4).map_or("-".into(), |b| b.to_string())),
        })
        .collect();
    assert_eq!(seen, ["join", "1/-", "2/2", "edge", "2/9"]);
}

#[test]
fn connection_drops_a_listener_that_is_not_the_hook_and_follows_resolve() {
    use std::io::Write;
    use std::net::TcpListener;
    let listen = |reply: Option<Vec<u8>>| {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let mut held = vec![];
            for mut c in l.incoming().flatten() {
                if let Some(bytes) = &reply {
                    let _ = c.write_all(bytes);
                }
                held.push(c); // silent: keep it open
            }
        });
        port
    };
    let mut hello = vec![];
    Record { sock: 255, kind: OPEN, timer: 0, peer: 1, data: b"hook".to_vec() }.encode(&mut hello);
    let ports = [listen(Some(b"HTTP/1.1 400 Bad Request\r\n\r\n".to_vec())), listen(None), listen(Some(hello))];
    let logs = Arc::new(Mutex::new(Vec::<String>::new()));
    let l = logs.clone();
    let h = Hook::new(Relay::default(), Arc::new(move |line| l.lock().unwrap().push(line.into())), Arc::new(|| 0i64));
    let attempt = AtomicUsize::new(0);
    h.connect_with(move || format!("127.0.0.1:{}", ports[attempt.fetch_add(1, Ordering::Relaxed).min(2)]));
    for _ in 0..200 {
        if h.lock().relay.connected {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert!(h.lock().relay.connected, "{:?}", logs.lock().unwrap());
    assert_eq!(h.lock().addr, format!("127.0.0.1:{}", ports[2]));
    assert_eq!(logs.lock().unwrap().iter().filter(|l| l.contains("is not the hook")).count(), 2);
    h.stop();
}

// A relay on a clock, ids like the first live run on the Impuls (4 environments).
fn clocked(r: &mut Relay) {
    for (id, name, env) in [(2, "pyscreen", 0xa), (3, "io", 0xa), (4, "pyscreen", 0xb), (5, "pyscreen", 0xc), (6, "io", 0xc), (7, "pyscreen", 0xd)] {
        r.add(&open(id, name, env), 0);
    }
}
fn dis(sock: u8, text: &[u8]) -> Rec {
    send(sock, 7, ("SRC_", 1), tag("DIS_"), text, 0)
}

#[test]
fn pick_channels_the_busiest_pyscreen_its_io_from_the_same_environment() {
    let (mut r, mut t) = (Relay::default(), 100000);
    clocked(&mut r);
    assert_eq!(ids(r.pick("36wed", None, t)), "7"); // all silent: the newest (no io in its env)
    for _ in 0..20 {
        r.add(&dis(2, b"x"), t);
    }
    r.add(&dis(7, b"one"), t);
    assert_eq!(ids(r.pick("36wed", None, t)), "2,3");
    t += 20000; // cab end changed: 2 goes quiet, 5 is busy
    for _ in 0..3 {
        r.add(&dis(5, b"x"), t);
    }
    assert_eq!(ids(r.pick("36wed", None, t)), "5,6");
    assert_eq!(ids(r.pick("36wed", Some("4"), t)), "4");
    // Without environments (older DLL): the first io opened after the pyscreen.
    let mut old = Relay::default();
    for (id, name) in [(0, "pyscreen"), (1, "io"), (2, "pyscreen"), (3, "io")] {
        old.add(&open(id, name, 0), 0);
    }
    assert_eq!(ids(old.pick("36wed", Some("0"), t)), "0,1");
}

#[test]
fn instances_module_and_environment_loaded_list_active_first_old_records_accepted() {
    let (mut r, t) = (Relay::default(), 100000);
    clocked(&mut r);
    r.add(&open(1, "evc_dmi", 0xe), t);
    for (id, text, kind) in [
        (0, "hook", OPEN),
        (0, "instance", OPEN), // older DLL: no module
        (1, "instance 36wed 0xa", OPEN),
        (2, "instance 36wed 0xc", OPEN),
        (3, "instance koliber 0xd", OPEN),
        (4, "instance ? 0xb", OPEN),    // module made before the hook attached
        (5, "instance dmi 0x99", OPEN), // its env has no channel: picked by name
        (6, "instance koliber 0xd", OPEN),
        (6, "", LEAVE), // destroyed
    ] {
        r.add(&inst(id, text, kind), t);
    }
    assert_eq!(r.instances.keys().copied().collect::<Vec<_>>(), [0, 1, 2, 3, 4, 5]);
    for _ in 0..3 {
        r.add(&dis(5, b"x"), t);
    }
    r.add(&send(1, 7, EVC5, tag("DMI_"), b"json", 0), t);
    let list: Vec<String> = loaded_modules(&r, t)
        .iter()
        .map(|m| format!("{}:{}:0x{:x}:{}:{}", m.instance, m.module, m.env, m.active, m.channels.iter().map(|c| c.0.to_string()).collect::<Vec<_>>().join(",")))
        .collect();
    assert_eq!(list, ["2:36wed:0xc:true:5,6", "5:dmi:0x99:true:1", "1:36wed:0xa:false:2,3", "3:koliber:0xd:false:7"]);
    // A page's pick follows its module's environments: koliber gets its own pyscreen, not the busy one.
    assert_eq!(ids(r.pick("koliber", None, t)), "7");
    assert_eq!(ids(pick_channels(&r.channels, "koliber", None, t, &HashSet::new())), "5");
    assert_eq!(ids(r.pick("36wed", None, t)), "5,6");
}

#[test]
fn late_set_by_the_hello_cleared_by_a_named_instance() {
    let mut r = Relay::default();
    r.add(&inst(0, "hook", OPEN), 0);
    assert!(!r.late);
    r.add(&inst(0, "hook late", OPEN), 0);
    r.add(&inst(1, "instance ? 0xb", OPEN), 0);
    assert!(r.late);
    r.add(&inst(1, "", LEAVE), 0);
    r.add(&inst(2, "instance 36wed 0xc", OPEN), 0); // cab reloaded
    assert!(!r.late);
}

#[test]
fn stream_switches_when_its_channel_goes_quiet_and_another_is_busy_not_before() {
    let mut relay = Relay::default();
    clocked(&mut relay);
    let (h, clock) = hook(relay);
    add(&h, &[dis(2, b"x")]);
    let quiet = Arc::new(AtomicUsize::new(0));
    let mut batches = 0;
    stream(&h, "36wed", None, |b| {
        batches += 1;
        if edge(b) {
            clock.fetch_add(100, Ordering::Relaxed);
            add(&h, &[dis(2, b"live")]);
        } else {
            clock.fetch_add(1500, Ordering::Relaxed);
            add(&h, &[dis(5, b"busy too")]);
            let (h, clock, quiet) = (h.clone(), clock.clone(), quiet.clone());
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(20));
                quiet.store(1, Ordering::Relaxed);
                clock.fetch_add(5000, Ordering::Relaxed);
                add(&h, &[dis(5, b"x")]);
            });
        }
    });
    assert_eq!(quiet.load(Ordering::Relaxed), 1, "kept channel 2 while it was quiet for less than 3 s");
    assert_eq!(batches, 2); // history and edge, the live record; then ended for channel 5
    assert_eq!(ids(h.lock().relay.pick("36wed", None, clock.load(Ordering::Relaxed))), "5,6");
}

#[test]
fn unnamed_channels_named_by_their_tags_history_kept_served_to_a_dmi_page() {
    let (h, _) = hook(Relay::default());
    add(&h, &[open(1, "?0x26a79945100", 0), open(8, "?0x26a79945520", 0), open(9, "?0x1", 0)]);
    assert_eq!(h.lock().relay.pick("dmi", None, 0), None);
    add(&h, &[send(1, 7, EVC5, tag("DMI_"), b"json(a)", 1), send(8, 7, ("SIM_", 1), tag("SRV_"), b"statement", 1), send(9, 6, ("RBC_", 1), 0, b"rbc", 1)]);
    let list: Vec<String> = h.lock().relay.channels.values().map(|c| format!("{}:{}:{}", c.id, c.name, c.kept())).collect();
    assert_eq!(list, ["1:evc_dmi:11", "8:evc_sim:0", "9:?0x1:7"]);
    let seen = stream(&h, "dmi", None, |b| {
        if edge(b) {
            add(&h, &[open(1, "evc_dmi", 0), send(1, 7, EVC5, tag("DMI_"), b"late", 0)]);
        }
    });
    assert_eq!(show(&seen), ["1 join EVC_5", "1 EVC_5: json(a)"]);
}

// 36wed's io: a schema naming the error_code field, states with one f32 per name.
fn io_msg(bytes: &[u8], timer: i64) -> Rec {
    send(1, 7, ("SIM_", 1), tag("PNL_"), bytes, timer)
}
fn io_schema(names: &[&str], timer: i64) -> Rec {
    let text: Vec<u8> = names.iter().flat_map(|n| [n.as_bytes(), b"\0"].concat()).collect();
    let mut body = vec![0u8; 16 + 4 * (names.len() + 1)];
    body[..4].copy_from_slice(&16u32.to_le_bytes());
    let mut o = body.len();
    for (i, n) in names.iter().enumerate() {
        body[16 + 4 * i..20 + 4 * i].copy_from_slice(&(o as u32).to_le_bytes());
        o += n.len() + 1;
    }
    io_msg(&[&[1, 0, 0, 0][..], &body, &text].concat(), timer)
}
fn io_state(code: f32, timer: i64) -> Rec {
    let mut m = vec![0u8; 16];
    m[..4].copy_from_slice(&2u32.to_le_bytes());
    m[8..12].copy_from_slice(&code.to_le_bytes());
    m[12..].copy_from_slice(&(timer as f32).to_le_bytes());
    io_msg(&m, timer)
}
fn io_catch_up(h: &Arc<Hook>) -> Vec<String> {
    let f = |d: &[u8], at| f32::from_le_bytes(d[at..at + 4].try_into().unwrap());
    history(h, "36wed", None, 1, "io")
        .iter()
        .filter(|x| x.kind == MSG)
        .map(|x| match (x.sock, u32_at(&x.data, 0)) {
            (1, _) => "pyscreen".into(),
            (_, 1) => "schema".into(),
            _ => format!("{}@{}", f(&x.data, 8), f(&x.data, 12)),
        })
        .collect()
}

#[test]
fn stream_io_messages_that_raise_or_remove_a_cab_message_reach_a_late_page_in_order() {
    let (h, _) = hook(Relay::new(80, 100));
    add(&h, &[open(0, "pyscreen", 0), open(1, "io", 0), io_schema(&["a", "Physics_Output_General@error_code", "b"], 1)]);
    let mut states = vec![(65.0, 2), (65.0, 3), (0.0, 4), (105.0, 5), (0.0, 6), (67.0, 7), (0.0, 8)];
    states.extend((9..50).map(|t| (0.0, t)));
    states.extend([(-105.0, 50), (0.0, 51)]);
    states.extend((52..90).map(|t| (0.0, t)));
    for (code, t) in states {
        add(&h, &[io_state(code, t)]);
    }
    add(&h, &[send(0, 7, ("SRC_", 1), tag("DIS_"), b"\x02\0\0\0", 95)]); // a pyscreen snapshot, the newest record
    assert!(!h.lock().relay.history(1).iter().any(|x| x.timer > 1 && x.timer < 50), "the raises are gone from the tail");
    // 65 and 67 raised (one message kept each), 105 raised then removed: only the removal.
    // All after the pyscreen state (36wed ignores io codes until it has one).
    assert_eq!(io_catch_up(&h), ["schema", "pyscreen", "65@3", "67@7", "-105@50", "0@89"]);
}

#[test]
fn stream_io_without_the_error_code_name_keeps_only_the_last_state() {
    let (h, _) = hook(Relay::new(80, 100));
    add(&h, &[open(0, "pyscreen", 0), open(1, "io", 0), io_schema(&["a", "other", "b"], 1)]);
    for t in 2..40 {
        add(&h, &[io_state(if t == 2 { 65.0 } else { 0.0 }, t)]);
    }
    assert_eq!(io_catch_up(&h), ["schema", "0@39"]);
}

#[test]
fn io_index_finds_a_name_and_stops_at_the_end_of_the_list() {
    let schema = io_schema(&["a", "Physics_Output_General@error_code"], 0);
    assert_eq!(io_index(&schema.data[8..], ERROR_CODE), Some(1));
    assert_eq!(io_index(&schema.data[8..], "b"), None);
}

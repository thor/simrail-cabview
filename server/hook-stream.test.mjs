import { test } from 'node:test';
import assert from 'node:assert/strict';
import { peerOf, peerParts, LIVE_EDGE } from '../src/tap.mjs';
import { tagName } from '../src/host/bus.mjs';
import { HookTranslator, HookRelay, pickChannels, hookTapStream, loadedModules } from './hook-stream.mjs';

const tag = s => new DataView(new TextEncoder().encode(s).buffer).getUint32(0);
const DMI = tag('DMI_'), EVC = tag('EVC_');
// A hook record: kind 5 send_to / 6 broadcast / 7 broadcast_tid on channel `sock`.
const send = (sock, kind, from, target, text, timer = 0) => {
  const payload = new TextEncoder().encode(text), data = new Uint8Array(4 + payload.length);
  new DataView(data.buffer).setUint32(0, target, true);
  data.set(payload, 4);
  return { sock, kind, timer: BigInt(timer), peer: peerOf(...from), data };
};
const open = (sock, name, env = 0n) => ({ sock, kind: 8, timer: 0n, peer: env, data: new TextEncoder().encode(name) });
const show = recs => recs.map(r => {
  const { tag, index } = peerParts(r.peer);
  return r.kind === 1 ? `${r.sock} join ${tagName(tag)}${index}` : `${r.sock} ${tagName(tag)}${index}: ${new TextDecoder().decode(r.data)}`;
});
const dmi = (opts) => new HookTranslator(new Map([[4, { sock: 1, tag: DMI }]]), opts);

test('translation: what a DMI receives, on its socket, after a synthesized join', () => {
  const t = dmi();
  const out = [
    send(4, 7, [EVC, 5], DMI, 'json(a)'),     // broadcast_tid DMI_: ours
    send(4, 7, [EVC, 5], EVC, 'nope'),        // to another tag
    send(9, 7, [EVC, 5], DMI, 'other channel'),
    send(4, 7, [DMI, 6], EVC, 'Start()'),     // our own send: learns index 6
    send(4, 5, [EVC, 5], 6, 'setSerie(x)'),   // send_to us
    send(4, 5, [EVC, 5], 7, 'to the other DMI'),
    send(4, 6, [DMI, 7], 0, 'bcast'),         // another DMI's broadcast
    send(4, 6, [DMI, 6], 0, 'own bcast'),
  ].flatMap(r => t.push(r));
  assert.deepEqual(show(out), ['1 join EVC_5', '1 EVC_5: json(a)', '1 EVC_5: setSerie(x)', '1 join DMI_7', '1 DMI_7: bcast']);
});

test('translation: while the own index is unknown, send_to any index that is not another tag\'s', () => {
  const t = dmi();
  const out = [
    send(4, 7, [EVC, 5], DMI, 'json'),
    send(4, 5, [EVC, 5], 12, 'to 12'),
    send(4, 5, [DMI, 12], 5, 'to the EVC'),   // learns 12
    send(4, 5, [EVC, 5], 13, 'to 13'),
  ].flatMap(r => t.push(r));
  assert.deepEqual(show(out), ['1 join EVC_5', '1 EVC_5: json', '1 EVC_5: to 12']);
  assert.deepEqual(show(dmi({ index: 13 }).push(send(4, 5, [EVC, 5], 12, 'x'))), ['1 join EVC_5']);
});

const member = (sock, kind, from, timer = 0) => ({ sock, kind, timer: BigInt(timer), peer: peerOf(...from), data: new Uint8Array() });
const showAll = recs => recs.map(r => (r.kind === 2 ? `${r.sock} leave ${tagName(peerParts(r.peer).tag)}${peerParts(r.peer).index}` : show([r])[0]));

test('translation: the DLL\'s joins and leaves (kind 10/11), own-tag peers once the own index is known', () => {
  const t = dmi();
  const out = [
    member(4, 10, [DMI, 1]),                  // Unity's DMI_: maybe us, not passed on yet
    member(4, 10, [EVC, 5]),
    member(4, 10, [DMI, 6]),                  // us
    send(4, 5, [EVC, 5], 6, 'setSerie(x)'),   // no second join
    send(4, 7, [DMI, 6], EVC, 'Start()'),     // learns 6
    member(4, 10, [DMI, 7]),                  // another DMI: passed on
    send(4, 5, [EVC, 5], 1, 'to Unity'),      // index 1 isn't ours
    member(4, 11, [EVC, 5]),
    member(4, 11, [EVC, 5]),                  // only once
    member(4, 11, [DMI, 6]),                  // our own leave
    member(9, 10, [EVC, 8]),                  // another channel
  ].flatMap(r => t.push(r));
  assert.deepEqual(showAll(out), ['1 join EVC_5', '1 EVC_5: setSerie(x)', '1 join DMI_7', '1 leave EVC_5']);
});

test('translation: a new EVC (other cab end activated) replaces the last one, which leaves first', () => {
  const t = dmi();
  const out = [
    send(4, 7, [EVC, 4], DMI, 'json(cab A)'),
    send(4, 7, [EVC, 5], DMI, 'json(cab B)'),  // no leave of EVC_4 from an older DLL
    member(4, 11, [EVC, 4]),                    // a late one changes nothing
    member(4, 10, [EVC, 6]),                    // a DLL join replaces too
    send(4, 7, [DMI, 3], EVC, 'ack'),           // own tag: no replacing
    send(4, 7, [DMI, 7], EVC, 'other DMI'),
  ].flatMap(r => t.push(r));
  assert.deepEqual(showAll(out), ['1 join EVC_4', '1 EVC_4: json(cab A)', '1 leave EVC_4', '1 join EVC_5', '1 EVC_5: json(cab B)',
    '1 leave EVC_5', '1 join EVC_6', '1 join DMI_7']);
});

test('hook stream: the DLL\'s history for a late relay is served, not counted as activity', async () => {
  const clock = { t: 100000 };
  const r = new HookRelay({ now: () => clock.t, log: () => {} });
  r.add(inst(0, 'hook'));
  r.add(open(0, 'evc_dmi'));
  r.add(open(1, 'evc_dmi'));
  r.add(inst(0, 'history'));
  r.add(member(0, 10, [EVC, 5], 3));
  r.add(send(0, 5, [EVC, 5], 6, 'setSerie(x)', 4));
  r.add(inst(0, 'live'));
  assert.equal(r.channels.get(0).count, 0);
  r.add(send(1, 6, [EVC, 9], 0, 'live elsewhere', 50));
  assert.equal(ids(pickChannels(r.channels, 'dmi', undefined, clock.t)), '1');
  const seen = [];
  for await (const batch of hookTapStream(r, pickChannels(r.channels, 'dmi', '0'), { module: 'dmi' })) {
    seen.push(...batch);
    if (batch.at(-1).kind === LIVE_EDGE) r.add(open(0, 'evc_dmi'));
  }
  assert.deepEqual(show(seen.filter(x => x.kind !== LIVE_EDGE)), ['1 join EVC_5', '1 EVC_5: setSerie(x)']);
});

// A dmi page's history after the tail rolled past the current EVC's start-up.
const dmiHistory = async r => {
  const seen = [];
  for await (const batch of hookTapStream(r, pickChannels(r.channels, 'dmi', '0'), { module: 'dmi' })) {
    seen.push(...batch);
    if (batch.at(-1).kind === LIVE_EDGE) r.add(open(0, 'evc_dmi'));
  }
  return showAll(seen.filter(x => x.kind !== LIVE_EDGE));
};

test('hook stream: history per sending socket, dropped at its leave, kept past the tail', async () => {
  const r = new HookRelay({ headBytes: 20, tailBytes: 30, log: () => {} });
  r.add(open(0, 'evc_dmi'));
  r.add(member(0, 10, [EVC, 5], 1));
  r.add(send(0, 5, [EVC, 5], 3, 'setSerie(a)', 2));
  for (let i = 0; i < 10; i++) r.add(send(0, 7, [EVC, 5], DMI, `json(${i})`, 3 + i));
  r.add(member(0, 11, [EVC, 5], 20));
  r.add(member(0, 10, [EVC, 6], 21));
  r.add(send(0, 5, [EVC, 6], 3, 'setSerie(b)', 22));
  for (let i = 0; i < 10; i++) r.add(send(0, 7, [EVC, 6], DMI, `json(${i})`, 23 + i));
  assert.deepEqual(await dmiHistory(r), ['1 join EVC_6', '1 EVC_6: setSerie(b)', '1 EVC_6: json(8)', '1 EVC_6: json(9)']);
});

test('hook stream: from a DLL without joins, a new socket with the same tag replaces the last one\'s history', async () => {
  const r = new HookRelay({ headBytes: 20, tailBytes: 30, log: () => {} });
  r.add(open(0, 'evc_dmi'));
  r.add(send(0, 5, [EVC, 5], 3, 'setSerie(a)', 2));
  r.add(send(0, 7, [DMI, 3], EVC, 'ack', 3));
  r.add(send(0, 5, [EVC, 6], 3, 'setSerie(b)', 22));
  for (let i = 0; i < 10; i++) r.add(send(0, 7, [EVC, 6], DMI, `json(${i})`, 23 + i));
  assert.deepEqual([...r.channels.get(0).heads.keys()].map(p => tagName(peerParts(p).tag) + peerParts(p).index), ['DMI_3', 'EVC_6']);
  assert.deepEqual(await dmiHistory(r), ['1 join EVC_6', '1 EVC_6: setSerie(b)', '1 EVC_6: json(8)', '1 EVC_6: json(9)']);
});

test('pickChannels: socket order, newest channel, io after its pyscreen, block pin', () => {
  const r = new HookRelay();
  for (const [id, name] of [[0, 'pyscreen'], [1, 'io'], [2, 'evc_dmi'], [3, 'pyscreen'], [4, 'io'], [5, 'evc_dmi']]) r.add(open(id, name));
  const socks = p => [...p.socks].map(([id, s]) => `${id}->${s.sock}:${tagName(s.tag)}`);
  assert.deepEqual(socks(pickChannels(r.channels, '36wed')), ['3->1:DIS_', '4->2:PNL_']);
  assert.deepEqual(socks(pickChannels(r.channels, 'koliber')), ['3->1:DIS_']);
  assert.deepEqual(socks(pickChannels(r.channels, 'dmi')), ['5->1:DMI_']);
  assert.deepEqual(socks(pickChannels(r.channels, '36wed', '0')), ['0->1:DIS_', '1->2:PNL_']);
  assert.equal(pickChannels(r.channels, 'dmi', '2:13').index, 13);
  assert.equal(pickChannels(r.channels, 'dmi', '0'), null);
  assert.equal(pickChannels(new HookRelay().channels, 'dmi'), null);
});

test('hook stream: history (last snapshot only), live edge, live records, end on reopen', async () => {
  const r = new HookRelay({ headBytes: 12 });
  const snap = n => { const d = new Uint8Array(8); d[0] = 2; d[4] = n; return d; }; // pyscreen type 2
  const SRC = tag('SRC_'), DIS = tag('DIS_');
  const py = (payload, timer) => { const data = new Uint8Array(4 + payload.length); new DataView(data.buffer).setUint32(0, DIS, true); data.set(payload, 4); return { sock: 0, kind: 7, timer: BigInt(timer), peer: peerOf(SRC, 1), data }; };
  r.add(open(0, 'pyscreen'));
  r.add(py(new Uint8Array([1, 0, 0, 0]), 1)); // schema (head)
  for (let i = 0; i < 3; i++) r.add(py(snap(i), 2 + i));
  const seen = [];
  const stream = hookTapStream(r, pickChannels(r.channels, '36wed'), { module: '36wed' });
  for await (const batch of stream) {
    for (const x of batch) seen.push(x.kind === LIVE_EDGE ? 'edge' : x.kind === 1 ? 'join' : `${x.data[0]}/${x.data[4] ?? '-'}`);
    if (seen.at(-1) === 'edge') { r.add(py(snap(9), 9)); setTimeout(() => r.add(open(0, 'pyscreen')), 10); }
  }
  assert.deepEqual(seen, ['join', '1/-', '2/2', 'edge', '2/9']);
});

test('HookRelay: drops a listener that is not the hook, follows resolve() to the one that is', async () => {
  const { createServer } = await import('node:net');
  const { encodeRecord } = await import('../src/tap.mjs');
  const listen = s => new Promise(ok => s.listen(0, '127.0.0.1', () => ok(s.address().port)));
  const http = createServer(c => c.end('HTTP/1.1 400 Bad Request\r\n\r\n'));
  const silent = createServer(() => {});
  const hook = createServer(c => c.write(encodeRecord({ sock: 255, kind: 8, timer: 0n, peer: 1n, data: new TextEncoder().encode('hook') })));
  const ports = [await listen(http), await listen(silent), await listen(hook)];
  const logs = [];
  let attempt = 0;
  const r = new HookRelay({ resolve: () => ({ host: '127.0.0.1', port: ports[Math.min(attempt++, 2)] }), retry: 20, verify: 200, log: l => logs.push(l) }).start();
  try {
    for (let i = 0; i < 100 && !r.connected; i++) await new Promise(ok => setTimeout(ok, 20));
    assert.ok(r.connected);
    assert.equal(r.port, ports[2]);
    assert.equal(logs.filter(l => l.includes('is not the hook')).length, 2);
  } finally {
    r.stop();
    for (const s of [http, silent, hook]) s.close();
  }
});

// A relay on a clock the test moves; ids listed like the first live run on the Impuls (4 environments).
const clocked = () => {
  const clock = { t: 100000 };
  const r = new HookRelay({ now: () => clock.t, log: () => {} });
  for (const [id, name, env] of [[2, 'pyscreen', 0xan], [3, 'io', 0xan], [4, 'pyscreen', 0xbn], [5, 'pyscreen', 0xcn], [6, 'io', 0xcn], [7, 'pyscreen', 0xdn]]) r.add(open(id, name, env));
  return { r, clock };
};
const SRC = tag('SRC_'), DIS = tag('DIS_');
const ids = p => [...p.socks.keys()].join(',');

test('pickChannels: the busiest pyscreen, its io from the same environment', () => {
  const { r, clock } = clocked();
  assert.equal(ids(pickChannels(r.channels, '36wed', undefined, clock.t)), '7'); // all silent: the newest (no io in its env)
  for (let i = 0; i < 20; i++) r.add(send(2, 7, [SRC, 1], DIS, 'x'));
  r.add(send(7, 7, [SRC, 1], DIS, 'one'));
  assert.equal(ids(pickChannels(r.channels, '36wed', undefined, clock.t)), '2,3');
  clock.t += 20000; // cab end changed: 2 goes quiet, 5 is busy
  for (let i = 0; i < 3; i++) r.add(send(5, 7, [SRC, 1], DIS, 'x'));
  assert.equal(ids(pickChannels(r.channels, '36wed', undefined, clock.t)), '5,6');
  assert.equal(ids(pickChannels(r.channels, '36wed', '4', clock.t)), '4');
  // Without environments (older DLL): the first io opened after the pyscreen.
  const old = new HookRelay();
  for (const [id, name] of [[0, 'pyscreen'], [1, 'io'], [2, 'pyscreen'], [3, 'io']]) old.add(open(id, name));
  assert.equal(ids(pickChannels(old.channels, '36wed', '0')), '0,1');
});

const inst = (id, text, kind = 8) => ({ sock: 255, kind, timer: 0n, peer: BigInt(id), data: new TextEncoder().encode(text) });

test('instances: module and environment per instance, loaded list active first, old records accepted', () => {
  const { r, clock } = clocked();
  r.add(open(1, 'evc_dmi', 0xen));
  r.add(inst(0, 'hook'));
  r.add(inst(0, 'instance'));               // older DLL: no module
  r.add(inst(1, 'instance 36wed 0xa'));
  r.add(inst(2, 'instance 36wed 0xc'));
  r.add(inst(3, 'instance koliber 0xd'));
  r.add(inst(4, 'instance ? 0xb'));         // module made before the hook attached
  r.add(inst(5, 'instance dmi 0x99'));      // its env has no channel: picked by name
  r.add(inst(6, 'instance koliber 0xd'));
  r.add(inst(6, '', 2));                    // destroyed
  assert.deepEqual([...r.instances.keys()], [0n, 1n, 2n, 3n, 4n, 5n]);
  for (let i = 0; i < 3; i++) r.add(send(5, 7, [SRC, 1], DIS, 'x'));
  r.add(send(1, 7, [EVC, 5], DMI, 'json'));
  const list = loadedModules(r, clock.t).map(m => `${m.instance}:${m.module}:${m.env}:${m.active}:${m.channels.map(c => c.id)}`);
  assert.deepEqual(list, ['2:36wed:0xc:true:5,6', '5:dmi:0x99:true:1', '1:36wed:0xa:false:2,3', '3:koliber:0xd:false:7']);
  // A page's pick follows its module's environments: koliber gets its own pyscreen, not the busy one.
  assert.equal(ids(pickChannels(r.channels, 'koliber', undefined, clock.t, r.envsOf('koliber'))), '7');
  assert.equal(ids(pickChannels(r.channels, 'koliber', undefined, clock.t)), '5');
  assert.equal(ids(pickChannels(r.channels, '36wed', undefined, clock.t, r.envsOf('36wed'))), '5,6');
});

test('late: set by the hello `hook late`, kept by instances made before the hook, cleared by a named one', () => {
  const r = new HookRelay({ log: () => {} });
  r.add(inst(0, 'hook'));
  assert.equal(r.late, false);
  r.add(inst(0, 'hook late'));
  r.add(inst(1, 'instance ? 0xb'));
  assert.equal(r.late, true);
  r.add(inst(1, '', 2));
  r.add(inst(2, 'instance 36wed 0xc')); // cab reloaded
  assert.equal(r.late, false);
});

test('hook stream: switches when its channel goes quiet and another is busy, not before', async () => {
  const { r, clock } = clocked();
  r.add(send(2, 7, [SRC, 1], DIS, 'x'));
  const stream = hookTapStream(r, pickChannels(r.channels, '36wed', undefined, clock.t), { module: '36wed' });
  let n = 0, quiet = false;
  for await (const batch of stream) {
    n++;
    if (n === 3) { clock.t += 1500; r.add(send(5, 7, [SRC, 1], DIS, 'busy too')); setTimeout(() => { quiet = true; clock.t += 5000; r.add(send(5, 7, [SRC, 1], DIS, 'x')); }, 20); }
    if (n < 3 && batch.at(-1).kind === LIVE_EDGE) { clock.t += 100; r.add(send(2, 7, [SRC, 1], DIS, 'live')); }
  }
  assert.ok(quiet, 'kept channel 2 while it was quiet for less than 3 s');
  assert.equal(n, 3); // history, edge, the live record; then ended for channel 5
  assert.equal(ids(pickChannels(r.channels, '36wed', undefined, clock.t)), '5,6');
});

test('unnamed channels: named by their tags, history kept, served to a dmi page', async () => {
  const r = new HookRelay({ log: () => {} });
  r.add(open(1, '?0x26a79945100'));
  r.add(open(8, '?0x26a79945520'));
  r.add(open(9, '?0x1'));
  assert.equal(pickChannels(r.channels, 'dmi'), null);
  r.add(send(1, 7, [EVC, 5], DMI, 'json(a)', 1));
  r.add(send(8, 7, [tag('SIM_'), 1], tag('SRV_'), 'statement', 1));
  r.add(send(9, 6, [tag('RBC_'), 1], 0, 'rbc', 1));
  assert.deepEqual([...r.channels.values()].map(c => `${c.id}:${c.name}:${r.kept(c)}`), ['1:evc_dmi:11', '8:evc_sim:0', '9:?0x1:7']);
  const seen = [];
  for await (const batch of hookTapStream(r, pickChannels(r.channels, 'dmi'), { module: 'dmi' })) {
    seen.push(...batch);
    if (batch.at(-1).kind === LIVE_EDGE) { r.add(open(1, 'evc_dmi')); r.add(send(1, 7, [EVC, 5], DMI, 'late')); }
  }
  assert.deepEqual(show(seen.filter(x => x.kind !== LIVE_EDGE)), ['1 join EVC_5', '1 EVC_5: json(a)']);
});

// 36wed's io: a schema naming the error_code field, states with one f32 per name.
const SIM = tag('SIM_'), PNL = tag('PNL_');
const ioMsg = (bytes, timer) => {
  const data = new Uint8Array(4 + bytes.length);
  new DataView(data.buffer).setUint32(0, PNL, true);
  data.set(bytes, 4);
  return { sock: 1, kind: 7, timer: BigInt(timer), peer: peerOf(SIM, 1), data };
};
const ioSchema = (names, timer) => {
  const text = new TextEncoder().encode(names.map(n => n + '\0').join(''));
  const body = new Uint8Array(16 + 4 * (names.length + 1) + text.length), dv = new DataView(body.buffer);
  dv.setUint32(0, 16, true);
  let o = 16 + 4 * (names.length + 1);
  body.set(text, o);
  names.forEach((n, i) => { dv.setUint32(16 + 4 * i, o, true); o += n.length + 1; });
  return ioMsg(new Uint8Array([1, 0, 0, 0, ...body]), timer);
};
const ioState = (code, timer) => {
  const m = new Uint8Array(4 + 4 * 3), dv = new DataView(m.buffer);
  dv.setUint32(0, 2, true);
  dv.setFloat32(4 + 4 * 1, code, true);
  dv.setFloat32(4 + 4 * 2, timer, true);
  return ioMsg(m, timer);
};
const ioCatchUp = async r => {
  const seen = [];
  for await (const batch of hookTapStream(r, pickChannels(r.channels, '36wed'), { module: '36wed' })) {
    seen.push(...batch);
    if (batch.at(-1).kind === LIVE_EDGE) r.add(open(1, 'io'));
  }
  return seen.filter(x => x.kind === 3).map(x => {
    if (x.sock === 1) return 'pyscreen';
    const dv = new DataView(x.data.buffer, x.data.byteOffset, x.data.length);
    return dv.getUint32(0, true) === 1 ? 'schema' : `${dv.getFloat32(8, true)}@${dv.getFloat32(12, true)}`;
  });
};

test('hook stream: io messages that raise or remove a cab message reach a late page, past the tail, in order', async () => {
  const r = new HookRelay({ headBytes: 80, tailBytes: 100, log: () => {} });
  r.add(open(0, 'pyscreen'));
  r.add(open(1, 'io'));
  r.add(ioSchema(['a', 'Physics_Output_General@error_code', 'b'], 1));
  const states = [[65, 2], [65, 3], [0, 4], [105, 5], [0, 6], [67, 7], [0, 8]];
  for (let t = 9; t < 50; t++) states.push([0, t]);
  states.push([-105, 50], [0, 51]);
  for (let t = 52; t < 90; t++) states.push([0, t]);
  for (const [code, t] of states) r.add(ioState(code, t));
  r.add(send(0, 7, [tag('SRC_'), 1], tag('DIS_'), '\x02\0\0\0', 95)); // a pyscreen snapshot, the newest record
  assert.ok(!r.history(1).some(x => x.timer < 50n && x.timer > 1n), 'the raises are gone from the tail');
  // 65 and 67 raised (one message kept each), 105 raised then removed: only the removal.
  // All after the pyscreen state (36wed ignores io codes until it has one).
  assert.deepEqual(await ioCatchUp(r), ['schema', 'pyscreen', '65@3', '67@7', '-105@50', '0@89']);
});

test('hook stream: io without the error_code name keeps only the last state', async () => {
  const r = new HookRelay({ headBytes: 80, tailBytes: 100, log: () => {} });
  r.add(open(0, 'pyscreen'));
  r.add(open(1, 'io'));
  r.add(ioSchema(['a', 'other', 'b'], 1));
  for (let t = 2; t < 40; t++) r.add(ioState(t === 2 ? 65 : 0, t));
  assert.deepEqual(await ioCatchUp(r), ['schema', '0@39']);
});

// A scripted RBC and the balise group that sends a train to it, for running
// evc.wasm into Level 2 / FS without the game. It answers the EVC the way
// the game's RBC did in capture 20261203-135454 (see docs/protocol-etcs.md):
//   155 initiation        -> 32 configuration determination (version 2.1)
//   159 session est.      -> 24 general message with position report parameters
//   129 train data        -> 8 ack of train data
//   136 / 157 / 132       -> track the train's LRBG; MA (message 3) every MA_EVERY_MS
//                            once train data is acknowledged and the LRBG is known
// The track is synthetic: an MA of `maLength` m beyond the train, a flat
// gradient and a static speed profile, all referenced to the train's LRBG.
// Environment-neutral; poll() runs from the host's step.
import { KIND, tagName, tagValue } from './host/bus.mjs';
import { decodeRadio, encodeRadio, encodeTelegram, packet } from './euroradio.mjs';

const UNKNOWN_LRBG = 0xffffff;
const field = (p, name) => {
  const f = p?.fields?.find(s => s.startsWith(`${name}=`));
  return f === undefined ? undefined : parseFloat(f.slice(name.length + 1));
};

export class ScriptedRbc {
  constructor({ bus, clock, maLength = 4000, maEveryMs = 3000, ssp = [[0, 160], [32000, 'end']], gradient = [[0, 0], [32000, 255]], log = () => {} }) {
    Object.assign(this, { bus, clock, maLength, maEveryMs, ssp, gradient, log });
    this.inbox = [];
    this.lrbg = UNKNOWN_LRBG;
    this.lastMa = -Infinity;
    this.trainDataAcked = false;
  }

  // Join rbc_<phone> once the EVC opens it, answer what arrived, send MAs.
  poll() {
    if (!this.ep) {
      const name = [...this.bus.channels.keys()].find(c => c.startsWith('rbc_'));
      if (!name) return;
      this.ep = this.bus.join(name, tagValue('RBC_'), e => this.inbox.push(e));
      this.log(`joined ${name}`);
    }
    for (const e of this.inbox.splice(0)) if (e.kind === KIND.MESSAGE && tagName(e.tag) === 'EVC_') this.receive(e.data);
    if (this.trainDataAcked && this.lrbg !== UNKNOWN_LRBG && this.clock.now() - this.lastMa >= this.maEveryMs) this.sendMa();
  }

  receive(data) {
    const m = decodeRadio(data, true);
    this.log(`EVC->RBC ${m.id} ${m.name}${m.error ? ` (${m.error})` : ''}`);
    const report = m.packets.find(p => p.id === 0);
    if (report) {
      this.lrbg = field(report, 'NID_LRBG');
      this.dLrbg = field(report, 'D_LRBG') ?? 0;
    }
    if (m.id === 155) this.send(32, { fields: [[7, 33]] });
    else if (m.id === 159) this.send(24, { packets: [packet.positionReport({ cycle: 5 })] });
    else if (m.id === 129) {
      this.send(8, { fields: [[32, field(m, 'T_TRAIN') ?? 0]] });
      this.trainDataAcked = true;
    } else if (m.id === 132 && this.trainDataAcked && this.lrbg !== UNKNOWN_LRBG) this.sendMa();
  }

  sendMa() {
    this.lastMa = this.clock.now();
    this.send(3, {
      packets: [
        packet.ma({ endSection: Math.round(this.dLrbg) + this.maLength, dangerPoint: 100, vRelease: 20 }),
        packet.gradient(this.gradient),
        packet.ssp(this.ssp),
      ],
    });
  }

  send(id, opts) {
    const data = encodeRadio({ id, tTrain: Math.floor(this.clock.now() / 10) % 2 ** 32, nidLrbg: this.lrbg, ...opts });
    this.log(`RBC->EVC ${id}`);
    this.ep.broadcastTag(tagValue('EVC_'), data);
  }
}

// The two telegrams of a balise group that opens a session with the RBC on
// `phone` and orders Level 2 in `at` m (alternatives Level 0 and SHP), like
// the capture's groups 1 and 2 together.
export const levelTwoEntry = ({ nidC = 340, nidBg = 100, nidRbc = 1, phone, at = 60 }) => [
  encodeTelegram({ nidC, nidBg, nPig: 0, nTotal: 1, qLink: 1, packets: [
    packet.session({ nidC, nidRbc, phone }),
    packet.levelTransition({ at, levels: [[3], [0], [1, 26]] }),
  ] }),
  encodeTelegram({ nidC, nidBg, nPig: 1, nTotal: 1, qLink: 1 }),
];

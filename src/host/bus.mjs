// In-process message bus: named channels whose members exchange join, leave
// and message events, like the game's BusRouter. Environment-neutral.
//
// A peer is identified by { tag, index }: tag is the 4-char client id the
// member joined with (e.g. 'DMI_' as big-endian u32), index is unique per bus.
// Guests see a peer as two u32s, peer_lo = tag and peer_hi = index
// (JoinNotification { u32 tag; u32 index } in the modules).

export const KIND = { JOIN: 1, LEAVE: 2, MESSAGE: 3 };

export const tagName = tag => String.fromCharCode(tag >>> 24, (tag >>> 16) & 255, (tag >>> 8) & 255, tag & 255);
export const tagValue = name => [...name].reduce((v, c) => ((v << 8) | c.charCodeAt(0)) >>> 0, 0);

export class Bus {
  constructor() {
    this.channels = new Map(); // name -> Set<Member>
    this.nextIndex = 1;
    this.observers = [];
  }

  // observer({ channel, kind, from, to, data, route }) sees every delivery.
  observe(observer) {
    this.observers.push(observer);
    return () => { this.observers = this.observers.filter(o => o !== observer); };
  }

  // onEvent({ kind, tag, index, data }) is called synchronously; receivers
  // that must not be re-entered queue the event themselves.
  join(channel, tag, onEvent) {
    const members = this.channels.get(channel) ?? new Set();
    this.channels.set(channel, members);
    const self = { tag: tag >>> 0, index: this.nextIndex++, onEvent };
    const endpoint = new Endpoint(this, channel, self);
    // Both sides learn about each other, existing members first.
    for (const m of members) this.deliver(channel, KIND.JOIN, m, self, undefined, 'join');
    for (const m of members) this.deliver(channel, KIND.JOIN, self, m, undefined, 'join');
    members.add(self);
    return endpoint;
  }

  deliver(channel, kind, from, to, data, route) {
    for (const o of this.observers) o({ channel, kind, from, to, data, route });
    to.onEvent({ kind, tag: from.tag, index: from.index, data });
  }

  others(channel, self) {
    return [...(this.channels.get(channel) ?? [])].filter(m => m !== self);
  }
}

export class Endpoint {
  constructor(bus, channel, self) {
    Object.assign(this, { bus, channel, self });
  }

  get tag() { return this.self.tag; }
  get index() { return this.self.index; }

  broadcast(data) {
    for (const m of this.bus.others(this.channel, this.self)) this.bus.deliver(this.channel, KIND.MESSAGE, this.self, m, data, 'broadcast');
  }

  // To every member that joined with this tag.
  broadcastTag(tag, data) {
    for (const m of this.bus.others(this.channel, this.self)) {
      if (m.tag === tag >>> 0) this.bus.deliver(this.channel, KIND.MESSAGE, this.self, m, data, 'broadcast_tid');
    }
  }

  // To the member with this index. Returns false if there is none.
  sendTo(index, data) {
    const m = this.bus.others(this.channel, this.self).find(m => m.index === index >>> 0);
    if (m) this.bus.deliver(this.channel, KIND.MESSAGE, this.self, m, data, 'send_to');
    else for (const o of this.bus.observers) o({ channel: this.channel, kind: KIND.MESSAGE, from: this.self, to: undefined, data, route: `send_to(${index}) unrouted` });
    return !!m;
  }

  leave() {
    const members = this.bus.channels.get(this.channel);
    if (!members?.delete(this.self)) return;
    for (const m of members) this.bus.deliver(this.channel, KIND.LEAVE, this.self, m, undefined, 'leave');
  }
}

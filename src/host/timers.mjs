// The host clock: now() -> ms (number), schedule(ms, callback) -> { cancel() }.
// Environment-neutral. Every host drives a ManualClock: Node loops with
// simulated or Date.now() deltas, the browser with requestAnimationFrame
// deltas, so delay() timers only ever fire inside step() (src/host/loop.mjs),
// never from a stray setTimeout. get_timer hands now() to the guest as i64.

// Time only moves when told to: advance(ms) fires due timers in order, and
// set(t) jumps (used by replays that follow recorded timestamps).
export class ManualClock {
  constructor(start = 0) {
    this.t = start;
    this.timers = [];
    this.seq = 0;
  }

  now() { return this.t; }

  schedule(ms, callback) {
    const timer = { at: this.t + Math.max(0, ms), seq: this.seq++, callback, cancelled: false };
    this.timers.push(timer);
    return { cancel: () => { timer.cancelled = true; } };
  }

  // Fire every timer due at or before the current time, including ones that
  // due timers schedule (a delay(0) loop is bounded by `limit`).
  fireDue(limit = 10000) {
    for (let n = 0; n < limit; n++) {
      const due = this.timers.filter(t => !t.cancelled && t.at <= this.t);
      if (!due.length) break;
      const next = due.reduce((a, b) => (a.at < b.at || (a.at === b.at && a.seq < b.seq) ? a : b));
      this.timers.splice(this.timers.indexOf(next), 1);
      next.callback();
    }
    this.timers = this.timers.filter(t => !t.cancelled);
  }

  // Step through each timer's due time so callbacks see the right now().
  advance(ms) {
    const end = this.t + ms;
    for (;;) {
      const pending = this.timers.filter(t => !t.cancelled && t.at <= end);
      if (!pending.length) break;
      this.t = Math.max(this.t, Math.min(...pending.map(t => t.at)));
      this.fireDue();
    }
    this.t = end;
  }

  set(t) {
    if (t > this.t) this.advance(t - this.t);
  }
}

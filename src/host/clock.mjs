// Clocks for get_timer (bigint milliseconds).

// Set by the feed: during a replay the guest sees the recorded timer.
export class ManualClock {
  time = 0n;
  now() { return this.time; }
  set(t) { this.time = BigInt(t); }
}

// Real time, starting at `start` ms. Survives loops and live feeds, where
// record timers may jump backwards.
export class WallClock {
  #t0 = performance.now();
  constructor(start = 0n, scale = 1) { this.start = BigInt(start); this.scale = scale; }
  now() { return this.start + BigInt(Math.round((performance.now() - this.#t0) * this.scale)); }
}

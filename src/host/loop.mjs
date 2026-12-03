// One host tick for a set of screens sharing a clock (and usually a bus).
// Environment-neutral; Node CLIs and a browser rAF loop drive it the same way.

// Deliver queued bus traffic until no guest has anything left to receive.
export function pumpAll(screens, limit = 1000) {
  for (let n = 0; n < limit; n++) {
    let delivered = 0;
    for (const s of screens) if (!s.base.quitCalled) delivered += s.base.pump();
    if (!delivered) return;
  }
}

// Advance the clock by ms (due delay timers fire), deliver traffic, then ask
// every UI screen for a frame and deliver what drawing sent. Guests that
// called quit() are left alone.
export function step(clock, screens, ms, { beforeFrame = () => {} } = {}) {
  clock.advance(ms);
  pumpAll(screens);
  beforeFrame();
  pumpAll(screens);
  let framed = 0;
  for (const s of screens) if (s.ui && !s.base.quitCalled && s.ui.frame()) framed++;
  pumpAll(screens);
  return framed;
}

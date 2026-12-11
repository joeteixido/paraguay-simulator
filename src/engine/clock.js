// Fixed-tick clock with bounded catch-up. Rendering runs once per animation
// frame, independent of the simulation tick. Excess backlog is dropped (the
// game slows down instead of fast-forwarding through a long hitch).
// `speed` scales simulated time per real millisecond (0.7 = 30% slower).
export function createClock({ tickMs, maxCatchUpTicks, speed = 1, onTick, onFrame, raf = (f) => requestAnimationFrame(f), caf = (id) => cancelAnimationFrame(id) }) {
  let acc = 0;
  let last = null;
  let running = false;
  let handle = 0;

  function frame(t) {
    if (!running) return;
    if (last == null) last = t;
    acc += Math.min((t - last) * speed, tickMs * maxCatchUpTicks);
    last = t;
    let n = 0;
    while (acc >= tickMs && n < maxCatchUpTicks) {
      onTick(tickMs);
      acc -= tickMs;
      n++;
    }
    if (n >= maxCatchUpTicks) acc = 0;
    onFrame();
    if (running) handle = raf(frame);
  }

  return {
    start() {
      if (running) return;
      running = true;
      last = null;
      acc = 0;
      handle = raf(frame);
    },
    stop() {
      running = false;
      caf(handle);
    },
    get running() { return running; },
  };
}
